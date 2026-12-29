// SPDX-License-Identifier: MIT
//
// PM 시트 셀 변경 이력 SQL (db/011_pm_sheet.sql).

import { type SqlOps, type SqlRow, param, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";

export type CellHistorySource = "sheet" | "job" | "po";

export type CellHistoryEntry = {
  changedAt: string;
  changedBy: string | null;
  changedByName: string | null;
  oldValue: string | null;
  newValue: string | null;
  source: CellHistorySource;
};

/** 바뀐 것만 넣는다 — 이전 값과 새 값이 같으면(빈칸끼리 포함) 아무것도 안 한다. */
export const CellHistoryInsertOps = (entry: {
  jobId: string;
  colKey: string;
  oldValue: string | null;
  newValue: string | null;
  source: CellHistorySource;
  actor: string;
}): SqlOps<number> => ({
  sql: `
    INSERT INTO pm_cell_history (job_id, col_key, old_value, new_value, source, changed_by)
    SELECT :job_id, :col_key, NULLIF(:old_value, ''), NULLIF(:new_value, ''), :source, :actor
     WHERE NULLIF(:old_value, '') IS DISTINCT FROM NULLIF(:new_value, '')
  `,
  parameters: [
    param("job_id", entry.jobId, "id"),
    param("col_key", entry.colKey, "text"),
    param("old_value", entry.oldValue, "text"),
    param("new_value", entry.newValue, "text"),
    param("source", entry.source, "text"),
    param("actor", entry.actor, "text"),
  ],
  mapper: (rows) => rows.length,
});

/**
 * 시트 칸(pm_sheet_cell.value) — 쓰기 바로 전에 같은 트랜잭션에서. 이전 값은 그 시트 주인의 칸 값.
 */
export const CellValueHistoryOps = (staffId: string, jobId: string, colKey: string, value: string | null, actor: string): SqlOps<number> => ({
  sql: `
    INSERT INTO pm_cell_history (job_id, col_key, old_value, new_value, source, changed_by, sheet_owner_id)
    SELECT :job_id, :col_key, o.v, NULLIF(:value, ''), 'sheet', :actor, :staff_id
      FROM (SELECT (SELECT NULLIF(c.value, '') FROM pm_sheet_cell c
                     WHERE c.staff_id = :staff_id AND c.job_id = :job_id AND c.col_key = :col_key) AS v) o
     WHERE o.v IS DISTINCT FROM NULLIF(:value, '')
  `,
  parameters: [
    param("staff_id", staffId, "id"),
    param("job_id", jobId, "id"),
    param("col_key", colKey, "text"),
    param("value", value, "text"),
    param("actor", actor, "text"),
  ],
  mapper: (rows) => rows.length,
});

/**
 * 시트 행 값 — 진행 상태(pm_state)와 행 칸(fields: 업무·비고·백업·경로 …). 쓰기 바로 전에.
 */
export const RowValuesHistoryOps = (
  staffId: string,
  jobId: string,
  patch: { pmState?: string | null; fields?: Record<string, string> },
  actor: string,
): SqlOps<number> => {
  const entries: { key: string; value: string | null; state: boolean }[] = [];
  if (patch.pmState !== undefined) entries.push({ key: "pmState", value: patch.pmState, state: true });
  for (const [key, value] of Object.entries(patch.fields ?? {})) entries.push({ key, value: value ?? null, state: false });
  return {
    sql: `
      INSERT INTO pm_cell_history (job_id, col_key, old_value, new_value, source, changed_by, sheet_owner_id)
      SELECT :job_id, e.key, e.old_v, e.new_v, 'sheet', :actor, :staff_id
        FROM (
          SELECT x.key,
                 NULLIF(CASE WHEN x.state THEN r.pm_state ELSE r.fields ->> x.key END, '') AS old_v,
                 NULLIF(x.value, '') AS new_v
            FROM jsonb_to_recordset(:entries) AS x(key text, value text, state boolean)
            LEFT JOIN pm_sheet_row r ON r.staff_id = :staff_id AND r.job_id = :job_id
        ) e
       WHERE e.old_v IS DISTINCT FROM e.new_v
    `,
    parameters: [
      param("staff_id", staffId, "id"),
      param("job_id", jobId, "id"),
      param("entries", entries, "json"),
      param("actor", actor, "text"),
    ],
    mapper: (rows) => rows.length,
  };
};

/** 한 칸의 기록 — 최근 것부터 (사람 이름은 직원 정보에서). */
export const CellHistoryListOps = (jobId: string, colKeys: readonly string[]): SqlOps<CellHistoryEntry[]> => ({
  sql: `
    SELECT to_char(h.changed_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') AS changed_at,
           h.changed_by, s.mgr_name AS changed_by_name, h.old_value, h.new_value, h.source
      FROM pm_cell_history h
      LEFT JOIN staff s ON s.mgr_id = h.changed_by AND s.deleted = false
     WHERE h.job_id = :job_id AND h.col_key = ANY(:col_keys)
     ORDER BY h.changed_at DESC, h.id DESC
     LIMIT 200
  `,
  parameters: [param("job_id", jobId, "id"), param("col_keys", [...colKeys], "textArray")],
  mapper: (rows: SqlRow[]) =>
    rows.map((row) => ({
      changedAt: readText(row, "changed_at") ?? "",
      changedBy: readText(row, "changed_by"),
      changedByName: readText(row, "changed_by_name"),
      oldValue: readText(row, "old_value"),
      newValue: readText(row, "new_value"),
      source: (readText(row, "source") ?? "sheet") as CellHistorySource,
    })),
});
