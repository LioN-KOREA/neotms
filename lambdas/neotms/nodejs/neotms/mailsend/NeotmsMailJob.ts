// SPDX-License-Identifier: MIT
//
// The queued mail-send job: what the API puts on the queue and what the worker takes off it.
//
// One module for both sides, because a queue is a place where two deployments of the same code meet
// and a payload shape is the one thing they cannot disagree about silently. The schema is parsed on
// the way OUT as well as validated on the way in - a message written by the previous version of the
// function is a real case during a rolling deploy, and the worker must refuse it in a way that
// reports itself rather than crashing on a missing field.
//
// ## Why the SESSION travels, and not the password
//
// The API signs in to Hiworks synchronously, before enqueuing, and puts only `PHPSESSID` and
// `h_officeId` on the queue. Three things follow, and all three are the reason:
//
//   * No password ever enters SQS. A queue message is stored, is readable by anything holding
//     `sqs:ReceiveMessage`, and would appear in a DLQ for days - which is a long way from the
//     guarantees db/013 makes about the same two values.
//   * A wrong password is reported IMMEDIATELY, in the HTTP response, instead of arriving minutes
//     later as a failure notification. That is the error people actually make.
//   * The worker needs no Hiworks credentials at all, so it needs no KMS grant and cannot read
//     anybody's stored sign-in.
//
// The cost is that a session can expire if the queue backs up, and that is handled rather than
// hoped about: `enqueuedAt` lets the worker say so, and a 401/403 from Hiworks is translated into a
// notification that names expiry as the cause instead of a generic failure. A session is also
// bearer-grade while it lives, which is why the queue is encrypted at rest and why the message
// carries nothing else of value.

import * as v from "valibot";

/**
 * Bumped when a field changes meaning.
 *
 * Checked by the worker, so a message from an older function version is refused with a sentence
 * instead of being half-read. During a rolling deploy both versions are live at once, and the queue
 * is exactly where they meet.
 */
export const MAIL_JOB_VERSION = 1;

/**
 * How long a queued job is worth attempting.
 *
 * Not a timeout - the worker checks it before signing anything in. Past this, the Hiworks session
 * is almost certainly dead, and failing early with "the session expired" beats uploading 400MB of
 * attachments and then being refused at the last call. Generous because the normal case is seconds:
 * reaching an hour means the queue was stalled or the worker was throttled, which is the situation
 * this exists to describe.
 */
export const MAIL_JOB_MAX_AGE_MS = 60 * 60 * 1000;

/** One attachment, named by where it is rather than by what it contains. */
export const MailJobAttachmentSchema = v.object({
  /** The S3 key. Resolved by the API from a token the client named; never a client-supplied path. */
  objectKey: v.pipe(v.string(), v.minLength(1), v.maxLength(1024)),
  /**
   * What the uploader called the file, which is what the recipient must see.
   *
   * Carried explicitly because the obvious alternative is wrong: the preliminary version used the
   * S3 key as the file name, so a translator received `attachments/<uuid>/<uuid>` instead of
   * `계약서.pdf`.
   */
  fileName: v.pipe(v.string(), v.minLength(1), v.maxLength(400)),
  contentType: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  /**
   * Exact byte length, read from S3 by the API at enqueue time - never supplied by the client.
   *
   * It is in the message because the Hiworks client needs it BEFORE it opens anything: the size
   * decides whether a file goes as a normal attachment or through the filebox, and it is the
   * multipart Content-Length. The worker re-checks it against S3 when it opens the object, so a
   * figure that has somehow gone stale fails the send rather than truncating somebody's contract
   * halfway through.
   */
  size: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /**
   * The upload token this attachment came from, so the worker can remove the row after processing.
   *
   * The row carries its own one-day TTL, so this is tidiness rather than correctness - but a token
   * whose object has been deleted resolves to nothing, and clearing it means a re-send names a
   * fresh upload instead of a token that will fail further in.
   */
  token: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
});

export const MailJobSchema = v.object({
  version: v.literal(MAIL_JOB_VERSION),
  /** Only one kind today. Named so the worker can refuse a kind it does not implement. */
  kind: v.literal("po-request"),
  /**
   * Who to notify. `staff.id`, taken from the guard at enqueue time - never from the request body,
   * because this is also the only thing that decides whose notification bell rings.
   */
  staffId: v.pipe(v.string(), v.minLength(1), v.maxLength(40)),
  /** For the notice text, so it can say which POs the mail was about. */
  poCodes: v.array(v.pipe(v.string(), v.maxLength(60))),
  enqueuedAt: v.number(),
  /** The Hiworks session, minted by the API. See this file's header. */
  session: v.object({
    sessionId: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
    officeId: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  }),
  subject: v.pipe(v.string(), v.minLength(1), v.maxLength(500)),
  /** The edited body. Already assembled by the API; the worker does not compose. */
  html: v.pipe(v.string(), v.minLength(1), v.maxLength(500_000)),
  recipients: v.pipe(v.array(v.pipe(v.string(), v.maxLength(300))), v.minLength(1)),
  cc: v.array(v.pipe(v.string(), v.maxLength(300))),
  bcc: v.array(v.pipe(v.string(), v.maxLength(300))),
  attachments: v.pipe(v.array(MailJobAttachmentSchema), v.maxLength(10)),
});

export type MailJob = v.InferOutput<typeof MailJobSchema>;
export type MailJobAttachment = v.InferOutput<typeof MailJobAttachmentSchema>;

/** Parse a message body, or say why it cannot be used. Never throws. */
export function parseMailJob(body: string): { ok: true; job: MailJob } | { ok: false; why: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return { ok: false, why: "the message body is not JSON" };
  }
  const parsed = v.safeParse(MailJobSchema, raw);
  if (!parsed.success) {
    /*
     * Field NAMES, never values. The body holds a session id and the mail's text; an issue dump
     * would put both in CloudWatch, which is the same rule `parseBody` follows for request bodies.
     */
    const fields = parsed.issues
      .map((issue) => issue.path?.map((segment) => segment.key).join(".") ?? "(root)")
      .join(", ");
    return { ok: false, why: `the message does not match the job schema (${fields})` };
  }
  return { ok: true, job: parsed.output };
}

/** Whether this job has been waiting long enough that its Hiworks session is probably dead. */
export function isMailJobStale(job: MailJob, now = Date.now()): boolean {
  return now - job.enqueuedAt > MAIL_JOB_MAX_AGE_MS;
}
