// SPDX-License-Identifier: MIT
//
// The two statements behind 카드결제 정산 첨부 (db/030).
//
// Both exist to answer the same question from different directions, and neither is a lookup the
// caller could skip. `ProjectExistsOps` is the one that makes an upload URL refusable at all: the
// key is minted from the project id, so without it any id at all would produce a signed PUT into
// `billing/<whatever>/`, and the object would sit in the bucket attached to nothing.
//
// `AttachedFileOps` is the read half of the same rule. A presigned GET is an unconditional read of
// whatever key it names, so the key has to be proved to belong to this project BEFORE it is signed -
// and belonging means the key appears in the saved `project_billing.files` array, not merely that it
// starts with the right prefix. `isProjectBillingKey` in the manager checks the prefix, which stops
// a traversal; this checks ownership, which stops reading another project's attachment by guessing
// its id. Both are needed: the prefix check without this one trusts the caller's own path.

import { type SqlOps, param } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";

/** Does this project exist and is it not deleted. */
export const ProjectExistsOps = (projectId: string): SqlOps<boolean> => ({
  sql: `SELECT 1 FROM project WHERE id = :id AND deleted = false`,
  parameters: [param("id", projectId, "id")],
  mapper: (rows) => rows.length > 0,
});

/** The stored name and content type of a file, if that key is attached to this project's row. */
export type AttachedBillingFile = { name: string; type: string | null };

/**
 * Name and type for a key, only if this project's billing row actually carries it.
 *
 * `jsonb_array_elements` over `files` rather than a containment operator, because the name and type
 * are wanted as well as the yes/no - a presigned GET without them downloads under the S3 key, which
 * for these is a random base64url segment rather than 견적서.pdf.
 */
export const AttachedFileOps = (
  projectId: string,
  key: string,
): SqlOps<AttachedBillingFile | null> => ({
  sql: `
    SELECT f->>'name' AS name, f->>'type' AS type
      FROM project_billing b, jsonb_array_elements(b.files) f
     WHERE b.project_id = :id AND f->>'key' = :key
     LIMIT 1`,
  parameters: [param("id", projectId, "id"), param("key", key)],
  mapper: (rows) =>
    rows[0]
      ? {
          name: String(rows[0]["name"] ?? "file"),
          type: (rows[0]["type"] as string | null) ?? null,
        }
      : null,
});
