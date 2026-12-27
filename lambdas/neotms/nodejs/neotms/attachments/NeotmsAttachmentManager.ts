// SPDX-License-Identifier: MIT
//
// Uploading a file for a PO request mail, and serving it back to the translator 21 days later.
//
// ## Two endpoints, two completely different audiences
//
// `createUpload` is called by a signed-in PM composing a mail. `resolveDownload` is called by a
// translator - somebody with no account here, clicking a link in their inbox - and is therefore
// the only route in this API that is not behind the guard at all. That asymmetry is the whole
// security design of this module, so it is stated in one place:
//
//   * The upload endpoint is permissioned, scoped to a PO the caller can already see, and the key
//     it hands out is chosen by the server. The browser never names a key.
//   * The download endpoint takes a token and nothing else. It cannot be enumerated (the token is
//     256 bits of randomness), it cannot be widened (the row names exactly one object key), and it
//     cannot outlive its row. What it does NOT do is prove who is asking, because nothing about a
//     translator is known to this system.
//
// ## Why the bytes never pass through this function
//
// The browser PUTs straight to S3 with a presigned URL, and the translator GETs straight from S3
// after a redirect. A 100MB file through Lambda would hit the 6MB response payload limit on the
// way out and bill for the transfer in both directions. The bucket's CORS rule exists for exactly
// this, and the attachment bucket was built this way before anything used it (NeotmsStorage.ts).

import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomBytes } from "node:crypto";
import { NeotmsEnv } from "../../../../common/layers/nodejs/env/NeotmsEnv.js";
import { dynamoDBGet, dynamoDBPut } from "../../../../common/layers/nodejs/utils/DynamoDBUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok } from "../NeotmsResult.js";
import type { AttachmentUploadInput, TranslatorFileUploadInput } from "../neotms.schemas.js";
import {
  ATTACHMENT_TTL_DAYS,
  AttachmentGetOps,
  AttachmentPutOps,
  type AttachmentPurpose,
} from "./NeotmsAttachment.dbops.js";

/**
 * How long the browser has to finish the upload. Minutes, not days: this URL is handed to the
 * person who asked for it and used immediately, and it writes rather than reads.
 */
const UPLOAD_URL_TTL_SECONDS = 15 * 60;

/**
 * How long the redirect target is good for. Seconds, because the browser follows it at once.
 *
 * Short on purpose: this is the only URL in the system that points directly at the object, and it
 * is handed to somebody outside the company. If it leaks - a referrer header, a shared screenshot,
 * a proxy log - it is already useless. The link the translator keeps is ours, and it is revocable.
 */
const DOWNLOAD_URL_TTL_SECONDS = 60;

/** 1.5GB, the ceiling the bucket was sized for. The queue worker has fifteen minutes to send it. */
const MAX_UPLOAD_BYTES = 1500 * 1024 * 1024;

/**
 * 10MB per file for a 품의 attachment (팀장님 2026-12-16), against 1.5GB for a mail one.
 *
 * The difference is not a policy choice, it is the two features' time budgets. A mail attachment is
 * uploaded to Hiworks by the queue worker, which Lambda allows fifteen minutes. A document
 * attachment is uploaded inside the request that raises the 품의, and that request lives on the API
 * Lambda behind API Gateway's hard 29-second ceiling - so the bytes have to fit in what is left of
 * those 29 seconds after a Hiworks sign-in, an approver list and the document post.
 *
 * `MAX_DOCUMENT_ATTACHMENTS` is the other half of the same budget. Five at 10MB is the set that
 * still finishes on an ordinary connection; see `uploadDocumentAttachments`, which also stops on
 * the clock rather than trusting this arithmetic.
 */
export const MAX_DOCUMENT_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENT_ATTACHMENTS = 5;

