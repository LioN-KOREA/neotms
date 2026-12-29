// SPDX-License-Identifier: MIT
//
// 작업 인계 SQL.

import type { HandoverJob } from "./NeotmsHandover.dbops.js";
import { type SqlOps, type SqlRow, param, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { JOB_STATE_IN_PROGRESS, JOB_STATE_WAITING } from "../NeotmsJobStates.js";



/** 고른 작업 하나 — 메일에 들어갈 칸과 받는 PM. */
export type PickedHandoverJob = HandoverJob & {
  jobId: string;
  pmId: string | null;
  pmEmail: string | null;
};

/**
 * 이 프로젝트의 작업 중 고른 것만. 다른 프로젝트의 작업 번호는 걸러진다 — 개수가 모자라면 거절.
 * 범위 절이 없는 이유는 `HandoverJobsOps` 머리말과 같다(프로젝트를 먼저 범위로 읽었다).
 */
export const PickedHandoverJobsOps = (projectId: string, jobIds: string[]): SqlOps<PickedHandoverJob[]> => ({
  sql: `
    SELECT
      j.id            AS job_id,
      j.job_name      AS job_name,
      j.job_type      AS job_type,
      j.job_pm_id     AS pm_id,
      COALESCE(NULLIF(s.mgr_name, ''), j.job_pm_name) AS job_pm_name,
      s.mgr_email     AS pm_email,
      j.job_eday      AS job_eday,
      j.job_eday_time AS job_eday_time,
      COALESCE(NULLIF(btrim(sc_s.code_name), ''), jdl.job_slang) AS job_slang,
      COALESCE(NULLIF(btrim(sc_e.code_name), ''), jdl.job_elang) AS job_elang
      FROM job j
      LEFT JOIN job_detail_linguistic jdl ON jdl.job_id = j.id
      LEFT JOIN sys_code sc_s ON sc_s.code = jdl.job_slang
      LEFT JOIN sys_code sc_e ON sc_e.code = jdl.job_elang
      LEFT JOIN staff s ON s.id = j.job_pm_id
     WHERE j.project_id = :project_id
       AND j.id = ANY(:job_ids)
       AND j.deleted = false
     ORDER BY j.id
  `,
  parameters: [param("project_id", projectId, "id"), param("job_ids", jobIds, "idArray")],
  mapper: (rows: SqlRow[]) =>
    rows.map((row) => ({
      jobId: String(row["job_id"]),
      jobName: readText(row, "job_name"),
      jobType: readText(row, "job_type"),
      jobSlang: readText(row, "job_slang"),
      jobElang: readText(row, "job_elang"),
      jobPmName: readText(row, "job_pm_name"),
      jobEday: readText(row, "job_eday"),
      jobEdayTime: readText(row, "job_eday_time"),
      pmId: row["pm_id"] === null || row["pm_id"] === undefined ? null : String(row["pm_id"]),
      pmEmail: readText(row, "pm_email"),
    })),
});

/** 인계한 작업 중 '대기' 인 것을 '진행' 으로 (팀장님 2026-11-25). 다른 상태는 그대로. */
export const StartWaitingJobsOps = (jobIds: string[]): SqlOps<number> => ({
  sql: `
    UPDATE job SET job_state = :next, updated_at = now()
     WHERE id = ANY(:job_ids) AND job_state = :waiting AND deleted = false
  `,
  parameters: [
    param("job_ids", jobIds, "idArray"),
    param("next", JOB_STATE_IN_PROGRESS, "text"),
    param("waiting", JOB_STATE_WAITING, "text"),
  ],
  mapper: (rows) => rows.length,
});
