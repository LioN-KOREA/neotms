// SPDX-License-Identifier: MIT
//
// Files attached to a Hiworks 품의 (팀장님 2026-12-16).
//
// The console uploads each file to S3 with a presigned PUT and sends the TOKENS - exactly the shape
// the PO request mail already uses. What differs is what happens to them afterwards: a mail
// attachment is handed to a queue and uploaded by a worker with fifteen minutes, while a 품의
// attachment is uploaded HERE, inside the request that raises the document, because
// `postCompanyDocumentForApproval` needs the ids Hiworks hands back for `pAttachedFile[]`. There is
// no way to post the document first and attach afterwards.
//
// ## That puts the whole feature inside API Gateway's 29 seconds
//
// Which is the one fact this module is organised around, and the reason for all three of the
// bounds below:
//
//   * at most `MAX_DOCUMENT_ATTACHMENTS` files, at most `MAX_DOCUMENT_UPLOAD_BYTES` each, both
//     checked at registration (NeotmsAttachmentManager) and again here against the size S3 reports,
//   * `UPLOAD_CONCURRENCY` uploads in flight at once, so five files take roughly two files' worth
//     of wall time rather than five,
//   * and a DEADLINE, which is what actually protects the request: the arithmetic above assumes a
//     connection speed nobody here can promise, so the clock is checked before each upload starts.
//
// Hitting the deadline ends the submission with a sentence the submitter can act on. The
// alternative is API Gateway returning a bare 504 after 29 seconds, which the console can only
// render as "something went wrong" - and the document would not have been raised either way.
//
// ## Why a failed upload refuses the whole document
//
// A 지출결의서 that reaches an approver with three of its five receipts, and no sign that two are
// missing, is worse than one that was never raised: the approver sees a complete-looking document.
// So any failure here returns an error and nothing is posted. The S3 objects and their token rows
// are left alone on failure, which is what makes the retry work without re-uploading from the
// browser; they are removed only after the document is safely in Hiworks.

import {
  attachFileToCompanyDocument,
  type HiworksApprovalType,
  type HiworksAttachmentSource,
  type HiworksDocumentApproverUser,
  type HiworksDocumentFileAttachResult,
} from "./HiworksClient.js";
import { NeotmsEnv } from "../../env/NeotmsEnv.js";
import { dynamoDBDelete, dynamoDBGet } from "../../../../common/layers/nodejs/utils/DynamoDBUtils.js";
import { deleteS3Object, headS3Object, getS3ObjectAsStream } from "../../../../common/layers/nodejs/utils/S3Utils.js";
import {
  AttachmentDeleteOps,
  AttachmentGetOps,
} from "../attachments/NeotmsAttachment.dbops.js";
import {
  MAX_DOCUMENT_ATTACHMENTS,
  MAX_DOCUMENT_UPLOAD_BYTES,
} from "../attachments/NeotmsAttachmentManager.js";

/** One resolved upload, ready to be streamed from S3 into Hiworks. */
export type DocumentAttachment = {
  objectKey: string;
  fileName: string;
  contentType: string;
  size: number;
  token: string;
};

/**
 * How many uploads are in flight at once.
 *
 * Three rather than all five: the files go to one host over one network path, so beyond a small
 * number they compete for the same bandwidth and finish no sooner - while every concurrent upload
 * is another S3 response body held open and another multipart buffer in a 1024MB function. Three is
 * enough to hide the per-request latency, which is what the parallelism is actually for.
 */
const UPLOAD_CONCURRENCY = 3;

/**
 * API Gateway's hard ceiling, and what this module refuses to spend of it.
 *
 * `RESERVED_MS` is what is left for the document post itself plus the response on the way out. If
 * the uploads ate the whole budget, the request would die having uploaded every file and raised no
 * document - the worst of both, since the submitter waited the full 29 seconds for nothing.
 */
const REQUEST_BUDGET_MS = 29_000;
const RESERVED_MS = 7_000;

/**
 * The moment after which no further upload may START.
 *
 * Taken from when the submission began rather than from when the uploads do, because everything in
 * between - the Hiworks sign-in, the approver list, the account lookup - is spending the same 29
 * seconds. An upload already running is allowed to finish: cutting one off mid-stream would leave a
 * damaged file in Hiworks's staging area, and it is about to be abandoned anyway.
 */
export const uploadDeadlineFrom = (startedAt: number): number =>
  startedAt + REQUEST_BUDGET_MS - RESERVED_MS;

