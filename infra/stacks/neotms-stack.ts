// SPDX-License-Identifier: MIT
//
// One stack, five constructs.
//
// Not split into a data stack and an app stack, even though that is the usual shape. The reason is
// that cross-stack references in CDK become CloudFormation exports, and an export cannot be changed
// while anything imports it - so renaming a bucket turns into a three-deploy dance. For a system
// two people maintain (Q17), a single stack that deploys in one step is worth more than the
// blast-radius isolation, especially since the data resources carry `RETAIN` in production anyway.
//
// Construction order below is load-bearing in one place only, and it is less tangled than on the
// Aurora variant: the database no longer needs anything from storage (it used to need the export
// bucket and its KMS key, to build the role `aws_s3.query_export_to_s3` assumed), the API needs the
// database to grant the credential read against, and the site needs the API because it serves
// `/api/*` as a behaviour on its own distribution - which is what keeps the SPA and the API
// same-origin and so keeps the `SameSite=Lax` session cookie working. See NeotmsSite's header.
//
// The rate fetcher hangs off the database and nothing else - no API, no storage, no site - which is
// why it is constructed last and why nothing depends on it. That isolation is the shape of the thing
// rather than an accident of ordering: it is reached by a schedule rather than by a caller, and if
// it were deleted tomorrow every screen would keep working on stored KRW figures. See its header.
//
// Note what is NOT here any more: NeotmsAcuScheduler. It existed to move the Aurora Serverless v2
// capacity floor between 0 and 0.5 ACU on a KST schedule, because the floor was the single largest
// variable in the bill. Supabase bills a flat monthly compute price per project, so there is no
// floor to schedule and nothing a cron could save.

import * as cdk from "aws-cdk-lib/core";
import { Construct } from "constructs";
import { NeotmsStageConfig } from "../config/NeotmsConfig.js";
import { NeotmsApi } from "../constructs/NeotmsApi.js";
import { NeotmsFxRate } from "../constructs/NeotmsFxRate.js";
import { NeotmsMailSender } from "../constructs/NeotmsMailSender.js";
import { NeotmsSite } from "../constructs/NeotmsSite.js";
import { NeotmsStorage } from "../constructs/NeotmsStorage.js";
import { NeotmsSupabase } from "../constructs/NeotmsSupabase.js";

export interface NeotmsStackProps extends cdk.StackProps {
  readonly config: NeotmsStageConfig;
}

export class NeotmsStack extends cdk.Stack {
  public readonly database: NeotmsSupabase;
  public readonly storage: NeotmsStorage;
  public readonly api: NeotmsApi;
  public readonly site: NeotmsSite;
  public readonly fxRate: NeotmsFxRate;
  public readonly mailSender: NeotmsMailSender;

