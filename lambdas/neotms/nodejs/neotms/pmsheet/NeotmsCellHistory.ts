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
import { pgExecute, pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { isReviewWork } from "../NeotmsWorkCodes.js";
import { CellHistoryEntry, CellHistoryInsertOps, CellHistoryListOps } from "./NeotmsCellHistory.dbops.js";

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
