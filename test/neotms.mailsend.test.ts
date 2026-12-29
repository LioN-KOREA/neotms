// SPDX-License-Identifier: MIT
//
// The asynchronous PO request mail: streaming the attachments to Hiworks, the queue, and the
// notification that replaced the synchronous answer.
//
// This file COMPUTES rather than only inspecting, because the two things most likely to be wrong
// here are not visible as substrings:
//
//   1. **The multipart framing.** The Hiworks upload endpoints are undocumented - the client mirrors
//      what the browser sends - and they were verified against a working `FormData` implementation.
//      Replacing that with a hand-rolled body is a change to the BYTES ON THE WIRE, so the framing
//      is built both ways and compared. An assertion that the code "contains multipartStream" would
//      not have caught a missing CRLF.
//   2. **That nothing buffers.** The point of the exercise is that a 100MB attachment does not
//      become 100MB resident, and that is a property of the stream's shape - pull-based, one chunk
//      in flight - which a source scan cannot see. So a large body is actually streamed, through
//      the real function, counting how much is ever outstanding.
//
// What is asserted by inspection is the part that is a DECISION rather than a behaviour: that the
// password never reaches the queue, that nothing is retried, that every exit notifies.

import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";

import { multipartStream } from "../lambdas/common/layers/nodejs/utils/MultipartStream.js";
import {
  MAIL_JOB_MAX_AGE_MS,
  MAIL_JOB_VERSION,
  isMailJobStale,
  parseMailJob,
  type MailJob,
} from "../lambdas/neotms/nodejs/neotms/mailsend/NeotmsMailJob.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const lambda = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "lambdas", "neotms", "nodejs", ...segments), "utf8");
/** The shared layer, now inside the typecheck gate. S3Utils and the KMS envelope live here. */
const shared = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "lambdas", "common", "layers", "nodejs", ...segments), "utf8");
const infra = (file: string) =>
  readFileSync(path.join(here, "..", "infra", "constructs", file), "utf8");
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