/**
 * 10MB per file held against a translator (CV, NDA, tax residency certificate), and ten of them
 * per save.
 *
 * Neither number comes from a time budget, unlike the two above: nothing streams these anywhere
 * inside a request. The object is written by the browser straight to S3 and stays there, and the
 * save only writes a row naming it. The ceiling is here because the ceiling has to be somewhere -
 * `translator_file.byte_size` allows 100MB, which is the storage limit rather than a sensible
 * upload - and because a CV that does not fit in 10MB is a scanned one that should be a PDF.
 *
 * Ten rather than legacy's five. TRANTB_MAIN had TRAN_FILE_1..TRAN_FILE_5, five numbered columns
 * and therefore a hard five-file ceiling; `translator_file` is a child table precisely so that
 * ceiling could go (db/001). Ten is a guard against a runaway loop, not a product rule.
 */
export const MAX_TRANSLATOR_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TRANSLATOR_FILES = 10;

let client: S3Client | null = null;
const s3 = (): S3Client => (client ??= new S3Client({}));

/** Test seam, matching `_resetClient` in DynamoDBUtils. */
export function _resetS3Client(): void {
  client = null;
}

export type AttachmentUpload = {
  /** PUT the bytes here, with the same content type. Expires in fifteen minutes. */
  uploadUrl: string;
  /** What the send endpoint is given once the upload succeeds. */
  token: string;
  fileName: string;
};

/**
 * A file name that is safe to put in an S3 key and in a `Content-Disposition` header.
 *
 * The original is kept in DynamoDB untouched - it is what the translator should see - and this is
 * only for the key. Stripping the path separators is the part that matters: a name of
 * `../../etc/passwd` would otherwise choose where in the bucket the object lands, and the key is
 * supposed to be the server's decision.
 */
const safeKeyPart = (fileName: string): string =>
  fileName
    .replace(/[\\/]/g, "_")
    .replace(/[^\p{L}\p{N}._-]/gu, "_")
    .slice(0, 120);

/**
 * Hand the browser a presigned PUT and record nothing yet.
 *
 * The row is written HERE rather than after the upload, and that is the opposite of the `tmp/`
 * staging pattern the bucket's lifecycle rule describes. The reason is that the token has to exist
 * before the mail is composed, and the mail is composed after the upload in one dialog - so a
 * two-step confirm would be a second round trip for no gain. The cost is a row that may point at an
 * object that was never written; the lifecycle rule sweeps the object, the TTL sweeps the row, and
 * a link to a missing object answers 404 rather than anything worse.
 */
