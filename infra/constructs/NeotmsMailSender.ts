// SPDX-License-Identifier: MIT
//
// The mail send queue and the function that drains it.
//
// ## Why mail sending left the request path
//
// Attachments used to be a presigned S3 link in the body, good for 21 days. A PM asked for them to
// go through Hiworks instead, so that large files are managed from the groupware mailbox like any
// other attachment - and a Hiworks upload is a real transfer. Five 100MB files is minutes of
// sequential work; API Gateway gives up at 30 seconds. There is no version of that which fits in a
// request, so the API validates and enqueues, and this function does the part that takes time.
//
// ## maxReceiveCount is 1, and that is a decision rather than a default
//
// A redelivered mail job can re-send a mail that already went out, and a duplicate PO request to a
// translator is worse than a failure somebody can see - it is a second instruction to start paid
// work. So nothing is retried. The worker catches its own errors, writes a failure notification and
// returns normally, which deletes the message; the dead-letter queue therefore collects only what
// killed the function outright (an OOM, a timeout), and those are the cases where no notification
// could have been written anyway.
//
// The DLQ exists to make that last category visible rather than to replay it. A message in there
// means somebody pressed Send, got a 202, and never heard back.

import * as cdk from "aws-cdk-lib/core";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction, OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import * as logs from "aws-cdk-lib/aws-logs";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as path from "node:path";
import { Construct } from "constructs";
import { NeotmsStageConfig } from "../config/NeotmsConfig.js";
import { NeotmsSupabase } from "./NeotmsSupabase.js";
import { NeotmsStorage } from "./NeotmsStorage.js";

export interface NeotmsMailSenderProps {
  readonly config: NeotmsStageConfig;
  readonly database: NeotmsSupabase;
  readonly storage: NeotmsStorage;
}

/**
 * How long one mail may take.
 *
 * Fifteen minutes is Lambda's ceiling, and it is chosen rather than inherited: the work is bounded
 * by how fast Hiworks accepts bytes, which is not something this project can measure or influence.
 * Ten 100MB attachments at a few MB/s is most of this budget, and the alternative to a long timeout
 * is a mail that fails for no reason the sender can act on.
 */
const SEND_TIMEOUT = cdk.Duration.minutes(15);

export class NeotmsMailSender extends Construct {
  public readonly queue: sqs.Queue;
  public readonly deadLetterQueue: sqs.Queue;
  public readonly fn: NodejsFunction;

