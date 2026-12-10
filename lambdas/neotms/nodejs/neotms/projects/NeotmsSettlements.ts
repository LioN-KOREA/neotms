// SPDX-License-Identifier: MIT
//
// 결제 > 정산 확인 (팀장님 2026-12-07) — 경영지원부·시스템관리자. DB 변경 없음 (project_billing, db/026·027).
//
//   * GET  /api/v0/settlements        — 세금계산서·나라빌로 발행한 청구 줄이 있는 프로젝트, 프로젝트마다 한 줄.
//                                       발행액(그 두 방식 합)·발행일·정산액·정산 잔액·정산상태.
//   * POST /api/v0/settlements/bulk   — 정산 내역 일괄 등록. 엑셀·구글 시트에서 붙여넣은 PRCODE·정산 유형·정산일·정산액 줄을
//                                       프로젝트 정산 줄로 더한다. dryRun 이면 검사만. 정산 잔액을 넘는 줄(같은 프로젝트는 위에서부터 누적)과
//                                       없는 PRCODE 줄은 빼고 나머지만 저장한다 (팀장님 결정: 경고 후 그 줄만 빼고 등록).

import * as v from "valibot";
import { param, pgExecute, pgQuery, pgTransaction, readMoney, readText, type SqlOps } from "../../utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../reqres/RequestResponse.js";
import { ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { DateSchema, MoneySchema } from "../neotms.schemas.js";
import { mayHandleSettlements } from "./NeotmsBillingRequest.js";
import { SETTLE_METHODS } from "./NeotmsProjectBilling.js";

/** 목록에 모으는 청구 방식 (팀장님: 세금계산서·나라빌만). */
export const ISSUED_METHODS = ["세금계산서", "나라빌"] as const;
export const SETTLE_FILTERS = ["미정산", "일부 정산", "전체 정산"] as const;

const FORBIDDEN = { status: 403, body: "정산 확인 권한이 없습니다. 시스템관리자에게 역할 관리에서 권한을 받아 주세요." } as const;

export type SettlementRow = {
  projectId: string;
  prjCode: string;
  prjName: string | null;
  customerName: string | null;
  salesName: string | null;
  pmName: string | null;
  prjState: string | null;
  /** 이 프로젝트의 세금계산서·나라빌 방식 (예: '세금계산서, 나라빌'). */
  methods: string;
  firstIssued: string | null;
  lastIssued: string | null;
  issuedCount: number;
  /** 세금계산서·나라빌 발행액 합 (공급가). 금액 없는 옛 줄은 청구할 금액 전체. */
  issuedAmount: string;
  /** 청구·정산할 금액 (매출 − 선결제 소진). */
  due: string;
  settledAmount: string;
  settleLeft: string;
  settleState: string | null;
  lastSettled: string | null;
  settleMethods: string;
};

export type SettlementFilter = { from: string | null; to: string | null; method: string | null; settle: string | null; q: string };

export function readSettlementFilter(query: Record<string, string | undefined>): SettlementFilter {
  const day = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const method = query["method"] && (ISSUED_METHODS as readonly string[]).includes(query["method"]) ? query["method"] : null;
  const settle = query["settle"] && (SETTLE_FILTERS as readonly string[]).includes(query["settle"]) ? query["settle"] : null;
  return { from: day(query["from"]), to: day(query["to"]), method, settle, q: (query["q"] ?? "").trim().slice(0, 100) };
}

const ROW_SQL = `
  WITH issued AS (
    SELECT b.project_id,
           string_agg(DISTINCT b.method, ', ') AS methods,
           MIN(b.day) AS first_day, MAX(b.day) AS last_day, COUNT(*) AS n,
           bool_or(b.amount IS NULL) AS has_whole, COALESCE(SUM(b.amount), 0) AS part
      FROM project_billing b
     WHERE b.kind = 'bill' AND b.method IN ('세금계산서', '나라빌')
       AND (:method::text IS NULL OR b.method = :method::text)
     GROUP BY b.project_id
    HAVING (:from::date IS NULL OR MAX(b.day) >= :from::date)
       AND (:to::date IS NULL OR MIN(b.day) <= :to::date)
  ), base AS (
    SELECT p.id, p.prj_code, p.prj_name, p.cus_code_name, p.prj_mgr_name, p.prj_pm_name, p.prj_state,
           i.methods, i.first_day, i.last_day, i.n, i.has_whole, i.part,
           GREATEST(neotms_project_sales_total(p.id) - neotms_project_prepay_covered(p.id), 0) AS due,
           neotms_project_billing_balance(p.id, 'settle') AS settle_left,
           neotms_project_settle_state(p.id) AS settle_state,
           neotms_project_settle_day(p.id) AS settle_day,
           (SELECT string_agg(DISTINCT s.method, ', ') FROM project_billing s WHERE s.project_id = p.id AND s.kind = 'settle') AS settle_methods
      FROM issued i JOIN project p ON p.id = i.project_id AND p.deleted = false
     WHERE (:q = '' OR p.prj_code ILIKE '%' || :q || '%' OR p.prj_name ILIKE '%' || :q || '%'
            OR p.cus_code_name ILIKE '%' || :q || '%' OR p.prj_mgr_name ILIKE '%' || :q || '%')
  )
  SELECT * FROM base
   WHERE (:settle::text IS NULL OR COALESCE(settle_state, '미정산') = :settle::text)
   ORDER BY last_day DESC NULLS LAST, id DESC
   LIMIT 2000`;

const num = (v: unknown): number => Number(v ?? 0);

export const SettlementListOps = (f: SettlementFilter): SqlOps<SettlementRow[]> => ({
  sql: ROW_SQL,
  parameters: [param("from", f.from, "date"), param("to", f.to, "date"), param("method", f.method), param("settle", f.settle), param("q", f.q)],
  mapper: (rows) =>
    rows.map((r) => {
      const due = num(r["due"]);
      const left = num(r["settle_left"]);
      const dayOf = (k: string) => (r[k] === null || r[k] === undefined ? null : String(r[k] instanceof Date ? (r[k] as Date).toISOString() : r[k]).slice(0, 10));
      return {
        projectId: String(r["id"]),
        prjCode: readText(r, "prj_code") ?? "",
        prjName: readText(r, "prj_name"),
        customerName: readText(r, "cus_code_name"),
        salesName: readText(r, "prj_mgr_name"),
        pmName: readText(r, "prj_pm_name"),
        prjState: readText(r, "prj_state"),
        methods: readText(r, "methods") ?? "",
        firstIssued: dayOf("first_day"),
        lastIssued: dayOf("last_day"),
        issuedCount: num(r["n"]),
        issuedAmount: String(r["has_whole"] === true ? due : num(r["part"])),
        due: String(due),
        settledAmount: String(Math.max(0, Math.round((due - left) * 1000) / 1000)),
        settleLeft: readMoney(r, "settle_left") ?? "0",
        settleState: readText(r, "settle_state"),
        lastSettled: dayOf("settle_day"),
        settleMethods: readText(r, "settle_methods") ?? "",
      };
    }),
});

export async function listSettlements(caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: SettlementRow[] } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  const filter = readSettlementFilter(request.queryParams ?? {});
  return runDb("list settlements", async () => ok({ items: (await pgQuery(SettlementListOps(filter))).data }));
}