/**
 * Turn the tokens the console named into uploads this caller is allowed to attach.
 *
 * Every check is the PO request mail's check, for the reason its own header gives: the console may
 * NAME tokens, and must not be able to name somebody else's. A token is 256 bits of randomness, so
 * this guards against one that leaked rather than one that was guessed - and without the `poId`
 * check a leaked token could be attached to any document by anyone who could reach the endpoint.
 *
 * The two checks that are NOT in the mail version:
 *
 *   * `purpose`, which refuses a token registered for a mail. Those are allowed to be 1.5GB, and
 *     one of them on a 품의 would run the request into the ceiling - see `AttachmentPurpose`.
 *   * the size, re-read from S3 rather than believed from the registration. `sizeBytes` at
 *     registration is what the browser SAID the file was; the presigned PUT does not enforce it,
 *     so the only honest figure is the one `HeadObject` reports now. That HEAD is also the only
 *     proof the upload actually completed, since the token row is written before the browser PUTs.
 */
export async function resolveDocumentAttachments(
  poIds: ReadonlySet<string>,
  tokens: readonly string[],
): Promise<{ attachments: DocumentAttachment[] } | { error: string }> {
  if (tokens.length > MAX_DOCUMENT_ATTACHMENTS) {
    return {
      error: `첨부파일은 한 번에 최대 ${String(MAX_DOCUMENT_ATTACHMENTS)}개까지 올릴 수 있습니다.`,
    };
  }

  const attachments: DocumentAttachment[] = [];
  for (const token of tokens) {
    const found = await dynamoDBGet(AttachmentGetOps(token));
    const record = found.data;
    /*
     * One message for "no such token", "belongs to another PO" and "registered for a mail".
     * Telling them apart would confirm to the caller that a token they hold is real but is not
     * theirs to use here, which is more than a refusal needs to say.
     */
    if (!record || !poIds.has(record.poId) || record.purpose !== "approval-document") {
      return { error: "첨부파일을 찾을 수 없습니다. 다시 올린 뒤 시도해 주세요." };
    }
    if (record.expiresAt <= Date.now()) {
      return { error: "첨부파일이 만료되었습니다. 다시 올린 뒤 시도해 주세요." };
    }

    const head = await headS3Object(NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME, record.objectKey);
    if (!head.success) {
      /*
       * A missing object and an unreachable bucket used to be the same `null` here, and got the same
       * sentence. They are different things to be told: 404 means the row exists and the object does
       * not, which the person fixes by uploading again, while anything else means the upload they
       * already did may be perfectly fine and the fault is ours. Telling them to re-upload in that
       * case is advice that cannot work.
       */
      if (head.status === 404) {
        return {
          error: `${record.fileName} 의 업로드가 끝나지 않았거나 이미 사용되었습니다. 다시 올려 주세요.`,
        };
      }
      console.error(`[neotms] approval document head failed : S3 ${String(head.status)} ${head.message}`);
      return { error: `${record.fileName} 을(를) 저장소에서 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.` };
    }
    if (head.data.size === 0) {
      return { error: `${record.fileName} 은(는) 빈 파일입니다. 다시 올려 주세요.` };
    }
    if (head.data.size > MAX_DOCUMENT_UPLOAD_BYTES) {
      return {
        error:
          `${record.fileName} 은(는) ${String(Math.round(head.data.size / 1024 / 1024))}MB 로, 품의 첨부파일 ` +
          `한 개의 상한인 ${String(Math.round(MAX_DOCUMENT_UPLOAD_BYTES / 1024 / 1024))}MB 를 넘습니다.`,
      };
    }

    attachments.push({
      objectKey: record.objectKey,
      /* The name the uploader gave it, not the sanitised key - that is what the approver sees. */
      fileName: record.fileName,
      contentType: record.contentType || head.data.contentType,
      size: head.data.size,
      token,
    });
  }

  return { attachments };
}

/**
 * One attachment as a lazily-opened stream, with the length re-checked at open time.
 *
 * A `Content-Length` that disagrees with the body is the one mistake here with a silent failure
 * mode: too small truncates the file and Hiworks accepts a damaged attachment, too large hangs the
 * request until something times out. The size was read from S3 moments ago, so this is defence
 * against the object changing underneath rather than against a wrong guess.
 */
function attachmentSource(attachment: DocumentAttachment): HiworksAttachmentSource {
  return {
    fileName: attachment.fileName,
    contentType: attachment.contentType,
    size: attachment.size,
    open: async () => {
      const object = await getS3ObjectAsStream(
        NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME,
        attachment.objectKey,
      );
      if (!object.success) {
        throw new Error(
          `${attachment.fileName} 을(를) 저장소에서 찾을 수 없습니다. (S3 ${String(object.status)})`,
        );
      }
      if (object.data.size !== attachment.size) {
        object.data.body.destroy();
        throw new Error(`${attachment.fileName} 의 크기가 달라졌습니다. 다시 올려 주세요.`);
      }
      return object.data.body;
    },
  };
}

