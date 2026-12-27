// SPDX-License-Identifier: MIT
//
// Putting a mail job on the queue.
//
// Separate from the job's schema and from the worker because it is the only part that touches SQS,
// and the API function holds `sqs:SendMessage` while the worker holds `sqs:ReceiveMessage` - two
// grants, two directions, and nothing that needs both.
//
// ## A failure here is a failure of the request
//
// Unlike the recent-search write, which is swallowed because the search itself already succeeded,
// this IS the request. If the message does not land, no mail will ever be sent and no notification
// will ever be written - so `enqueueMailJob` reports the failure and the caller answers 502. The
// person then presses Send again, which is the correct recovery and the only one available.

import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { NeotmsEnv } from "../../../../common/layers/nodejs/env/NeotmsEnv.js";
import { MAIL_JOB_VERSION, type MailJob } from "./NeotmsMailJob.js";

let client: SQSClient | null = null;

function getClient(): SQSClient {
  client ??= new SQSClient({});
  return client;
}

/** Whether this deployment can queue mail at all. */
export function isMailQueueConfigured(): boolean {
  return NeotmsEnv.NEOTMS_MAIL_QUEUE_URL.length > 0;
}

/**
 * Enqueue one job. `null` on success, or a sentence for the response body.
 *
 * The body is JSON rather than anything cleverer because the only consumer is the worker in this
 * repository, and `parseMailJob` validates it on the way out - a shared schema is what makes the
 * two sides safe to deploy independently, not the encoding.
 *
 * SQS caps a message at 256KB. The schema caps `html` at 500,000 characters, which can exceed that
 * once escaped, so the size is checked HERE rather than discovered as a `MessageTooLong` from the
 * SDK: the person needs to be told their mail body is too large, and that sentence cannot be
 * written from an SDK error name.
 */
export async function enqueueMailJob(job: Omit<MailJob, "version" | "enqueuedAt">): Promise<string | null> {
  if (!isMailQueueConfigured()) {
    console.error("[mailsend] NEOTMS_MAIL_QUEUE_URL is not set; the mail cannot be queued.");
    return "This deployment cannot send mail yet (the mail queue is not configured). Ask an administrator.";
  }

  const body = JSON.stringify({ ...job, version: MAIL_JOB_VERSION, enqueuedAt: Date.now() });
  const bytes = Buffer.byteLength(body, "utf8");
  if (bytes > 250_000) {
    /*
     * Since 2026-12-02 the likely cause is a quoted thread rather than a long message: a reply
     * carries the original mail's HTML, and a thread that has been round several times quotes every
     * previous round inside itself. So the sentence names that first - telling somebody to shorten
     * a three-line message they did not write much of is useless advice.
     */
    return (
      "The mail is too large to queue (the body and the recipient list come to " +
      `${String(Math.round(bytes / 1024))}KB, and the limit is 250KB). ` +
      "If you are replying to a long thread, the quoted original is usually what pushes it over - " +
      "release the reply and send it as a new mail, or shorten the body. " +
      "The attachments themselves are not counted."
    );
  }

  try {
    await getClient().send(
      new SendMessageCommand({
        QueueUrl: NeotmsEnv.NEOTMS_MAIL_QUEUE_URL,
        MessageBody: body,
      }),
    );
    return null;
  } catch (err) {
    /*
     * The error NAME only. The body holds a Hiworks session id and the mail's text, and an SDK
     * error can quote the request it failed on.
     */
    console.error(
      `[mailsend] could not enqueue the mail job: ${err instanceof Error ? err.name : "unknown"}`,
    );
    return "The mail could not be queued for sending. Please try again.";
  }
}
