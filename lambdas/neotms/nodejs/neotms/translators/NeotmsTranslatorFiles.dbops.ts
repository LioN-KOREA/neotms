// SPDX-License-Identifier: MIT
//
// `translator_file` - the CVs, NDAs and certificates attached to a translator.
//
// ## Every statement takes the translator id, and that is not redundant
//
// A file id is a small sequential integer. `WHERE id = :id` alone would therefore let anyone who
// can reach the endpoint walk other people's attachments by incrementing it, and the documents in
// this table are CVs and signed NDAs. So the translator is in the WHERE clause of the key lookup
// and the delete as well, and a request that names the wrong pair gets no rows rather than someone
// else's file. `test/neotms.translatorfiles.test.ts` asserts that clause is present in both.
//
// ## Deleting a row does not delete the object
//
// `TranslatorFileDeleteOps` removes the row and nothing else, which is what db/001's own comment on
// the table specifies: a reconciliation job sweeps orphaned objects. Deleting the object here would
// be worse than it looks - a delete is one click, the object is the only copy of a signed document,
// and S3 versioning is enabled only on the retained production bucket. The manager is asserted not
// to import `deleteS3Object` at all.

import { type SqlOps, type SqlRow, param, readId, readInt, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";

export type TranslatorFileRow = {
  id: string;
  seq: number;
  fileName: string;
  contentType: string | null;
  byteSize: number | null;
  uploadedAt: string | null;
};

/** A file that passed `resolveTranslatorFiles` and is ready to be bound to a translator row. */
export type ResolvedFile = {
  objectKey: string;
  fileName: string;
  contentType: string;
  byteSize: number;
};

const toFileRow = (r: SqlRow): TranslatorFileRow => ({
  id: readId(r, "id") ?? "",
  seq: readInt(r, "seq") ?? 0,
  fileName: readText(r, "file_name") ?? "",
  contentType: readText(r, "content_type"),
  byteSize: readInt(r, "byte_size"),
  uploadedAt: readText(r, "uploaded_at"),
});

/* `s3_key` is deliberately not in here: it never leaves the server except as a presigned URL. */
const FILE_COLUMNS = `id, seq, file_name, content_type, byte_size, uploaded_at`;

export const TranslatorFileListOps = (translatorId: string): SqlOps<TranslatorFileRow[]> => ({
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
export const TranslatorFileKeyOps = (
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

export const TranslatorFileDeleteOps = (
  translatorId: string,
  fileId: string,
): SqlOps<string | null> => ({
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
export const TranslatorFileInsertOps = (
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
