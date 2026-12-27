// SPDX-License-Identifier: MIT
//
// Files held against a translator -- legacy 파일첨부, TRANTB_MAIN.TRAN_FILE_1..TRAN_FILE_5.
//
// A CV, a signed NDA, a tax residency certificate. What these have in common, and what makes them
// different from every other attachment in this application, is that they are KEPT. A PO request
// mail's attachment is a staging copy that the queue worker deletes as it sends; a 품의 attachment
// lives long enough to be pushed to Hiworks and is then discarded. These are the record.
//
// Three consequences run through this file:
//
//   1. **The object has no lifecycle rule against it.** `NeotmsStorage` expires `tmp/` after a day
//      and `po-request/` after two; both are prefixed rules, so an object under `translator/` is
//      not covered by either and stays until something deletes it. That is the required behaviour
//      here, and it is worth knowing it comes from the ABSENCE of a rule rather than the presence
//      of one -- adding a bucket-wide expiry later would quietly delete signed NDAs.
//
//   2. **The row, not the token, is the record.** The Dynamo token row still expires on the usual
//      short schedule, because its only job is to survive the gap between the browser finishing
//      its upload and the form being saved. After `bindTranslatorFiles` writes the
//      `translator_file` row, the token is irrelevant and may expire freely.
//
//   3. **Deleting a row does not delete the object.** That is the design `translator_file`'s own
//      comment in db/001 states: a reconciliation job is expected to sweep orphans. Deleting the
//      object here instead would be worse than it looks -- a delete is one click, the object is
//      the only copy of a signed document, and S3 versioning is only enabled on the retained
//      (production) bucket.

import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { dynamoDBGet } from "../../../../common/layers/nodejs/utils/DynamoDBUtils.js";
import { NeotmsEnv } from "../../../../common/layers/nodejs/env/NeotmsEnv.js";
import {
  param,
  pgExecute,
  pgQuery,
  readId,
  readInt,
  readText,
  type SqlOps,
  type SqlRow,
} from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { headS3Object } from "../../../../common/layers/nodejs/utils/NeotmsS3Objects.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import { AttachmentGetOps } from "../attachments/NeotmsAttachment.dbops.js";
import {
  MAX_TRANSLATOR_FILES,
  MAX_TRANSLATOR_FILE_BYTES,
} from "../attachments/NeotmsAttachmentManager.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";

let client: S3Client | null = null;
const s3 = (): S3Client => (client ??= new S3Client({}));

/** Test seam, matching `_resetS3Client` in the attachment manager. */
export function _resetTranslatorFileS3Client(): void {
  client = null;
}

/** How long a download link lives. Short: it is followed immediately by the click that made it. */
const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;

export type TranslatorFileRow = {
  id: string;
  seq: number;
  fileName: string;
  contentType: string | null;
  byteSize: number | null;
  uploadedAt: string | null;
};

const toFileRow = (r: SqlRow): TranslatorFileRow => ({
  id: readId(r, "id") ?? "",
  seq: readInt(r, "seq") ?? 0,
  fileName: readText(r, "file_name") ?? "",
  contentType: readText(r, "content_type"),
  byteSize: readInt(r, "byte_size"),
  uploadedAt: readText(r, "uploaded_at"),
});

const FILE_COLUMNS = `id, seq, file_name, content_type, byte_size, uploaded_at`;

const TranslatorFileListOps = (translatorId: string): SqlOps<TranslatorFileRow[]> => ({
  sql: `
    SELECT ${FILE_COLUMNS}
      FROM translator_file
     WHERE translator_id = :translator_id
     ORDER BY seq
  `,
  parameters: [param("translator_id", translatorId, "id")],
  mapper: (rows) => rows.map(toFileRow),
});

/** The S3 key, which never leaves the server except as a presigned URL. */
const TranslatorFileKeyOps = (
  translatorId: string,
  fileId: string,
): SqlOps<{ key: string; fileName: string } | null> => ({
  sql: `
    SELECT s3_key, file_name
      FROM translator_file
     WHERE id = :id AND translator_id = :translator_id
  `,
  parameters: [param("id", fileId, "id"), param("translator_id", translatorId, "id")],
  mapper: (rows) => {
    const r = rows[0];
    if (!r) return null;
    return { key: readText(r, "s3_key") ?? "", fileName: readText(r, "file_name") ?? "" };
  },
});

