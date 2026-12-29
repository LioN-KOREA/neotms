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

import { dynamoDBGet } from "../../../../common/layers/nodejs/utils/DynamoDBUtils.js";
import { NeotmsEnv } from "../../env/NeotmsEnv.js";
import { pgExecute, pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import {
  generateS3PresignedGetURL,
  headS3Object,
} from "../../../../common/layers/nodejs/utils/S3Utils.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import { AttachmentGetOps } from "../attachments/NeotmsAttachment.dbops.js";
import {
  MAX_TRANSLATOR_FILES,
  MAX_TRANSLATOR_FILE_BYTES,
} from "../attachments/NeotmsAttachmentManager.js";
import { badRequest, notFound, ok, runDb, s3Failure } from "../NeotmsResult.js";
import {
  TranslatorFileDeleteOps,
  TranslatorFileInsertOps,
  TranslatorFileKeyOps,
  TranslatorFileListOps,
  type ResolvedFile,
  type TranslatorFileRow,
} from "./NeotmsTranslatorFiles.dbops.js";

export type { ResolvedFile, TranslatorFileRow };

/** How long a download link lives. Short: it is followed immediately by the click that made it. */
const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;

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
  if (!head.success) {
    /* 404 는 올리다 만 파일, 그 밖은 저장소 쪽 문제 — 다시 올리라는 안내가 통하지 않는 경우다. */
    if (head.status === 404) {
      return { error: `${record.fileName} 의 업로드가 끝나지 않았습니다. 다시 올려 주세요.` };
    }
    console.error(`[neotms] translator file head failed : S3 ${String(head.status)} ${head.message}`);
    return { error: `${record.fileName} 을(를) 저장소에서 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.` };
  }
  if (head.data.size === 0) {
    return { error: `${record.fileName} 은(는) 빈 파일입니다. 다시 올려 주세요.` };
  }
  if (head.data.size > MAX_TRANSLATOR_FILE_BYTES) {
    return {
      error:
        `${record.fileName} 은(는) ${String(Math.round(head.data.size / 1024 / 1024))}MB 로, 파일 한 개의 ` +
        `상한인 ${String(Math.round(MAX_TRANSLATOR_FILE_BYTES / 1024 / 1024))}MB 를 넘습니다.`,
    };
  }

  return {
    objectKey: record.objectKey,
    /* The name the uploader gave it, not the sanitised key - that is what the list shows. */
    fileName: record.fileName,
    contentType: record.contentType || head.data.contentType,
    byteSize: head.data.size,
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
    /*
     * So the browser saves it under the name the uploader chose rather than the sanitised key.
     *
     * The helper emits RFC 5987 (`filename*=UTF-8''...`) where this used to emit a quoted
     * `filename="..."`. That is an upgrade and not just a move: the quoted form has no way to carry
     * a Hangul filename, so 이력서.pdf arrived mangled or stripped depending on the browser.
     */
    const signed = await generateS3PresignedGetURL(found.key, bucket, {
      fileName: found.fileName,
      disposition: "attachment",
      expiresInSec: DOWNLOAD_URL_TTL_SECONDS,
    });
    if (!signed.success) return s3Failure("download translator file", signed);
    return ok({ location: signed.data });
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