export async function createUpload(
  caller: NeotmsCaller,
  input: AttachmentUploadInput,
  /*
   * Which feature is registering this, which decides the ceiling and the key prefix. Defaulted so
   * that the mail path reads exactly as it did - the parameter exists for the 품의 one.
   */
  purpose: AttachmentPurpose = "po-mail",
): Promise<ResponseData<AttachmentUpload | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) {
    console.error("NEOTMS_ATTACHMENT_BUCKET_NAME is not set; cannot accept uploads.");
    return { status: 500, body: "Attachment storage is not configured on this deployment." };
  }
  const document = purpose === "approval-document";
  const ceiling = document ? MAX_DOCUMENT_UPLOAD_BYTES : MAX_UPLOAD_BYTES;
  if (input.sizeBytes > ceiling) {
    /*
     * Korean for the document path and English for the mail path, which is not an oversight: the
     * mail dialog's own copy is English here and the 품의 dialogs are Korean throughout. The number
     * is spelled from the constant rather than written into the sentence, so the two cannot drift.
     */
    const megabytes = String(Math.round(ceiling / 1024 / 1024));
    return badRequest(
      document
        ? `${input.fileName} 은(는) ${String(Math.round(input.sizeBytes / 1024 / 1024))}MB 로, ` +
            `품의 첨부파일 한 개의 상한인 ${megabytes}MB 를 넘습니다. 압축하거나 나눠서 올려 주세요.`
        : `That file is ${String(Math.round(input.sizeBytes / 1024 / 1024))}MB, over the ` +
            `${megabytes}MB limit for one attachment. Split it or compress it before uploading.`,
    );
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + ATTACHMENT_TTL_DAYS * 24 * 60 * 60 * 1000;
  /*
   * The key carries the PO and the token, and the token is what makes it unique. The PO id is in
   * there for the benefit of whoever is looking at the bucket a year from now trying to work out
   * what a file was - the application never reads it back out of the key.
   *
   * The prefix names the feature for the same reason, and is the only place the two kinds are told
   * apart in the bucket. The lifecycle rule covers both: it is written against the bucket rather
   * than a prefix (NeotmsStorage), so a document upload abandoned in a closed dialog is swept on
   * the same schedule as a mail one.
   */
  const objectKey = `${document ? "approval-document" : "po-request"}/${input.poId}/${token}/${safeKeyPart(input.fileName)}`;

  const uploadUrl = await getSignedUrl(
    s3(),
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      ContentType: input.contentType,
    }),
    { expiresIn: UPLOAD_URL_TTL_SECONDS },
  );

  const written = await dynamoDBPut(
    AttachmentPutOps(token, {
      objectKey,
      purpose,
      fileName: input.fileName,
      contentType: input.contentType,
      createdBy: caller.mgrId,
      poId: input.poId,
      expiresAt,
    }),
  );
  if (written.status >= 400) {
    console.error(`Could not record the attachment token: ${written.message}`);
    return { status: 500, body: "The upload could not be registered. Please try again." };
  }

  return ok({ uploadUrl, token, fileName: input.fileName });
}

/**
 * Hand the browser a presigned PUT for a file to be held against a translator.
 *
 * ## Why this is not `createUpload` with a third purpose
 *
 * It very nearly is, and the presign and the token row below are deliberately the same shape. What
 * differs is what the token MEANS. For a PO the upload is owned by a row that already exists, so
 * `createUpload` can require a `poId` and write it into the key. A translator file is attached on
 * the REGISTRATION form as often as on the edit one, and during registration the translator has no
 * id yet - it is decided when the form is saved, which is after every one of these uploads has
 * finished. Forcing an owner id here would mean either refusing attachments on new translators
 * (which the legacy form allows) or inventing an id the save then has to reconcile.
 *
 * So the token is the owner until the save binds it. `translatorId` below is written when it
 * happens to be known - editing an existing translator - and is forensic only: `bindTranslatorFiles`
 * reads the token, never this field.
 *
 * ## What is NOT the same
 *
 * The S3 object outlives the token. The Dynamo row still expires on the usual schedule, because its
 * only job is to survive the gap between the upload finishing and the form being saved; the object
 * under `translator/` has no lifecycle rule against it (NeotmsStorage expires `tmp/` and
 * `po-request/` by prefix, nothing else), which is what a signed NDA needs. The consequence to know
 * about: a file uploaded into a form that is then abandoned stays in the bucket with no row
 * pointing at it. That is the same trade the approval-document path already makes, and the cleanup
 * is the reconciliation job `translator_file`'s own comment already calls for.
 */