  constructor(scope: Construct, id: string, props: NeotmsStackProps) {
    super(scope, id, props);
    const { config } = props;

    this.storage = new NeotmsStorage(this, "Storage", { config });

    this.database = new NeotmsSupabase(this, "Database", { config });

    /*
     * Before the API, because the API needs the queue's URL and its send grant - and the queue
     * needs nothing from the API. The worker is wired to storage and the database only, so the
     * dependency runs one way: mail sender -> (storage, database), api -> mail sender.
     */
    this.mailSender = new NeotmsMailSender(this, "MailSender", {
      config,
      database: this.database,
      storage: this.storage,
    });

    this.api = new NeotmsApi(this, "Api", {
      config,
      database: this.database,
      storage: this.storage,
      mailQueue: this.mailSender.queue,
    });

    this.site = new NeotmsSite(this, "Site", {
      config,
      api: this.api,
    });

    /*
     * The console's own origin has to reach the attachment bucket directly.
     *
     * Attachment bytes never pass through the function - the browser PUTs them to a presigned URL -
     * so the bucket needs its own CORS entry for the console, and that origin is only known once the
     * distribution exists. Wired here rather than inside either construct because it is the one
     * thing storage and the site have to say to each other, and neither owns the other.
     *
     * No dependency cycle: the bucket now refers to the distribution, the distribution refers to the
     * HTTP API's id, and only the API's integration refers to the function. (The function's
     * environment refers to both the bucket and the distribution, which is the same direction.)
     */
    this.storage.allowOriginOnAttachments(this.site.siteOrigins);

    this.fxRate = new NeotmsFxRate(this, "FxRate", {
      config,
      database: this.database,
    });

    cdk.Tags.of(this).add("Project", "NEOTMS");
    cdk.Tags.of(this).add("Stage", config.stage);

    // --- Outputs -----------------------------------------------------------
    //
    // Deliberately few. These are the values a human actually needs to type somewhere else: the
    // console URL goes to the users and into the LPX client registration, and the secret ARN plus
    // the psql command are what the schema bootstrap, the legacy migration and any manual query
    // need. Nothing here is a secret - a stack output is plaintext and readable by anyone with
    // `cloudformation:DescribeStacks` - which is why the psql command has no password in it.

    new cdk.CfnOutput(this, "ConsoleUrl", {
      value: this.site.siteUrl,
      description:
        "The console. `${ConsoleUrl}/auth/callback` and `/auth/logout` must be registered on the " +
        "LPX OIDC client, and this is also the value for NEOTMS_DEV_API_TARGET in frontend/.env.local.",
    });
    /*
     * The API's own execute-api origin, which is NOT where the browser talks to it.
     *
     * The console reaches the API at `${ConsoleUrl}/api/*`. This endpoint is listed anyway because
     * it is what `curl` and the Lambda's own logs refer to, and because a request sent here directly
     * bypasses the distribution - useful when the question is "is this CloudFront or the function".
     * Note that such a request carries no browser Origin, so it is not subject to the CORS refusal.
     */
    /*
     * What to point DNS at, printed only when there is a custom domain to point.
     *
     * The alias on the distribution does nothing on its own - CloudFront will answer for the
     * hostname, but nothing sends it there until a DNS record exists. No Route 53 record is created
     * here on purpose: the zone may well not be in this account, and a stack that half-manages
     * somebody's apex DNS is worse than one that manages none of it.
     *
     * A CNAME for a subdomain; an ALIAS/ANAME (or a Route 53 alias record) if the console is ever
     * moved to the zone apex, since CNAME is not legal there.
     */
    if (config.siteDomain?.kind === "custom") {
      new cdk.CfnOutput(this, "SiteDnsTarget", {
        value: this.site.distribution.distributionDomainName,
        description:
          `Point ${config.siteDomain.domainName} here with a CNAME (ALIAS at a zone apex). ` +
          "The console answers on this address too, which is how to verify a deploy before DNS moves.",
      });
    }

    new cdk.CfnOutput(this, "ApiEndpoint", {
      value: this.api.httpApi.apiEndpoint,
      description: "The API's direct origin, bypassing CloudFront. For curl and for debugging only.",
    });
    new cdk.CfnOutput(this, "DbSecretArn", {
      value: this.database.secret.secretArn,
      description:
        "Secrets Manager ARN of the Supabase password. Deployed as a PLACEHOLDER - overwrite it " +
        "with `aws secretsmanager put-secret-value` before anything will connect. See README.",
    });
    /*
     * The bootstrap command, emitted because it is the step most likely to be got wrong.
     *
     * Four values have to agree - host, port, user and database - and every way of getting one
     * wrong fails with a message that names none of them: a bad host is ENOTFOUND, a bare
     * `postgres` username on the pooler is "Tenant or user not found", and port 5432 on the direct
     * endpoint simply hangs, because that endpoint is IPv6-only without the paid add-on.
     */
    new cdk.CfnOutput(this, "DbPsqlCommand", {
      value: this.database.psqlCommand,
      description:
        "Run the schema bootstrap with this, after exporting NEOTMS_DB_PASSWORD. " +
        "Append `-f db/001_extensions.sql` etc.",
    });
    new cdk.CfnOutput(this, "AttachmentBucketName", {
      value: this.storage.attachmentBucket.bucketName,
      description: "Destination for the legacy attachment migration.",
    });
  }
}