const TranslatorFileDeleteOps = (translatorId: string, fileId: string): SqlOps<string | null> => ({
  sql: `
    DELETE FROM translator_file
     WHERE id = :id AND translator_id = :translator_id
     RETURNING id
  `,
  parameters: [param("id", fileId, "id"), param("translator_id", translatorId, "id")],
  mapper: (rows) => (rows[0] ? (readId(rows[0], "id") ?? null) : null),
});

/**
 * Insert the resolved files, numbering them after whatever is already there.
 *
 * `seq` is `UNIQUE (translator_id, seq)`, so the numbers cannot simply start at one on every save.
 * They continue from the current maximum, which is also what makes the display order stable: a file
 * added today sorts after one added last year regardless of name.
 *
 * One statement for the whole batch rather than one per file. Not for speed -- it is at most ten
 * rows -- but because a partial failure halfway through a loop would leave some files bound and
 * some not, with nothing to tell the person which.
 */
const TranslatorFileInsertOps = (
  translatorId: string,
  files: readonly ResolvedFile[],
): SqlOps<number> => ({
  sql: `
    INSERT INTO translator_file (translator_id, seq, s3_key, file_name, content_type, byte_size)
    SELECT :translator_id,
           COALESCE((SELECT max(seq) FROM translator_file WHERE translator_id = :translator_id), 0)
             + f.ord,
           f.key, f.name, f.ctype, f.size
      FROM unnest(:keys::text[], :names::text[], :ctypes::text[], :sizes::bigint[])
           WITH ORDINALITY AS f(key, name, ctype, size, ord)
    RETURNING id
  `,
  parameters: [
    param("translator_id", translatorId, "id"),
    param("keys", files.map((f) => f.objectKey), "textArray"),
    param("names", files.map((f) => f.fileName), "textArray"),
    param("ctypes", files.map((f) => f.contentType), "textArray"),
    param("sizes", files.map((f) => String(f.byteSize)), "textArray"),
  ],
  mapper: (rows) => rows.length,
});

export type ResolvedFile = {
  objectKey: string;
  fileName: string;
  contentType: string;
  byteSize: number;
};

/** Everything that can be wrong with a token, in the order it is worth checking. */
async function resolveToken(token: string): Promise<ResolvedFile | { error: string }> {
  const record = (await dynamoDBGet(AttachmentGetOps(token))).data;
  /*
   * The purpose check is not a formality. Without it a token minted for a PO mail - a path with a
   * far larger size ceiling - could be redeemed here, and the 10MB limit would be advisory.
   */
  if (!record || record.purpose !== "translator-file") {
    return { error: "첨부파일을 찾을 수 없습니다. 다시 올린 뒤 시도해 주세요." };
  }
  if (record.expiresAt <= Date.now()) {
    return { error: `${record.fileName} 의 업로드가 만료되었습니다. 다시 올려 주세요.` };
  }

  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) return { error: "첨부파일 저장소가 설정되지 않았습니다." };

  /*
   * HEAD rather than trusting the size the browser reported when it asked for the URL. That number
   * was a claim made before the upload; this is the object that actually exists.
   */
  const head = await headS3Object(bucket, record.objectKey);
  if (!head) {
    return { error: `${record.fileName} 의 업로드가 끝나지 않았습니다. 다시 올려 주세요.` };
  }
  if (head.size === 0) {
    return { error: `${record.fileName} 은(는) 빈 파일입니다. 다시 올려 주세요.` };
  }
  if (head.size > MAX_TRANSLATOR_FILE_BYTES) {
    return {
      error:
        `${record.fileName} 은(는) ${String(Math.round(head.size / 1024 / 1024))}MB 로, 파일 한 개의 ` +
        `상한인 ${String(Math.round(MAX_TRANSLATOR_FILE_BYTES / 1024 / 1024))}MB 를 넘습니다.`,
    };
  }

  return {
    objectKey: record.objectKey,
    /* The name the uploader gave it, not the sanitised key - that is what the list shows. */
    fileName: record.fileName,
    contentType: record.contentType || head.contentType,
    byteSize: head.size,
  };
}