export async function createTranslatorFileUpload(
  caller: NeotmsCaller,
  input: TranslatorFileUploadInput,
): Promise<ResponseData<AttachmentUpload | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) {
    console.error("NEOTMS_ATTACHMENT_BUCKET_NAME is not set; cannot accept uploads.");
    return { status: 500, body: "첨부파일 저장소가 설정되지 않았습니다." };
  }
  if (input.sizeBytes > MAX_TRANSLATOR_FILE_BYTES) {
    const megabytes = String(Math.round(MAX_TRANSLATOR_FILE_BYTES / 1024 / 1024));
    return badRequest(
      `${input.fileName} 은(는) ${String(Math.round(input.sizeBytes / 1024 / 1024))}MB 로, ` +
        `파일 한 개의 상한인 ${megabytes}MB 를 넘습니다. 압축하거나 나눠서 올려 주세요.`,
    );
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + ATTACHMENT_TTL_DAYS * 24 * 60 * 60 * 1000;
  /*
   * `new` where the translator is not yet saved. It is a folder name in a bucket, not an id the
   * application ever reads back - the token below it is what makes the key unique.
   */
  const objectKey = `translator/${input.translatorId ?? "new"}/${token}/${safeKeyPart(input.fileName)}`;

  const uploadUrl = await getSignedUrl(
    s3(),
    new PutObjectCommand({ Bucket: bucket, Key: objectKey, ContentType: input.contentType }),
    { expiresIn: UPLOAD_URL_TTL_SECONDS },
  );

  const written = await dynamoDBPut(
    AttachmentPutOps(token, {
      objectKey,
      purpose: "translator-file",
      fileName: input.fileName,
      contentType: input.contentType,
      createdBy: caller.mgrId,
      poId: "",
      ...(input.translatorId ? { translatorId: input.translatorId } : {}),
      expiresAt,
    }),
  );
  if (written.status >= 400) {
    console.error(`Could not record the translator file token: ${written.message}`);
    return { status: 500, body: "업로드를 등록하지 못했습니다. 다시 시도해 주세요." };
  }

  return ok({ uploadUrl, token, fileName: input.fileName });
}

/** What the public download route answers with. A redirect, not bytes. */
export type AttachmentRedirect = { location: string };

/**
 * Turn a token from a mail into a short-lived presigned URL.
 *
 * ## This is the unauthenticated one
 *
 * There is no caller. The translator has no account, and inventing one for them would mean asking
 * somebody outside the company to sign in to a system they have never heard of in order to read a
 * file that was mailed to them. The token is the authorisation, which is why it is 256 bits from
 * `randomBytes` rather than anything derived, sequential or guessable.
 *
 * Everything it can do is bounded by the row: one object key, chosen by the server at upload time,
 * for as long as the row lives. It cannot list, cannot traverse and cannot be widened by anything
 * in the request.
 *
 * ## Expiry is checked here as well as swept by TTL
 *
 * DynamoDB deletes a TTL row within about 48 hours of its timestamp, not at it. Trusting absence
 * would mean a link quietly working for up to two days past the 21 the translator was promised.
 */
export async function resolveDownload(
  token: string,
): Promise<ResponseData<AttachmentRedirect | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) {
    console.error("NEOTMS_ATTACHMENT_BUCKET_NAME is not set; cannot serve downloads.");
    return { status: 500, body: "Attachment storage is not configured on this deployment." };
  }

  const found = await dynamoDBGet(AttachmentGetOps(token));
  const record = found.data;
  /*
   * The same answer for "no such token" and "expired", deliberately. Telling the two apart would
   * let somebody holding an old link learn that it was once valid, and would turn this endpoint
   * into an oracle for whether a guessed token ever existed.
   */
  if (!record || record.expiresAt <= Date.now()) {
    return notFound("file");
  }

  const location = await getSignedUrl(
    s3(),
    new GetObjectCommand({
      Bucket: bucket,
      Key: record.objectKey,
      /*
       * The name the translator uploaded it as, not the key. Without this the browser saves the
       * file under the last path segment, which carries the sanitised name - so a Korean file name
       * would arrive as a row of underscores.
       */
      ResponseContentDisposition: contentDisposition(record.fileName),
      ResponseContentType: record.contentType,
    }),
    { expiresIn: DOWNLOAD_URL_TTL_SECONDS },
  );

  return ok({ location });
}

/**
 * `attachment; filename*=UTF-8''...`, which is how a non-ASCII file name survives the header.
 *
 * The plain `filename=` form is latin-1 only, so a Korean name in it is mojibake or a dropped
 * header depending on the client. RFC 5987's `filename*` is understood by every browser in use and
 * is the only form that carries 번역본.docx intact.
 */
const contentDisposition = (fileName: string): string =>
  `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`;