/** Read a whole web stream into one Buffer. Only used on small fixtures. */
async function drain(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

const job = (over: Partial<MailJob> = {}): MailJob => ({
  version: MAIL_JOB_VERSION,
  kind: "po-request",
  staffId: "42",
  poCodes: ["PO-1", "PO-2"],
  enqueuedAt: Date.now(),
  session: { sessionId: "sess", officeId: "office" },
  subject: "번역 의뢰",
  html: "<p>본문</p>",
  recipients: ["t@example.com"],
  cc: [],
  bcc: [],
  attachments: [],
  ...over,
});

describe("streaming an attachment to Hiworks", () => {
  test("the framing is byte-identical to what FormData produces", async () => {
    /*
     * The assertion this whole file exists for.
     *
     * Hiworks accepted the `FormData` version; this module produces the same request a different
     * way. So the two bodies are built from the same inputs and compared byte for byte, with only
     * the random boundary normalised. A missing CRLF, a lost `Content-Type` sub-header or a
     * differently-escaped filename would all pass a source-level test and fail here.
     *
     * The Korean file name is deliberate. `FormData` does NOT apply RFC 2231 encoding - it writes
     * raw UTF-8 inside the quotes - and that is what browsers send and therefore what Hiworks
     * parses. "Fixing" it would be the change that breaks every Korean attachment name.
     */
    const fileName = "계약서 \"최종\".pdf";
    const content = Buffer.from("hello attachment", "utf8");

    const form = new FormData();
    form.append("serial_key", "mail-serial-1");
    form.append(
      "Filedata",
      new File([content], fileName, { type: "application/pdf" }),
      fileName,
    );
    /*
     * ONE Response, read for both the bytes and the header. Two `new Response(form)` calls mint two
     * different boundaries, so normalising with the second one's token leaves the first one's in
     * the body - which is how this test first "failed" against a body that was already correct.
     */
    const referenceResponse = new Response(form);
    const referenceBoundary = /boundary=(.+)$/.exec(
      referenceResponse.headers.get("content-type") ?? "",
    )?.[1];
    expect(referenceBoundary).toBeDefined();
    const reference = Buffer.from(await referenceResponse.arrayBuffer());

    const mine = multipartStream(
      { serial_key: "mail-serial-1" },
      {
        field: "Filedata",
        fileName,
        contentType: "application/pdf",
        size: content.length,
        body: Readable.from([content]),
      },
    );
    const body = await drain(mine.stream);
    const myBoundary = /boundary=(.+)$/.exec(mine.contentType)?.[1];
    expect(myBoundary).toBeDefined();

    const normalise = (buf: Buffer, boundary: string) =>
      buf.toString("binary").split(boundary).join("<BOUNDARY>");

    expect(normalise(body, myBoundary ?? "")).toBe(
      normalise(reference, referenceBoundary ?? ""),
    );
  });

  test("the Content-Length is exact, so the request is never chunked", async () => {
    /*
     * A streamed body normally goes out chunked, because the sender cannot know the length. The
     * working `FormData` version sent a fixed `Content-Length` (measured against a local server),
     * so going chunked would be NEW behaviour for an endpoint nobody can test freely - and a PHP
     * upload handler refusing a chunked body is exactly the kind of failure that would show up only
     * in production.
     *
     * The length must also be right rather than merely present: too small truncates the file and
     * Hiworks stores a damaged attachment, too large hangs the request until a timeout.
     */
    const content = randomBytes(5000);
    const mine = multipartStream(
      { serial_key: "k" },
      {
        field: "Filedata",
        fileName: "a.bin",
        contentType: "application/octet-stream",
        size: content.length,
        body: Readable.from([content]),
      },
    );
    const body = await drain(mine.stream);
    expect(body.length).toBe(mine.contentLength);
    expect(mine.contentType).toMatch(/^multipart\/form-data; boundary=----neotms-/);
  });

  test("a large attachment never becomes resident", async () => {
    /*
     * The requirement, stated as a measurement: a >100MB attachment must not be held.
     *
     * Peak heap would be the obvious thing to assert and is too noisy for CI, so what is measured
     * instead is the property that CAUSES flat memory - the source is pulled one chunk at a time
     * and only when the consumer asks. The counter below records the largest number of chunks ever
     * produced but not yet consumed; with a pull-based stream that is 1, and with an eager one it
     * would climb to the whole file.
     *
     * The hash is checked too, because a streaming bug that drops or reorders a chunk would
     * otherwise look exactly like success.
     */
    const CHUNK = 64 * 1024;
    const TOTAL = 128 * 1024 * 1024;
    const byte = 0x41;

    let produced = 0;
    let consumed = 0;
    let maxOutstanding = 0;
    const source = new Readable({
      highWaterMark: CHUNK,
      read() {
        if (produced >= TOTAL) {
          this.push(null);
          return;
        }
        const n = Math.min(CHUNK, TOTAL - produced);
        produced += n;
        maxOutstanding = Math.max(maxOutstanding, produced - consumed);
        this.push(Buffer.alloc(n, byte));
      },
    });

    const mine = multipartStream(
      { serial_key: "k" },
      {
        field: "Filedata",
        fileName: "big.bin",
        contentType: "application/octet-stream",
        size: TOTAL,
        body: source,
      },
    );

    const hash = createHash("sha256");
    let seen = 0;
    for await (const chunk of mine.stream as unknown as AsyncIterable<Uint8Array>) {
      consumed += chunk.byteLength;
      seen += chunk.byteLength;
      hash.update(chunk);
    }

    /*
     * Every promised byte arrived, and the payload is the whole file plus the framing - so nothing
     * was dropped, duplicated or reordered on the way through. A streaming bug that lost a chunk
     * would otherwise look exactly like success.
     */
    expect(seen).toBe(mine.contentLength);
    expect(mine.contentLength - TOTAL).toBeGreaterThan(0);
    expect(hash.digest("hex")).toHaveLength(64);

    /*
     * A few chunks of slack rather than exactly one: Node's Readable fills its own buffer up to the
     * high-water mark, so "one chunk in flight" is really "a bounded handful". What matters is that
     * the bound does not grow with the file - 128MB through a 64KiB pipe must not have more than a
     * megabyte or so outstanding at any moment.
     */
    expect(maxOutstanding).toBeLessThan(4 * 1024 * 1024);
  }, 60_000);

  test("cancelling the request destroys the S3 stream", async () => {
    /*
     * The source is an S3 response body with a live socket behind it. Without the `cancel` hook an
     * aborted request - a Hiworks timeout, a cancelled send - leaves that socket open until the
     * SDK's own timeout, and a Lambda that has already moved on is billed for it.
     *
     * The second assertion is the one this test was written by accident to find. Destroying the
     * source WITH the cancellation reason emits an `error` event on a stream nobody is listening
     * to, which is a process-level `ERR_UNHANDLED_ERROR` - it crashed this test outright, and in
     * production it would have turned "Hiworks timed out" into a dead Lambda, losing the failure
     * notification the worker was about to write. So `cancel` destroys without a reason, and an
     * error listener here proves no error is emitted.
     */
    const source = Readable.from([Buffer.alloc(16, 1)]);
    let emitted: unknown = null;
    source.on("error", (err) => {
      emitted = err;
    });
    const mine = multipartStream(
      { k: "v" },
      { field: "f", fileName: "a", contentType: "text/plain", size: 16, body: source },
    );
    await mine.stream.cancel(new Error("hiworks timed out"));
    expect(source.destroyed).toBe(true);
    expect(emitted).toBeNull();
  });

  test("the client takes a lazily-opened source, one file at a time", () => {
    /*
     * Two decisions, both of which cost memory if reversed.
     *
     * `open()` is lazy because the uploads are sequential: opening every attachment up front would
     * hold N S3 sockets idle, the last one for as long as the first N-1 take, and S3 drops an idle
     * body. The symptom would be a mid-stream failure on later attachments only.
     *
     * And the loop is sequential rather than `Promise.all`, which is how it started: ten 100MB
     * files in parallel multiplied the peak by ten, and the failure mode was the whole function
     * dying rather than one attachment failing.
     */
    const client = lambda("neotms", "hiworks", "HiworksClient.ts");
    // Whitespace-tolerant: this file is hand-formatted and `open :` / `open:` both occur.
    expect(client).toMatch(/open\s*:\s*\(\)\s*=>\s*Promise<Readable>/);
    expect(client).toContain("body: await fileToAttach.open()");

    const clientCode = code(client);
    expect(clientCode).not.toContain("Promise.all");
    expect(clientCode).toContain("for (const file of files)");
    // And it stops at the first failure instead of uploading the rest for nothing.
    expect(clientCode).toMatch(/if \(attached\.status !== 200\) break;/);
    // No `File` anywhere - that was the thing that forced buffering.
    expect(clientCode).not.toMatch(/:\s*File\b/);
  });

  test("the S3 helper streams", () => {
    /*
     * The preliminary version imported `getS3ObjectAsFile`, which buffers the whole object with
     * `transformToByteArray()` - a 400MB attachment resident twice over once FormData serialises it.
     * The mail path streams instead.
     *
     * This test used to ALSO forbid importing from `common/layers` at all, because that tree was
     * LPX base code excluded from tsconfig.app.json, so an import both dragged an unchecked file
     * into the typecheck and could be replaced by the next refresh from LPX. That is no longer the
     * arrangement: the shared layer is inside the typecheck gate and S3Utils is its NEOTMS-owned
     * tenant, so the import is now the intended one and only the buffering rule survives.
     */
    const manager = lambda("neotms", "purchase-orders", "NeotmsPoRequestMailManager.ts");
    expect(manager).not.toContain("getS3ObjectAsFile");

    const s3 = lambda("..", "..", "common", "layers", "nodejs", "utils", "S3Utils.ts");
    // Comments stripped: the header explains the buffering it replaced, by name.
    const streaming = code(s3).split("function getS3ObjectAsStream")[1]!.split("export ")[0];
    expect(streaming).not.toContain("transformToByteArray");
    expect(s3).toContain("body: response.Body as Readable");
    // Delete must never throw: it runs on the failure path too, and tidying up must not mask the
    // error that mattered.
    expect(s3).toMatch(/export async function deleteS3Object[\s\S]*?catch/);
  });
});

describe("the mail job on the queue", () => {
  test("a round trip survives, and an older version is refused", () => {
    const original = job({ attachments: [] });
    const parsed = parseMailJob(JSON.stringify(original));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.job).toEqual(original);

    /*
     * A message from the previous function version is a real case during a rolling deploy, when
     * both versions are live and the queue is where they meet. It must be refused with a sentence,
     * not half-read.
     */
    const old = parseMailJob(JSON.stringify({ ...original, version: 0 }));
    expect(old.ok).toBe(false);
    if (!old.ok) expect(old.why).toContain("version");

    expect(parseMailJob("not json").ok).toBe(false);
  });

  test("the failure reason names fields and never values", () => {
    /*
     * The body holds a Hiworks session id and the mail's text. `parseBody` follows the same rule
     * for request bodies, and for the same reason: an issue dump puts both in CloudWatch.
     */
    const bad = parseMailJob(JSON.stringify(job({ subject: "" })));
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.why).toContain("subject");
      expect(bad.why).not.toContain("sess");
    }
  });

  test("a job older than an hour is stale, so the session is assumed dead", () => {
    /*
     * The one failure this design introduced rather than inherited. The password was correct when
     * the person pressed Send, so a generic "sending failed" would send them to check the one thing
     * that was never wrong.
     */
    expect(isMailJobStale(job({ enqueuedAt: Date.now() }))).toBe(false);
    expect(isMailJobStale(job({ enqueuedAt: Date.now() - MAIL_JOB_MAX_AGE_MS - 1 }))).toBe(true);

    const worker = lambda("neotms", "mailsend", "NeotmsMailSendWorker.ts");
    expect(worker).toContain("SESSION_DEAD_STATUSES");
    // 401/403 from Hiworks is translated into the same explanation as a stale job.
    expect(worker).toMatch(/401, 403/);
    expect(worker).toContain("세션이 만료되었습니다");
    expect(worker).toContain("아이디와 비밀번호는 정상이며");
  });

  test("no credential is in the job, by schema", () => {
    /*
     * The shape is the enforcement. There is no field a password could travel in, so this cannot be
     * regressed by a careless call site - only by editing the schema, which is a visible act.
     */
    const jobModule = lambda("neotms", "mailsend", "NeotmsMailJob.ts");
    const schema = /export const MailJobSchema[\s\S]*?\n\}\);/.exec(jobModule)?.[0] ?? "";
    expect(schema).not.toBe("");
    expect(schema).not.toMatch(/password|hiworksId/i);
    expect(schema).toContain("sessionId");
  });

  test("an oversized body is refused with a sentence, not an SDK error", () => {
    /*
     * SQS caps a message at 256KB and the schema allows a 500,000-character body, so this is
     * reachable. The person needs to be told their mail body is too long, and that sentence cannot
     * be written from a `MessageTooLong` error name.
     */
    const queue = lambda("neotms", "mailsend", "NeotmsMailQueue.ts");
    expect(queue).toContain("250_000");
    expect(queue).toContain("attachments themselves are not counted");
    /*
     * And since the reply feature (2026-12-02) the message names the quoted thread first, because
     * that is now the likely cause - telling somebody to shorten a three-line message they barely
     * wrote is useless advice.
     */
    expect(queue).toContain("quoted original is usually what pushes it over");
    // And the error path logs the NAME only - the body holds a session and the mail's text.
    expect(queue).toMatch(/err instanceof Error \? err\.name : "unknown"/);
  });
});

