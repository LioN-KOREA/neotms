/**
 * 셀 수정 기록 (팀장님 2026-12-02, db/022_pm_cell_history) — 구글 시트의 '수정 기록 보기' 처럼.
 *
 * 값이 바뀐 것만 남긴다(서식은 남기지 않음). 한 줄 = 작업(행) 하나의 칸 하나가 한 번 바뀐 것.
 *   * source 'sheet' — 시트에만 있는 칸 (진행 상태·업무·비고·백업·경로·가제 열·덧붙임·PO 칸에 덮어쓴 글자)
 *   * source 'job'   — 작업이 바뀐 것 (납품일·D·시간) — 시트에서 고쳤든 작업 창에서 고쳤든
 *   * source 'po'    — PO 가 바뀐 것 (번역가/감수자·분량·도착일·시간) — 시트에서 고쳤든 PO 창에서 고쳤든
 *
 * 열 키는 시트의 열 키(`sheetColumns.ts`)와 같다. PO 는 감수(WORK_CODE_REVIEW) 작업코드면 rv*, 아니면 tr* 열로 남긴다
 * (시트가 번역·감수 PO 를 고르는 규칙과 같다).
 *
 * 기록은 덤이다 — 기록을 남기다 실패해도 본래 저장은 그대로 성공해야 한다. 그래서 작업·PO 쪽은
 * 저장이 끝난 뒤 따로 남기고, 오류는 삼킨다(`recordSafely`). 시트 칸은 같은 트랜잭션 안에서
 * 쓰기 바로 전에 '이전 값' 을 읽어 한 문장으로 남긴다.
 *
 * 화면은 기록을 시트와 함께 읽지 않는다 — 칸을 우클릭해 [수정 기록 보기] 를 누를 때만 그 칸 것을 읽는다.
 */
import type { PoolClient } from "pg";
import { param, readText, pgExecute, pgQuery, type SqlOps, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { isReviewWork } from "../NeotmsWorkCodes.js";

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

/** 기록 실패가 본래 저장을 깨지 않게. */
async function recordSafely(work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (err) {
    console.warn("pm_cell_history: could not record", err);
  }
}

const hhmm = (time: string | null | undefined): string | null => (time ? time.slice(0, 5) : null);

/** 작업 저장 뒤 — 납품일·D·시간. */
export async function recordJobHistory(
  before: { jobEday?: string | null; jobEdayTime?: string | null } | null,
  after: { id: string; jobEday?: string | null; jobEdayTime?: string | null } | null,
  actor: string,
  client?: PoolClient,
): Promise<void> {
  if (!before || !after) return;
  await recordSafely(async () => {
    const pairs: [string, string | null, string | null][] = [
      ["jobEday", before.jobEday ?? null, after.jobEday ?? null],
      ["jobTime", hhmm(before.jobEdayTime), hhmm(after.jobEdayTime)],
    ];
    for (const [colKey, oldValue, newValue] of pairs) {
      await pgExecute(CellHistoryInsertOps({ jobId: after.id, colKey, oldValue, newValue, source: "job", actor }), client);
    }
  });
}

type PoSnapshot = {
  jobId: string;
  poWorkCode: string | null;
  poTranName: string | null;
  poVolume: string | null;
  poEday: string | null;
  poEdayTime: string | null;
};

/** PO 저장 뒤 — 번역가/감수자·분량·도착일·시간 (감수면 rv 열, 아니면 tr 열). */
export async function recordPoHistory(before: PoSnapshot | null, after: PoSnapshot | null, actor: string): Promise<void> {
  if (!before || !after || !after.jobId) return;
  await recordSafely(async () => {
    const rv = isReviewWork(after.poWorkCode);
    const pairs: [string, string | null, string | null][] = [
      [rv ? "reviewer" : "translator", before.poTranName, after.poTranName],
      [rv ? "rvVolume" : "trVolume", before.poVolume, after.poVolume],
      [rv ? "rvEday" : "trEday", before.poEday, after.poEday],
      [rv ? "rvTime" : "trTime", hhmm(before.poEdayTime), hhmm(after.poEdayTime)],
    ];
    for (const [colKey, oldValue, newValue] of pairs) {
      await pgExecute(CellHistoryInsertOps({ jobId: after.jobId, colKey, oldValue, newValue, source: "po", actor }));
    }
  });
}

export async function listCellHistory(jobId: string, colKeys: readonly string[]): Promise<CellHistoryEntry[]> {
  return (await pgQuery(CellHistoryListOps(jobId, colKeys))).data;
}
