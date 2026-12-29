// SPDX-License-Identifier: MIT
//
// The queue worker: takes one mail job, streams its attachments to Hiworks, sends, and tells the
// person what happened.
//
// ## Why the send moved off the request path
//
// Attachments now go to Hiworks instead of to a presigned S3 link, and a Hiworks upload is a real
// transfer: five 100MB files is minutes of wall clock, sequential, with an API Gateway request
// timing out at 30 seconds long before any of it finishes. So the API validates, signs in, enqueues
// and answers 202, and this function does the part that takes time.
//
// ## Every exit writes a notification, and that is the contract
//
// Moving the send off the request path takes away the thing the person used to get for free: the
// answer. A send that reports nothing is worse than a slow one, so every path out of `runMailSendJob`
// writes a `staff_notice` row - sent, refused by Hiworks, session expired, attachment missing, our
// own bug. The ONE case that cannot is a message whose `staffId` could not be parsed, because then
// there is nobody to notify; that is logged and dropped.
//
// ## Nothing is retried
//
// The queue is configured `maxReceiveCount: 1` with a dead-letter queue, because a duplicate PO
// request mail to a translator is worse than a failure somebody can see. This function therefore
// SWALLOWS its errors - it returns normally after writing a failure notice, so the message is
// deleted and never redelivered. A thrown error here would mean the message goes to the DLQ with no
// notification written, which is the one outcome that leaves the sender with nothing.
//
// ## The attachments are deleted whichever way it goes
//
// S3 holds these files only until they are processed (the bucket's lifecycle rule is one day, as a
// backstop rather than as the mechanism). Deleting on failure as well as on success is deliberate:
// a failed send is re-driven by the person pressing Send again, which re-uploads, and leaving the
// old objects behind would mean the bucket accumulates exactly the files whose send went wrong.

import { pgExecute } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { dynamoDBDelete } from "../../../../common/layers/nodejs/utils/DynamoDBUtils.js";
import { NeotmsEnv } from "../../env/NeotmsEnv.js";
import { deleteS3Object, getS3ObjectAsStream } from "../../../../common/layers/nodejs/utils/S3Utils.js";
import {
  hiworksSendEmail,
  type HiworksAttachmentSource,
} from "../hiworks/HiworksClient.js";
import { AttachmentDeleteOps } from "../attachments/NeotmsAttachment.dbops.js";
import { NoticeInsertOps } from "../pmsheet/NeotmsPmSheet.dbops.js";
import {
  isMailJobStale,
  parseMailJob,
  type MailJob,
  type MailJobAttachment,
} from "./NeotmsMailJob.js";

/** What happened, for the log line and for `aws lambda invoke` during a deploy. */
export type MailSendOutcome = {
  readonly sent: boolean;
  readonly note: string;
};

/** The `kind` values db/014 adds to `staff_notice`. */
export const NOTICE_MAIL_SENT = "mail_sent";
export const NOTICE_MAIL_FAILED = "mail_failed";

/**
 * Hiworks statuses that mean "this session is no longer good".
 *
 * Called out separately because the user asked for it, and because it is the one failure this
 * design introduced rather than inherited: the password was correct when they pressed Send, so a
 * generic "sending failed" would be actively misleading - they would check the credential that was
 * never wrong. 419 is in the list because PHP sessions are commonly surfaced that way.
 */
const SESSION_DEAD_STATUSES = new Set([401, 403, 419, 440]);

/**
 * Process one message.
 *
 * `messageId` is logged rather than used: with no retries there is no idempotency key to check, and
 * the thing worth being able to find in CloudWatch is which queue message produced which notice.
 */