/* ------------------------------ 일괄 등록 ------------------------------ */

export const SettlementBulkSchema = v.object({
  dryRun: v.optional(v.boolean(), false),
  rows: v.pipe(
    v.array(
      v.object({
        prjCode: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100)),
        method: v.picklist(SETTLE_METHODS),
        day: DateSchema,
        amount: MoneySchema,
      }),
    ),
    v.minLength(1, "붙여넣은 줄이 없습니다."),
    v.maxLength(1000, "한 번에 1,000줄까지 등록할 수 있습니다."),
  ),
});
export type SettlementBulk = v.InferOutput<typeof SettlementBulkSchema>;

export type BulkRowResult = {
  index: number;
  status: "ok" | "notFound" | "over" | "noAmount";
  projectId: string | null;
  prjName: string | null;
  /** 이 줄 전의 남은 정산 잔액 (같은 프로젝트 앞줄을 뺀 것). */
  leftBefore: string | null;
};
export type BulkResult = { saved: boolean; rows: BulkRowResult[]; savedCount: number; projects: number };

type Target = { id: string; prjCode: string; prjName: string | null; left: number };

const TargetsOps = (codes: string[], lock: boolean): SqlOps<Target[]> => ({
  sql: `SELECT p.id, p.prj_code, p.prj_name, neotms_project_billing_balance(p.id, 'settle') AS settle_left
          FROM project p
         WHERE p.deleted = false AND upper(p.prj_code) = ANY(:codes::text[])${lock ? " FOR UPDATE" : ""}`,
  parameters: [param("codes", codes, "textArray")],
  mapper: (rows) =>
    rows.map((r) => ({ id: String(r["id"]), prjCode: String(r["prj_code"]), prjName: readText(r, "prj_name"), left: num(r["settle_left"]) })),
});