  constructor(scope: Construct, id: string, props: NeotmsMailSenderProps) {
    super(scope, id);
    const { config, database, storage } = props;

    this.deadLetterQueue = new sqs.Queue(this, "DeadLetters", {
      queueName: `${config.resourcePrefix}-mailsend-dlq`,
      /*
       * Fourteen days, the maximum. A message here is a mail somebody was told was accepted and
       * which never reported back, so the useful lifetime is "long enough that a person returning
       * from leave can still find out what happened to it".
       */
      retentionPeriod: cdk.Duration.days(14),
      enforceSSL: true,
    });

    this.queue = new sqs.Queue(this, "Queue", {
      queueName: `${config.resourcePrefix}-mailsend`,
      /*
       * Longer than the function's timeout, which is the rule that actually matters: if the message
       * became visible again while the worker still held it, a second worker would start the same
       * send and the translator would get the mail twice. Fifteen minutes plus a minute of margin
       * for the invocation itself.
       */
      visibilityTimeout: SEND_TIMEOUT.plus(cdk.Duration.minutes(1)),
      /*
       * One attempt, then the dead-letter queue. See this file's header - a redelivered job can
       * re-send a mail that already went out.
       */
      deadLetterQueue: { queue: this.deadLetterQueue, maxReceiveCount: 1 },
      /*
       * SSE with the SQS-managed key rather than a CMK of our own.
       *
       * The message carries a Hiworks SESSION - bearer-grade while it lives - and the mail's text,
       * but no password; that was the point of signing in on the request path (NeotmsMailJob.ts).
       * A customer-managed key would add rotation and a key policy for a payload whose sensitive
       * part expires on its own, and whose readers are already limited to two IAM roles.
       */
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      /*
       * Four days. A job older than an hour is refused by the worker as stale (its Hiworks session
       * will have expired), so retention past that exists only so a stuck message can be looked at
       * rather than silently disappearing.
       */
      retentionPeriod: cdk.Duration.days(4),
    });

    this.fn = new NodejsFunction(this, "Sender", {
      functionName: `${config.resourcePrefix}-mailsend`,
      entry: path.join(process.cwd(), "lambdas/neotms/nodejs/mailsend.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      /*
       * 512MB, where the API gets 1024 and the rate fetcher 256 - and the number comes from a
       * measurement rather than a guess.
       *
       * This function never holds an attachment. The upload is a pull-based stream from S3 straight
       * into the Hiworks request (utils/MultipartStream.ts), measured at a FLAT ~2MB of V8 heap for
       * payloads of 96, 256 and 512MB. What the memory is actually for is the runtime, the SDK
       * clients, and the headroom to not be tuning this again: the previous implementation built a
       * `File` in memory and cost ~440MB for a single 96MB attachment, which is the thing this
       * sizing would have had to chase.
       *
       * Memory also buys CPU share on Lambda, and more CPU does not make somebody else's upload
       * endpoint accept bytes faster - the same argument NeotmsFxRate makes for 256MB.
       */
      memorySize: 2048,
      timeout: SEND_TIMEOUT,
      /*
       * One message per invocation. The work is minutes long and bounded by an external service, so
       * batching would mean one slow attachment delaying every other mail in the batch - and a
       * partial batch failure would put mails that already SENT back on the queue.
       */
      reservedConcurrentExecutions: 5,
      environment: {
        NEOTMS_STAGE: config.stage,
        /*
         * The database block, for one statement: the notification row. Plus the attachment bucket
         * and table, which this function reads from and deletes from.
         *
         * Absent, deliberately: every OIDC setting (there is no caller to authenticate), the
         * Mailgun secret (this sends through Hiworks, not Mailgun), the queue URL (the event source
         * delivers the messages; the function never sends one) and NEOTMS_HIWORKS_KMS_KEY_ID - the
         * session arrives in the message, so this function cannot read anybody's stored credential
         * and must not be able to.
         */
        NEOTMS_DB_HOST: database.host,
        NEOTMS_DB_PORT: String(database.port),
        NEOTMS_DB_USER: database.user,
        NEOTMS_DB_NAME: database.databaseName,
        NEOTMS_DB_SECRET_ARN: database.secret.secretArn,
        NEOTMS_DB_CA_CERT: database.caCertPem,
        NEOTMS_ATTACHMENT_BUCKET_NAME: storage.attachmentBucket.bucketName,
        NEOTMS_ATTACHMENT_TABLE_NAME: storage.attachmentTable.tableName,
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: "1",
        NODE_OPTIONS: "--enable-source-maps",
      },
      // Identical to the other two functions' bundling, for the reason NeotmsFxRate gives: the
      // entry points share dbops modules and the Postgres pool, so a build setting that is right
      // for one is right for all three.
      bundling: {
        format: OutputFormat.ESM,
        target: "node22",
        minify: true,
        sourceMap: true,
        externalModules: [],
        mainFields: ["module", "main"],
        banner:
          "import{createRequire}from'node:module';const require=createRequire(import.meta.url);",
      },
      logGroup: new logs.LogGroup(this, "SenderLogs", {
        logGroupName: `/aws/lambda/${config.resourcePrefix}-mailsend`,
        retention: config.logRetentionDays,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
    });

    this.fn.addEventSource(
      new SqsEventSource(this.queue, {
        batchSize: 1,
        /*
         * No partial batch responses, because there is no batch. With `batchSize: 1` and a worker
         * that never throws, a message is either processed or the function died - and the second
         * case is what the dead-letter queue is for.
         */
        reportBatchItemFailures: false,
      }),
    );

    database.grantReadCredential(this.fn);
    storage.attachmentTable.grantReadWriteData(this.fn);
    /*
     * READ AND DELETE on the attachment bucket, not read-write.
     *
     * This function streams each uploaded file to Hiworks and then removes it - the files are
     * staged for processing now, not hosted for 21 days. It has no reason to WRITE an object, and
     * `grantReadWrite` would hand it `s3:PutObject` on the bucket the console uploads into.
     */
    storage.attachmentBucket.grantRead(this.fn);
    storage.attachmentBucket.grantDelete(this.fn);
  }
}