export async function runMailSendJob(messageId: string, body: string): Promise<MailSendOutcome> {
  const parsed = parseMailJob(body);
  if (!parsed.ok) {
    /*
     * The only path that notifies nobody. Without a parsed `staffId` there is no row to write and
     * no screen to write it to - inventing a recipient would be worse than silence. Realistic
     * cause: a message enqueued by the previous version of this function during a rolling deploy.
     */
    console.error(`[mailsend] refusing message ${messageId}: ${parsed.why}.`);
    return { sent: false, note: `refused: ${parsed.why}` };
  }
  const job = parsed.job;

  try {
    if (isMailJobStale(job)) {
      const waited = Math.round((Date.now() - job.enqueuedAt) / 60000);
      console.error(
        `[mailsend] message ${messageId} waited ${String(waited)} minutes; the Hiworks session is ` +
          `assumed expired and the mail was NOT sent.`,
      );
      await notify(job, false, sessionExpiredMessage(job, waited));
      return { sent: false, note: "stale job; session assumed expired" };
    }

    const sources = job.attachments.map(attachmentSource);
    const sent = await hiworksSendEmail(
      job.session,
      job.recipients,
      job.bcc,
      job.cc,
      job.subject,
      job.html,
      sources,
    );

    if (sent.status === 200) {
      console.info(
        `[mailsend] message ${messageId} sent: ${String(job.attachments.length)} attachment(s) to ` +
          `${String(job.recipients.length)} recipient(s).`,
      );
      await notify(job, true, sentMessage(job));
      return { sent: true, note: "sent" };
    }

    /*
     * `hiworksSendEmail` folds every step into one status - the sender list, the cert key, each
     * attachment, the pre-check and the send. Its `result` string carries the per-attachment
     * detail, which goes to the log but NOT into the notice: it names internal endpoints and HTTP
     * codes, and the person reading a notification needs to know what to do next instead.
     */
    const expired = SESSION_DEAD_STATUSES.has(sent.status);
    console.error(
      `[mailsend] message ${messageId} failed with status ${String(sent.status)}` +
        `${expired ? " (session no longer valid)" : ""}: ${sent.result}`,
    );
    await notify(
      job,
      false,
      expired
        ? sessionExpiredMessage(job, Math.round((Date.now() - job.enqueuedAt) / 60000))
        : failedMessage(job, sent.status),
    );
    return { sent: false, note: `failed with ${String(sent.status)}` };
  } catch (err) {
    /*
     * Our own bug, a dead database, an S3 object that vanished mid-stream. Caught rather than
     * thrown for the reason in this file's header: throwing sends the message to the DLQ and leaves
     * the person with no answer at all, which is the one outcome worth avoiding.
     */
    console.error(`[mailsend] message ${messageId} threw: ${String(err)}`);
    await notify(job, false, failedMessage(job, null)).catch((noticeErr: unknown) => {
      console.error(`[mailsend] could not even write the failure notice: ${String(noticeErr)}`);
    });
    return { sent: false, note: "threw" };
  } finally {
    // Always, every path. See the header.
    await discardAttachments(job);
  }
}

/**
 * One attachment as a lazily-opened stream.
 *
 * `size` is the figure the API read from S3 at enqueue time, and the client needs it before it
 * opens anything - it chooses the normal-versus-filebox path and it is the multipart
 * Content-Length. `open()` re-checks it, because a Content-Length that disagrees with the body is
 * the one mistake here with a silent failure mode: too small truncates the file and Hiworks accepts
 * a damaged attachment, too large hangs the request until a timeout.
 *
 * A missing object throws, which the catch above turns into a failure notice. That happens when a
 * message is somehow processed twice - the first pass deleted the files - and "the attachments are
 * no longer available, please send again" is the honest thing to say about it.
 */
