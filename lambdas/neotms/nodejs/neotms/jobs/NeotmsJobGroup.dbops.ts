// SPDX-License-Identifier: MIT
//
// 작업 그룹 SQL (db/014_job_group.sql). 코드 발급은 DB 함수 neotms_next_job_group 이 한다.

import { type SqlOps, type SqlRow, param, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";

/**
 * 작업 하나의 그룹을 정한다. `group` 이 null 이면 새 코드, 있으면 같은 프로젝트의 다른 (살아 있는) 작업이
 * 쓰는 코드일 때만. 정해진 코드를 돌려준다 — 받아들이지 않았으면 null.
 */
export const JobGroupSetOps = (jobId: string, group: string | null, staffId: string | null): SqlOps<string | null> => ({
  sql: `
    UPDATE job j
       SET job_group = CASE
             WHEN CAST(:grp AS text) IS NULL THEN neotms_next_job_group(CAST(:staff AS bigint), j.project_id)
             WHEN EXISTS (SELECT 1 FROM job o
                           WHERE o.project_id = j.project_id AND o.id <> j.id
                             AND o.deleted = false AND o.job_group = CAST(:grp AS text)) THEN CAST(:grp AS text)
             ELSE j.job_group
           END
     WHERE j.id = :id
    RETURNING j.job_group AS job_group,
              (CAST(:grp AS text) IS NULL OR j.job_group = CAST(:grp AS text)) AS accepted
  `,
  parameters: [param("id", jobId, "id"), param("grp", group, "text"), param("staff", staffId, "id")],
  mapper: (rows: SqlRow[]) => {
    const row = rows[0];
    if (!row || row["accepted"] === false) return null;
    return readText(row, "job_group");
  },
});

/** 이 프로젝트의 살아 있는 작업 중 고른 것 — 번호와 그룹. 다른 프로젝트 작업은 빠진다. */
export const PickedGroupJobsOps = (projectId: string, jobIds: string[]): SqlOps<{ id: string; group: string | null }[]> => ({
  sql: `
    SELECT id, job_group FROM job
     WHERE project_id = :project_id AND id = ANY(:job_ids) AND deleted = false
  `,
  parameters: [param("project_id", projectId, "id"), param("job_ids", jobIds, "idArray")],
  mapper: (rows: SqlRow[]) => rows.map((r) => ({ id: String(r["id"]), group: readText(r, "job_group") })),
});

export const SetGroupOps = (jobIds: string[], group: string): SqlOps<number> => ({
  sql: `UPDATE job SET job_group = :grp, updated_at = now() WHERE id = ANY(:job_ids)`,
  parameters: [param("job_ids", jobIds, "idArray"), param("grp", group, "text")],
  mapper: (rows) => rows.length,
});

export const NewGroupOps = (staffId: string | null, projectId: string): SqlOps<string> => ({
  sql: `SELECT neotms_next_job_group(CAST(:staff AS bigint), CAST(:project_id AS bigint)) AS job_group`,
  parameters: [param("staff", staffId, "id"), param("project_id", projectId, "id")],
  mapper: (rows: SqlRow[]) => readText(rows[0] ?? {}, "job_group") ?? "",
});

/** 다음에 만들어질 코드 미리보기 — 번호를 쓰지 않는다 (작업 등록 창의 '예정' 표시). */
export const PeekGroupOps = (staffId: string | null, projectId: string): SqlOps<string> => ({
  sql: `
    SELECT coalesce(neotms_staff_group_letter(CAST(:staff AS bigint)),
                    neotms_staff_group_letter((SELECT prj_mgr_id FROM project WHERE id = CAST(:project_id AS bigint))),
                    'X')
           || (SELECT CASE WHEN is_called THEN last_value + 1 ELSE last_value END FROM job_group_seq)::text AS job_group
  `,
  parameters: [param("staff", staffId, "id"), param("project_id", projectId, "id")],
  mapper: (rows: SqlRow[]) => readText(rows[0] ?? {}, "job_group") ?? "",
});