/** The document settings every upload is registered against - the same ones the post carries. */
export type DocumentUploadContext = {
  senderNodeId: number;
  yearsPreserved: number;
  securityLevel: string;
  approvers: { user: HiworksDocumentApproverUser; approvalType: HiworksApprovalType }[];
  /** Epoch ms after which no further upload may start. `uploadDeadlineFrom` computes it. */
  deadline: number;
};

/**
 * Upload every attachment to Hiworks and hand back the ids, IN THE ORDER THEY WERE GIVEN.
 *
 * The order is load-bearing and the parallelism is why it has to be said. Results are written into
 * their own slot rather than pushed as each upload finishes, so the `pAttachedFile[]` list matches
 * what the submitter arranged on screen. Pushing would order the attachments by upload speed, which
 * on a document listing receipts against numbered rows would look like a mistake nobody made.
 */
export async function uploadDocumentAttachments(
  session: { sessionId: string; officeId: string },
  context: DocumentUploadContext,
  attachments: readonly DocumentAttachment[],
  /*
   * Test seam, in the spirit of `_resetS3Client`. The ordering and the deadline are the two things
   * here worth proving by RUNNING rather than by reading - both are about what happens when several
   * uploads are in flight, which is not something a reader can check - and neither has anything to
   * do with S3. Opening a bucket in a unit test would make those two facts untestable.
   */
  sourceOf: (attachment: DocumentAttachment) => HiworksAttachmentSource = attachmentSource,
): Promise<{ files: HiworksDocumentFileAttachResult[] } | { error: string }> {
  if (attachments.length === 0) return { files: [] };

  const results: (HiworksDocumentFileAttachResult | null)[] = attachments.map(() => null);
  let failure: string | null = null;
  let next = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= attachments.length || failure !== null) return;
      const attachment = attachments[index]!;

      if (Date.now() >= context.deadline) {
        /*
         * Checked before STARTING, never mid-upload. The submitter is told which file it stopped
         * at, because "it was too slow" with no subject is not something anybody can act on -
         * knowing it was the 50MB scan tells them what to leave out.
         */
        failure =
          `첨부파일을 올리는 데 시간이 너무 오래 걸려 ${attachment.fileName} 부터는 올리지 못했습니다. ` +
          `파일 수를 줄이거나 크기를 줄여서 다시 시도해 주세요.`;
        return;
      }

      try {
        const uploaded = await attachFileToCompanyDocument(
          session,
          context.senderNodeId,
          context.yearsPreserved,
          context.securityLevel,
          context.approvers,
          sourceOf(attachment),
        );
        if (!uploaded.result) {
          console.error(
            `[hiworks] document attachment upload failed for ${attachment.fileName} ` +
              `(status ${String(uploaded.status)}, ${String(attachment.size)} bytes).`,
          );
          failure = `${attachment.fileName} 을(를) Hiworks 에 올리지 못했습니다. 잠시 후 다시 시도해 주세요.`;
          return;
        }
        results[index] = uploaded.result;
      } catch (err) {
        console.error(`[hiworks] document attachment ${attachment.fileName} could not be read:`, err);
        failure = err instanceof Error ? err.message : `${attachment.fileName} 을(를) 올리지 못했습니다.`;
        return;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(UPLOAD_CONCURRENCY, attachments.length) }, () => worker()),
  );

  if (failure !== null) return { error: failure };
  /*
   * Belt and braces: a null slot here would mean a worker returned without filling it and without
   * recording a failure, which no path above does. Posting the document with a hole in the
   * attachment list is exactly the outcome this module exists to prevent, so it is checked rather
   * than assumed away with a cast.
   */
  const files = results.filter((file): file is HiworksDocumentFileAttachResult => file !== null);
  if (files.length !== attachments.length) {
    console.error(
      `[hiworks] ${String(attachments.length - files.length)} attachment(s) finished with neither ` +
        `a result nor an error; refusing to post an incomplete document.`,
    );
    return { error: "첨부파일을 모두 올리지 못했습니다. 다시 시도해 주세요." };
  }
  return { files };
}

/**
 * Remove every object that made it into the document, and the token row that pointed at it.
 *
 * Called only AFTER the document is safely in Hiworks - the file lives there now, so this copy is
 * finished. Never throws: a document that was raised must not be reported as a failure because a
 * bucket delete was briefly refused, and both the object and the row expire on their own anyway.
 */
export async function discardDocumentAttachments(
  attachments: readonly DocumentAttachment[],
): Promise<void> {
  for (const attachment of attachments) {
    try {
      await deleteS3Object(NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME, attachment.objectKey);
      await dynamoDBDelete(AttachmentDeleteOps(attachment.token));
    } catch (err) {
      console.warn(
        `[hiworks] could not clean up the attachment ${attachment.fileName}: ` +
          `${err instanceof Error ? err.name : "unknown"}. Its TTL and the bucket rule will remove it.`,
      );
    }
  }
}