function attachmentSource(attachment: MailJobAttachment): HiworksAttachmentSource {
  return {
    fileName: attachment.fileName,
    contentType: attachment.contentType,
    size: attachment.size,
    open: async () => {
      const object = await getS3ObjectAsStream(
        NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME,
        attachment.objectKey,
      );
      if (!object || !object.success) {
        throw new Error(`the uploaded file ${attachment.fileName} is no longer in storage`);
      }
      if (object.data.size !== attachment.size) {
        object.data.body.destroy();
        throw new Error(
          `${attachment.fileName} is ${String(object.data.size)} bytes in storage but the job says ` +
            `${String(attachment.size)}; refusing to send a truncated attachment`,
        );
      }
      return object.data.body;
    },
  };
}

/** Remove every processed object, and the token row that pointed at it. Never throws. */
async function discardAttachments(job: MailJob): Promise<void> {
  for (const attachment of job.attachments) {
    await deleteS3Object(NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME, attachment.objectKey);
    /*
     * And the token row that pointed at it. The row has its own one-day TTL, so this is tidiness
     * rather than correctness - but a token whose object is gone is a token that resolves to a
     * 404, and the API refuses a mail naming one. Removing it means the refusal says "unknown
     * attachment" instead of failing later in the worker.
     *
     * Swallowed: DynamoDB being briefly unavailable must not turn a sent mail into a failed one.
     */
    await dynamoDBDelete(AttachmentDeleteOps(attachment.token)).catch((err: unknown) => {
      console.warn(
        `[mailsend] could not delete the attachment token row: ` +
          `${err instanceof Error ? err.name : "unknown"}. Its TTL will remove it.`,
      );
    });
  }
}

/* -------------------------------------------------------------------------- */
/* The notifications                                                          */
/* -------------------------------------------------------------------------- */
//
// Korean, and written for somebody who pressed Send and walked away - so each one says what
// happened and, when there is one, what to do next. The subject is quoted because a PM may have
// several requests in flight and the recipient alone does not tell them apart.

const quoted = (job: MailJob) => `"${job.subject}"`;
const poSuffix = (job: MailJob) =>
  job.poCodes.length > 0 ? ` (${job.poCodes.join(", ")})` : "";

const sentMessage = (job: MailJob): string =>
  `${job.recipients.join(", ")} 로 발주 요청 메일을 보냈습니다 — 제목 ${quoted(job)}` +
  `${poSuffix(job)}` +
  (job.attachments.length > 0 ? `, 첨부 ${String(job.attachments.length)}건` : "");

const failedMessage = (job: MailJob, status: number | null): string =>
  `발주 요청 메일을 보내지 못했습니다 — 제목 ${quoted(job)}${poSuffix(job)}. ` +
  (status === null
    ? "처리 중 오류가 발생했습니다. "
    : `하이웍스가 요청을 거절했습니다(${String(status)}). `) +
  "첨부 파일은 저장되지 않으므로, 다시 보내실 때 파일을 다시 올려 주세요.";

const sessionExpiredMessage = (job: MailJob, waitedMinutes: number): string =>
  `발주 요청 메일을 보내지 못했습니다 — 제목 ${quoted(job)}${poSuffix(job)}. ` +
  `하이웍스 로그인 세션이 만료되었습니다(대기 ${String(waitedMinutes)}분). ` +
  `아이디와 비밀번호는 정상이며, 발송 요청이 처리될 때까지 기다리는 동안 세션이 끊어진 경우입니다. ` +
  `다시 보내 주시면 새로 로그인합니다.`;

/**
 * Write the notification.
 *
 * `job_id` and `handover_id` are null: this notice is about a mail covering one or more PURCHASE
 * ORDERS, and `staff_notice` has no `po_id` column. The PO codes go in the message text instead,
 * which is enough to recognise it - adding a column would also mean deciding which of several POs
 * the notice links to.
 */
async function notify(job: MailJob, sent: boolean, message: string): Promise<void> {
  await pgExecute(
    NoticeInsertOps({
      staffId: job.staffId,
      kind: sent ? NOTICE_MAIL_SENT : NOTICE_MAIL_FAILED,
      jobId: null,
      handoverId: null,
      message,
      fromName: null,
    }),
  );
}