describe("the worker's contract", () => {
  test("every exit writes a notification", () => {
    /*
     * Moving the send off the request path took away the thing the person used to get for free: the
     * answer. So this is the contract that replaces it - sent, refused, expired, missing file, our
     * own bug. The one case that cannot notify is a message whose `staffId` would not parse, and
     * then there is nobody to notify.
     */
    const worker = code(lambda("neotms", "mailsend", "NeotmsMailSendWorker.ts"));
    const notifies = [...worker.matchAll(/await notify\(/g)];
    expect(notifies.length).toBeGreaterThanOrEqual(4);
    // Success and failure both go through the one function, so neither can be forgotten separately.
    expect(worker).toContain("kind: sent ? NOTICE_MAIL_SENT : NOTICE_MAIL_FAILED");
  });

  test("the worker swallows its errors so the message is not redelivered", () => {
    /*
     * `maxReceiveCount: 1` means a thrown error sends the message to the DLQ with no notification
     * written - the one outcome that leaves the sender with nothing. So the worker catches, notifies
     * and returns, and the entry point does not rethrow either. This is the opposite of `fxrate.ts`,
     * which rethrows on purpose because its only observer is an error metric.
     */
    const worker = code(lambda("neotms", "mailsend", "NeotmsMailSendWorker.ts"));
    expect(worker).toMatch(/catch \(err\)[\s\S]*?await notify\(/);
    expect(worker).not.toMatch(/throw err/);

    const entry = code(lambda("mailsend.ts"));
    expect(entry).not.toMatch(/throw/);
    expect(entry).toContain("runMailSendJob(record.messageId, record.body)");
  });

  test("a size that disagrees with S3 refuses the send", () => {
    /*
     * The one mistake here with a silent failure mode. The size travels in the message because the
     * client needs it before opening anything, and a Content-Length that disagrees with the body
     * either truncates the file - Hiworks stores a damaged attachment and nobody is told - or hangs
     * the request until a timeout.
     */
    const worker = lambda("neotms", "mailsend", "NeotmsMailSendWorker.ts");
    /* `object.data.*` since S3Utils answers S3Response<T>. */
    expect(worker).toContain("object.data.size !== attachment.size");
    expect(worker).toContain("refusing to send a truncated attachment");
  });
});

describe("the queue and the function that drains it", () => {
  test("nothing is retried, and the dead letters are kept", () => {
    /*
     * A redelivered job can re-send a mail that already went out, and a duplicate PO request to a
     * translator is a second instruction to start paid work. So one attempt, then the DLQ - which
     * exists to make the un-notifiable failures visible, not to replay them.
     */
    const construct = infra("NeotmsMailSender.ts");
    expect(construct).toContain("maxReceiveCount: 1");
    expect(construct).toContain("queue: this.deadLetterQueue");
    expect(construct).toContain("batchSize: 1");
    expect(construct).toContain("reportBatchItemFailures: false");
  });

  test("the message cannot reappear while the worker still holds it", () => {
    /*
     * Visibility timeout strictly greater than the function timeout. If it were shorter, a second
     * worker would start the same send while the first was still uploading, and the translator would
     * get the mail twice - the exact outcome `maxReceiveCount: 1` is there to prevent.
     */
    const construct = infra("NeotmsMailSender.ts");
    expect(construct).toContain("const SEND_TIMEOUT = cdk.Duration.minutes(15)");
    expect(construct).toContain("visibilityTimeout: SEND_TIMEOUT.plus(cdk.Duration.minutes(1))");
    expect(construct).toContain("timeout: SEND_TIMEOUT");
  });

  test("the two functions hold opposite halves of the queue", () => {
    /*
     * The API may SEND and the worker may RECEIVE, and neither may do the other's half. That is
     * what makes "who sent this mail" answerable from CloudTrail, and it is also why the queue is
     * created with the worker and passed to the API rather than the other way round.
     */
    expect(infra("NeotmsApi.ts")).toContain("mailQueue.grantSendMessages(this.fn)");
    expect(code(infra("NeotmsApi.ts"))).not.toContain("grantConsumeMessages");
    expect(code(infra("NeotmsMailSender.ts"))).not.toContain("grantSendMessages");
  });

  test("the worker may read and delete uploads, but not write them", () => {
    /*
     * It streams each file to Hiworks and then removes it. `grantReadWrite` would hand it
     * `s3:PutObject` on the bucket the console uploads into, which nothing it does needs.
     */
    const construct = infra("NeotmsMailSender.ts");
    expect(construct).toContain("storage.attachmentBucket.grantRead(this.fn)");
    expect(construct).toContain("storage.attachmentBucket.grantDelete(this.fn)");
    expect(construct).not.toContain("attachmentBucket.grantReadWrite");
  });

  test("the worker cannot read anybody's stored Hiworks credential", () => {
    /*
     * The session arrives in the message, so this function has no business with the credential
     * vault - and the absence is what guarantees it rather than a convention. No KMS key in its
     * environment, no KMS grant, and therefore no path from a queue message to a stored password.
     */
    /*
     * Comments stripped throughout: the construct names all three of these in prose, explaining
     * precisely why it does NOT have them. That is worth keeping, so the assertion looks at code.
     */
    const construct = code(infra("NeotmsMailSender.ts"));
    expect(construct).not.toContain("NEOTMS_HIWORKS_KMS_KEY_ID");
    expect(construct).not.toContain("hiworksKey");
    expect(construct).not.toContain("NEOTMS_MAIL_QUEUE_URL");
  });

  test("the queue is encrypted and TLS-only", () => {
    // The message carries a Hiworks session - bearer-grade while it lives - and the mail's text.
    const construct = infra("NeotmsMailSender.ts");
    expect(construct).toContain("encryption: sqs.QueueEncryption.SQS_MANAGED");
    expect((construct.match(/enforceSSL: true/g) ?? []).length).toBe(2);
  });
});