/**
 * 줄마다 판정 — 순수 함수 (시험용). 같은 프로젝트 줄은 위에서부터 잔액을 깎아 나간다. 금액 0 이하는 noAmount.
 * 0.001 원 아래 차이는 같은 것으로 본다 (소수 셋째 자리 금액).
 */
export function judgeBulk(rows: readonly { prjCode: string; amount: string }[], targets: readonly Target[]): BulkRowResult[] {
  const byCode = new Map(targets.map((t) => [t.prjCode.toUpperCase(), t]));
  const left = new Map(targets.map((t) => [t.id, t.left]));
  return rows.map((r, index) => {
    const t = byCode.get(r.prjCode.trim().toUpperCase());
    if (!t) return { index, status: "notFound", projectId: null, prjName: null, leftBefore: null };
    const before = left.get(t.id) ?? 0;
    const amount = Number(r.amount);
    const base = { index, projectId: t.id, prjName: t.prjName, leftBefore: String(Math.round(before * 1000) / 1000) };
    if (!(amount > 0)) return { ...base, status: "noAmount" };
    if (amount > before + 0.0005) return { ...base, status: "over" };
    left.set(t.id, before - amount);
    return { ...base, status: "ok" };
  });
}

const NextSortOps = (projectId: string): SqlOps<number> => ({
  sql: `SELECT COALESCE(MAX(sort) + 1, 0) AS n FROM project_billing WHERE project_id = :pid AND kind = 'settle'`,
  parameters: [param("pid", projectId, "id")],
  mapper: (rows) => num(rows[0]?.["n"]),
});

const InsertSettleOps = (projectId: string, row: SettlementBulk["rows"][number], sort: number, ctx: WriteContext): SqlOps<null> => ({
  sql: `INSERT INTO project_billing (project_id, kind, method, day, amount, sort, created_by)
        VALUES (:pid, 'settle', :method, :day, :amount, :sort, :actor)`,
  parameters: [
    param("pid", projectId, "id"),
    param("method", row.method),
    param("day", row.day, "date"),
    param("amount", row.amount, "money"),
    param("sort", sort, "int"),
    param("actor", ctx.actor),
  ],
  mapper: () => null,
});

const SyncOps = (projectId: string, ctx: WriteContext): SqlOps<null> => ({
  sql: `SELECT neotms_billing_sync_project(:pid, :actor)`,
  parameters: [param("pid", projectId, "id"), param("actor", ctx.actor)],
  mapper: () => null,
});

export async function bulkSettlements(caller: NeotmsCaller, input: SettlementBulk, ctx: WriteContext): Promise<ResponseData<BulkResult | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  const codes = [...new Set(input.rows.map((r) => r.prjCode.trim().toUpperCase()))];
  return runDb("bulk settlements", async () => {
    if (input.dryRun) {
      const judged = judgeBulk(input.rows, (await pgQuery(TargetsOps(codes, false))).data);
      return ok({ saved: false, rows: judged, savedCount: 0, projects: 0 });
    }
    // 저장은 한 트랜잭션 — 잔액은 잠근 뒤 다시 계산한다 (검사 뒤에 다른 사람이 정산을 더했을 수 있다).
    const result = await pgTransaction(async (client) => {
      const judged = judgeBulk(input.rows, (await pgQuery(TargetsOps(codes, true), client)).data);
      const touched = new Map<string, number>();
      for (const j of judged) {
        if (j.status !== "ok" || !j.projectId) continue;
        const row = input.rows[j.index]!;
        const sort = touched.get(j.projectId) ?? (await pgQuery(NextSortOps(j.projectId), client)).data;
        await pgExecute(InsertSettleOps(j.projectId, row, sort, ctx), client);
        touched.set(j.projectId, sort + 1);
      }
      for (const pid of touched.keys()) await pgQuery(SyncOps(pid, ctx), client);
      return { judged, projects: touched.size };
    });
    const savedCount = result.judged.filter((j) => j.status === "ok").length;
    return ok({ saved: savedCount > 0, rows: result.judged, savedCount, projects: result.projects });
  });
}