/**
 * Turn tokens into files, or say why not. **Call this BEFORE writing the translator row.**
 *
 * The split between this and `attachTranslatorFiles` is the whole point. Everything that can go
 * wrong with an attachment goes wrong here - an unknown token, an expired one, an upload that never
 * finished, a file over the ceiling - and all of it can be found out without touching the database.
 * Resolving first means a bad attachment refuses the save outright, with nothing created; the other
 * order leaves a translator written and their CV missing, and the person has no way to tell which
 * half happened.
 *
 * All-or-nothing within the batch, for the same reason: the person can see the four files they
 * picked, so three attaching quietly is worse than a refusal they cannot miss.
 */
export async function resolveTranslatorFiles(
  tokens: readonly string[],
): Promise<{ error: string } | { files: ResolvedFile[] }> {
  if (tokens.length === 0) return { files: [] };
  if (tokens.length > MAX_TRANSLATOR_FILES) {
    return { error: `파일은 한 번에 ${String(MAX_TRANSLATOR_FILES)}개까지 올릴 수 있습니다.` };
  }

  const files: ResolvedFile[] = [];
  for (const token of tokens) {
    const one = await resolveToken(token);
    if ("error" in one) return one;
    files.push(one);
  }
  return { files };
}

/**
 * Write the rows. Only reached once the translator exists and every file already resolved.
 *
 * A failure here is a database failure, not a bad attachment - which is why this returns a count
 * rather than a message: there is no user error left to describe.
 */
export async function attachTranslatorFiles(
  translatorId: string,
  files: readonly ResolvedFile[],
): Promise<number> {
  if (files.length === 0) return 0;
  return (await pgExecute(TranslatorFileInsertOps(translatorId, files))).data ?? 0;
}

export async function listTranslatorFiles(
  translatorId: string,
): Promise<ResponseData<{ items: TranslatorFileRow[] } | string>> {
  return runDb("list translator files", async () => {
    const rows = (await pgQuery(TranslatorFileListOps(translatorId))).data;
    return ok({ items: rows ?? [] });
  });
}

/**
 * A presigned GET for one file.
 *
 * A redirect rather than bytes, the same as the public attachment download: the object goes from
 * S3 to the browser without passing through the Lambda, which is what keeps a 10MB CV off the
 * 6MB response payload ceiling.
 */
export async function downloadTranslatorFile(
  translatorId: string,
  fileId: string,
): Promise<ResponseData<{ location: string } | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) return { status: 500, body: "첨부파일 저장소가 설정되지 않았습니다." };
  return runDb("download translator file", async () => {
    const found = (await pgQuery(TranslatorFileKeyOps(translatorId, fileId))).data;
    if (!found?.key) return notFound("translator file");
    const location = await getSignedUrl(
      s3(),
      new GetObjectCommand({
        Bucket: bucket,
        Key: found.key,
        /*
         * So the browser saves it under the name the uploader chose rather than the sanitised key.
         * Quoted because a real filename contains spaces.
         */
        ResponseContentDisposition: `attachment; filename="${found.fileName.replace(/"/g, "")}"`,
      }),
      { expiresIn: DOWNLOAD_URL_TTL_SECONDS },
    );
    return ok({ location });
  });
}

/** Remove a file from a translator. The S3 object is left - see this file's header. */
export async function deleteTranslatorFile(
  _caller: NeotmsCaller,
  translatorId: string,
  fileId: string,
): Promise<ResponseData<{ id: string } | string>> {
  if (!/^\d{1,18}$/.test(fileId)) return badRequest("파일을 알아볼 수 없습니다.");
  return runDb("delete translator file", async () => {
    const gone = (await pgExecute(TranslatorFileDeleteOps(translatorId, fileId))).data;
    return gone ? ok({ id: gone }) : notFound("translator file");
  });
}
