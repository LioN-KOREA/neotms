// SPDX-License-Identifier: MIT
//
// 결제 > 정산 확인 (팀장님 2026-12-07, 개편 2026-12-15 db/044) — 정산 확인 권한(경영지원부·시스템관리자).
//
//   * GET    /api/v0/settlements                 — 업체별 정산 내역: 업체마다 한 줄 (계산은 customerSettlementModel.ts).
//                                                   ?basis=start|end|issue&from&to (기본: 발행일, 범위 없음 — 화면이 금년을 보낸다)
//   * GET    /api/v0/settlements/entries         — 정산 등록 내역: 프로젝트 정산 줄 + 업체 정산·이월금 (customer_ledger). ?from&to&type&q
//   * DELETE /api/v0/settlements/entries/{key}   — 등록 내역 지우기 ('b<id>' 프로젝트 정산 줄 / 'l<id>' 업체 장부). 경영지원부 역할만.
//   * POST   /api/v0/settlements/carry           — 이월금 설정 (업체·부가세 포함 금액).
//   * POST   /api/v0/settlements/bulk            — 정산 등록. 붙여넣은 PRCODE(선택)·거래처명·정산 유형·정산일·정산액(부가세 포함) 줄.
//                                                   PRCODE 가 있으면 그 프로젝트 정산 줄(공급가 = 포함가를 프로젝트 비율로, 포함가도 저장),
//                                                   없으면 거래처명으로 업체를 찾아 업체 정산(프로젝트 정산상태는 안 바뀜 — 팀장님 결정).
//                                                   dryRun 이면 검사만. 문제 줄(없는 PRCODE·업체, 정산 잔액 초과 등)은 빼고 나머지만 저장.

import * as v from "valibot";
import { param, pgExecute, pgQuery, pgTransaction, readText, type SqlOps, type SqlRow } from "../../utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { DateSchema, MoneySchema } from "../neotms.schemas.js";
import { PROJECT_STATE_CANCELLED } from "../NeotmsProjectStates.js";
import { isFinanceRole } from "../profile/NeotmsBadges.js";
import { isAdmin, mayHandleSettlements } from "./NeotmsBillingRequest.js";
import { SETTLE_METHODS } from "./NeotmsProjectBilling.js";
import {
  BASES,
  customerKey,
  summarizeCustomers,
  supplyOf,
  vatIncl,
  type Basis,
  type CustomerIn,
  type CustomerRow,
  type LedgerIn,
  type LineIn,
  type ProjectIn,
  type Range,
} from "./customerSettlementModel.js";

const FORBIDDEN = { status: 403, body: "정산 확인 권한이 없습니다. 시스템관리자에게 역할 관리에서 권한을 받아 주세요." } as const;
const DELETE_FORBIDDEN = { status: 403, body: "정산 등록 내역은 경영지원부와 시스템관리자만 지울 수 있습니다." } as const;

/** 등록 내역을 지울 수 있는 사람 — 경영지원부 역할 (팀장님 2026-12-15). */
/** 정산 등록 내역 삭제 — 경영지원부 역할과 시스템관리자 (팀장님 2026-12-15). */
export const mayDeleteSettlements = (who: Pick<NeotmsCaller, "roleName" | "roleCode" | "attributes" | "isSuperuser">): boolean =>
  isFinanceRole(who.roleName) || isAdmin(who);

const num = (x: unknown): number => (x === null || x === undefined ? 0 : Number(x));
const numOrNull = (x: unknown): number | null => (x === null || x === undefined ? null : Number(x));
/** date 칸 → 'YYYY-MM-DD'. 서버는 글자로 받지만(PostgresUtils 형 변환), Date 로 오면 그 시각대의 날짜 그대로(하루 밀림 없게). */
const dayOf = (x: unknown): string | null => {
  if (x === null || x === undefined) return null;
  if (x instanceof Date) return `${String(x.getFullYear())}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  return String(x).slice(0, 10);
};

/* ------------------------------ 읽기: 원자료 ------------------------------ */

export const CustomersOps: SqlOps<CustomerIn[]> = {
  sql: `SELECT id, cus_name FROM customer`,
  parameters: [],
  mapper: (rows) => rows.map((r) => ({ id: String(r["id"]), name: readText(r, "cus_name") ?? "" })),
};

export const ProjectsOps: SqlOps<ProjectIn[]> = {
  sql: `
    WITH s AS (
      SELECT j.project_id,
             SUM(COALESCE(j.job_price_ksum, 0)) AS supply,
             SUM(neotms_job_vat_effective(j.job_price_vat, j.job_price_ksum, j.coin_code)) AS vat
        FROM job j
       WHERE j.deleted = false AND j.job_state IS DISTINCT FROM :job_cancelled
       GROUP BY j.project_id
    ), pp AS (
      SELECT pa.project_id,
             SUM(pa.allocated) FILTER (WHERE pr.pay_method = '카드결제') AS card,
             SUM(pa.allocated) FILTER (WHERE pr.pay_method IS DISTINCT FROM '카드결제') AS transfer
        FROM prepay_allocation pa
        JOIN prepayment pr ON pr.id = pa.prepay_id AND pr.deleted = false
       GROUP BY pa.project_id
    )
    SELECT p.id, p.customer_id, p.prj_mgr_name, p.prj_sday, p.prj_eday,
           COALESCE(s.supply, 0) AS supply, COALESCE(s.vat, 0) AS vat,
           COALESCE(pp.card, 0) AS prepay_card, COALESCE(pp.transfer, 0) AS prepay_transfer
      FROM project p
      LEFT JOIN s ON s.project_id = p.id
      LEFT JOIN pp ON pp.project_id = p.id
     WHERE p.deleted = false AND p.customer_id IS NOT NULL`,
  parameters: [param("job_cancelled", PROJECT_STATE_CANCELLED)],
  mapper: (rows) =>
    rows.map((r) => ({
      id: String(r["id"]),
      customerId: String(r["customer_id"]),
      mgrName: readText(r, "prj_mgr_name"),
      sday: dayOf(r["prj_sday"]),
      eday: dayOf(r["prj_eday"]),
      supply: num(r["supply"]),
      vat: num(r["vat"]),
      prepayCard: num(r["prepay_card"]),
      prepayTransfer: num(r["prepay_transfer"]),
    })),
};

export const LinesOps: SqlOps<LineIn[]> = {
  sql: `SELECT b.project_id, b.kind, b.method, b.day, b.amount, b.amount_vat
          FROM project_billing b JOIN project p ON p.id = b.project_id AND p.deleted = false`,
  parameters: [],
  mapper: (rows) =>
    rows.map((r) => ({
      projectId: String(r["project_id"]),
      kind: String(r["kind"]) === "bill" ? "bill" : "settle",
      method: String(r["method"]),
      day: dayOf(r["day"]),
      amount: numOrNull(r["amount"]),
      amountVat: numOrNull(r["amount_vat"]),
    })),
};

export const LedgerOps: SqlOps<LedgerIn[]> = {
  sql: `SELECT customer_id, kind, method, COALESCE(day, (created_at AT TIME ZONE 'Asia/Seoul')::date) AS day, amount_vat
          FROM customer_ledger WHERE deleted = false`,
  parameters: [],
  mapper: (rows) =>
    rows.map((r) => ({
      customerId: String(r["customer_id"]),
      kind: String(r["kind"]) === "carry" ? "carry" : "settle",
      method: r["method"] === "카드결제" ? "카드결제" : r["method"] === "계좌송금" ? "계좌송금" : null,
      day: dayOf(r["day"]) ?? "",
      amountVat: num(r["amount_vat"]),
    })),
};

const todayKst = (): string => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

export function readRange(query: Record<string, string | undefined>): Range {
  const day = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const basis = (BASES as readonly string[]).includes(query["basis"] ?? "") ? (query["basis"] as Basis) : "issue";
  return { basis, from: day(query["from"]), to: day(query["to"]) };
}

export async function listSettlements(caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: CustomerRow[] } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  const range = readRange(request.queryParams ?? {});
  return runDb("list customer settlements", async () => {
    const [customers, projects, lines, ledger] = await Promise.all([
      pgQuery(CustomersOps),
      pgQuery(ProjectsOps),
      pgQuery(LinesOps),
      pgQuery(LedgerOps),
    ]);
    const items = summarizeCustomers({ customers: customers.data, projects: projects.data, lines: lines.data, ledger: ledger.data }, range, todayKst());
    return ok({ items });
  });
}

/* ------------------------------ 정산 등록 내역 ------------------------------ */

export const ENTRY_TYPES = ["카드결제", "계좌송금", "이월금"] as const;

export type SettlementEntry = {
  /** 'b<id>' 프로젝트 정산 줄 / 'l<id>' 업체 장부. */
  key: string;
  createdAt: string | null;
  createdBy: string | null;
  day: string | null;
  customerId: string | null;
  customerName: string | null;
  projectId: string | null;
  prjCode: string | null;
  prjName: string | null;
  type: (typeof ENTRY_TYPES)[number];
  /** 부가세 포함 금액. */
  amount: string;
  memo: string | null;
};

export type EntryFilter = { from: string | null; to: string | null; type: string | null; q: string };

export function readEntryFilter(query: Record<string, string | undefined>): EntryFilter {
  const day = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const type = (ENTRY_TYPES as readonly string[]).includes(query["type"] ?? "") ? (query["type"] as string) : null;
  return { from: day(query["from"]), to: day(query["to"]), type, q: (query["q"] ?? "").trim().slice(0, 100) };
}

export const EntriesOps = (f: EntryFilter): SqlOps<SqlRow[]> => ({
  sql: `
    WITH s AS (
      SELECT j.project_id, SUM(COALESCE(j.job_price_ksum, 0)) AS supply,
             SUM(neotms_job_vat_effective(j.job_price_vat, j.job_price_ksum, j.coin_code)) AS vat
        FROM job j WHERE j.deleted = false AND j.job_state IS DISTINCT FROM :job_cancelled GROUP BY j.project_id
    ), e AS (
      SELECT 'b' || b.id AS key, b.created_at, b.created_by, b.day, p.customer_id, c.cus_name, p.id AS project_id, p.prj_code, p.prj_name,
             b.method AS type, b.amount, b.amount_vat, COALESCE(s.supply, 0) AS supply, COALESCE(s.vat, 0) AS vat,
             neotms_project_billing_due(p.id) AS due_supply, NULL::text AS memo
        FROM project_billing b
        JOIN project p ON p.id = b.project_id AND p.deleted = false
        LEFT JOIN customer c ON c.id = p.customer_id
        LEFT JOIN s ON s.project_id = p.id
       WHERE b.kind = 'settle'
      UNION ALL
      SELECT 'l' || l.id, l.created_at, l.created_by, COALESCE(l.day, (l.created_at AT TIME ZONE 'Asia/Seoul')::date), l.customer_id, c.cus_name,
             NULL, NULL, NULL, CASE WHEN l.kind = 'carry' THEN '이월금' ELSE l.method END, NULL, l.amount_vat, 0, 0, 0, l.memo
        FROM customer_ledger l
        LEFT JOIN customer c ON c.id = l.customer_id
       WHERE l.deleted = false
    )
    SELECT e.*, COALESCE(st.mgr_name, e.created_by) AS created_name
      FROM e LEFT JOIN staff st ON st.mgr_id = e.created_by
     WHERE (:from::date IS NULL OR e.day >= :from::date)
       AND (:to::date IS NULL OR e.day <= :to::date)
       AND (:type::text IS NULL OR e.type = :type::text)
       AND (:q = '' OR e.cus_name ILIKE '%' || :q || '%' OR e.prj_code ILIKE '%' || :q || '%'
            OR e.prj_name ILIKE '%' || :q || '%' OR COALESCE(st.mgr_name, e.created_by) ILIKE '%' || :q || '%')
     ORDER BY e.created_at DESC NULLS LAST, e.key DESC
     LIMIT 3000`,
  parameters: [param("from", f.from, "date"), param("to", f.to, "date"), param("type", f.type), param("q", f.q), param("job_cancelled", PROJECT_STATE_CANCELLED)],
  mapper: (rows) => rows,
});

/** 줄 → 내역 (금액은 부가세 포함; 공급가로만 넣은 줄은 프로젝트 비율로, 금액 없는 '전액' 줄은 청구·정산할 금액 전부). 순수 함수. */
export function toEntry(r: SqlRow): SettlementEntry {
  const supply = num(r["supply"]);
  const vat = num(r["vat"]);
  const amountVat = numOrNull(r["amount_vat"]);
  const amount = numOrNull(r["amount"]);
  const money = amountVat !== null ? amountVat : vatIncl(amount ?? num(r["due_supply"]), { supply, vat });
  const created = r["created_at"];
  return {
    key: String(r["key"]),
    createdAt: created === null || created === undefined ? null : created instanceof Date ? created.toISOString() : String(created),
    createdBy: readText(r, "created_name") ?? readText(r, "created_by"),
    day: dayOf(r["day"]),
    customerId: r["customer_id"] === null || r["customer_id"] === undefined ? null : String(r["customer_id"]),
    customerName: readText(r, "cus_name"),
    projectId: r["project_id"] === null || r["project_id"] === undefined ? null : String(r["project_id"]),
    prjCode: readText(r, "prj_code"),
    prjName: readText(r, "prj_name"),
    type: (ENTRY_TYPES as readonly string[]).includes(String(r["type"])) ? (String(r["type"]) as SettlementEntry["type"]) : "계좌송금",
    amount: String(Math.round(money * 100) / 100),
    memo: readText(r, "memo"),
  };
}

export async function listSettlementEntries(caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: SettlementEntry[]; canDelete: boolean } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  const filter = readEntryFilter(request.queryParams ?? {});
  return runDb("list settlement entries", async () => {
    const rows = (await pgQuery(EntriesOps(filter))).data;
    return ok({ items: rows.map(toEntry), canDelete: mayDeleteSettlements(caller) });
  });
}

/** 'b123' / 'l45' → 어느 표의 몇 번. */
export function parseEntryKey(key: string): { table: "billing" | "ledger"; id: string } | null {
  const m = /^([bl])(\d{1,18})$/.exec(key.trim());
  if (!m) return null;
  return { table: m[1] === "b" ? "billing" : "ledger", id: m[2]! };
}

export async function deleteSettlementEntry(caller: NeotmsCaller, key: string, ctx: WriteContext): Promise<ResponseData<{ deleted: true } | string>> {
  if (!mayHandleSettlements(caller) || !mayDeleteSettlements(caller)) return DELETE_FORBIDDEN;
  const target = parseEntryKey(key);
  if (!target) return badRequest("지울 정산 내역을 알아볼 수 없습니다.");
  return runDb("delete settlement entry", async () => {
    const done = await pgTransaction(async (client) => {
      if (target.table === "ledger") {
        const res = await pgQuery(
          {
            sql: `UPDATE customer_ledger SET deleted = true, deleted_at = now(), deleted_by = :actor WHERE id = :id AND deleted = false RETURNING id`,
            parameters: [param("id", target.id, "id"), param("actor", ctx.actor)],
            mapper: (rows) => rows.length > 0,
          },
          client,
        );
        return res.data;
      }
      const res = await pgQuery(
        {
          sql: `DELETE FROM project_billing WHERE id = :id AND kind = 'settle' RETURNING project_id`,
          parameters: [param("id", target.id, "id")],
          mapper: (rows) => (rows[0] ? String(rows[0]["project_id"]) : null),
        },
        client,
      );
      if (!res.data) return false;
      await pgQuery(SyncOps(res.data, ctx), client);
      return true;
    });
    return done ? ok({ deleted: true as const }) : notFound("settlement entry");
  });
}

/* ------------------------------ 이월금 설정 ------------------------------ */

export const CarrySchema = v.object({
  customerId: v.pipe(v.string(), v.regex(/^\d{1,18}$/)),
  amount: MoneySchema,
  memo: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(500))), null),
});
export type CarryInput = v.InferOutput<typeof CarrySchema>;

export async function addCarry(caller: NeotmsCaller, input: CarryInput, ctx: WriteContext): Promise<ResponseData<{ id: string } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  if (!(Math.abs(Number(input.amount)) > 0)) return badRequest("이월 금액을 넣어 주세요.");
  return runDb("add carry", async () => {
    const res = await pgQuery({
      sql: `INSERT INTO customer_ledger (customer_id, kind, method, day, amount_vat, memo, created_by)
            SELECT c.id, 'carry', NULL, (now() AT TIME ZONE 'Asia/Seoul')::date, :amount, :memo, :actor FROM customer c WHERE c.id = :cid
            RETURNING id`,
      parameters: [param("cid", input.customerId, "id"), param("amount", input.amount, "money"), param("memo", input.memo || null), param("actor", ctx.actor)],
      mapper: (rows) => (rows[0] ? String(rows[0]["id"]) : null),
    });
    return res.data ? ok({ id: res.data }, 201) : notFound("customer");
  });
}

/* ------------------------------ 정산 등록 ------------------------------ */

export const SettlementBulkSchema = v.object({
  dryRun: v.optional(v.boolean(), false),
  rows: v.pipe(
    v.array(
      v.object({
        prjCode: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(100)), ""),
        customerName: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(200)), ""),
        method: v.picklist(SETTLE_METHODS),
        day: DateSchema,
        /** 부가세 포함 정산액. */
        amount: MoneySchema,
      }),
    ),
    v.minLength(1, "붙여넣은 줄이 없습니다."),
    v.maxLength(1000, "한 번에 1,000줄까지 등록할 수 있습니다."),
  ),
});
export type SettlementBulk = v.InferOutput<typeof SettlementBulkSchema>;

export type BulkStatus = "ok" | "notFound" | "noCustomer" | "ambiguous" | "noTarget" | "over" | "noAmount";
export type BulkRowResult = {
  index: number;
  status: BulkStatus;
  projectId: string | null;
  customerId: string | null;
  /** 프로젝트명 또는 업체명. */
  name: string | null;
  /** 이 줄 전의 남은 정산 잔액 (부가세 포함, 같은 프로젝트 앞줄을 뺀 것) — PRCODE 줄만. */
  leftBefore: string | null;
  /** 프로젝트 정산 줄에 저장할 공급가. */
  supply: string | null;
};
export type BulkResult = { saved: boolean; rows: BulkRowResult[]; savedCount: number; projects: number; customers: number };

export type Target = { id: string; prjCode: string; prjName: string | null; left: number; supply: number; vat: number };

export const TargetsOps = (codes: string[], lock: boolean): SqlOps<Target[]> => ({
  sql: `SELECT p.id, p.prj_code, p.prj_name, neotms_project_billing_balance(p.id, 'settle') AS settle_left,
               neotms_project_sales_total(p.id) AS supply, neotms_project_sales_vat(p.id) AS vat
          FROM project p
         WHERE p.deleted = false AND upper(p.prj_code) = ANY(:codes::text[])${lock ? " FOR UPDATE" : ""}`,
  parameters: [param("codes", codes, "textArray")],
  mapper: (rows) =>
    rows.map((r) => ({
      id: String(r["id"]),
      prjCode: String(r["prj_code"]),
      prjName: readText(r, "prj_name"),
      left: num(r["settle_left"]),
      supply: num(r["supply"]),
      vat: num(r["vat"]),
    })),
});

/**
 * 줄마다 판정 — 순수 함수 (시험용).
 *   * PRCODE 가 있으면 프로젝트: 정산액(부가세 포함)을 프로젝트 비율로 공급가로 바꿔 정산 잔액(공급가)과 견준다.
 *     같은 프로젝트 줄은 위에서부터 잔액을 깎아 나간다. 1원 넘게 넘으면 over, 1원 이하 차이(반올림)는 잔액에 맞춘다.
 *   * 없으면 거래처명으로 업체(띄어쓰기·(주) 무시). 못 찾으면 noCustomer, 둘 이상이면 ambiguous, 둘 다 비면 noTarget.
 */
export function judgeBulk(
  rows: readonly { prjCode?: string; customerName?: string; amount: string }[],
  targets: readonly Target[],
  customers: readonly CustomerIn[],
): BulkRowResult[] {
  const byCode = new Map(targets.map((t) => [t.prjCode.toUpperCase(), t]));
  const left = new Map(targets.map((t) => [t.id, t.left]));
  const byKey = new Map<string, CustomerIn[]>();
  for (const c of customers) {
    const k = customerKey(c.name);
    if (!k) continue;
    byKey.set(k, [...(byKey.get(k) ?? []), c]);
  }
  const blank = { projectId: null, customerId: null, name: null, leftBefore: null, supply: null };
  return rows.map((r, index) => {
    const amount = Number(r.amount);
    const code = (r.prjCode ?? "").trim();
    if (code) {
      const t = byCode.get(code.toUpperCase());
      if (!t) return { index, status: "notFound", ...blank };
      const before = left.get(t.id) ?? 0;
      const base = { index, projectId: t.id, customerId: null, name: t.prjName, leftBefore: String(vatIncl(Math.max(0, before), t)), supply: null };
      if (!(amount > 0)) return { ...base, status: "noAmount" };
      let supply = supplyOf(amount, t);
      // 남은 잔액이 없거나(1원 아래) 1원 넘게 넘으면 초과. 1원 이하 차이는 반올림이라 잔액에 맞춘다.
      if (before < 1 || supply > before + 1) return { ...base, status: "over" };
      supply = Math.min(supply, Math.max(0, before));
      left.set(t.id, before - supply);
      return { ...base, status: "ok", supply: String(supply) };
    }
    const name = (r.customerName ?? "").trim();
    if (!name) return { index, status: "noTarget", ...blank };
    const found = byKey.get(customerKey(name)) ?? [];
    if (found.length === 0) return { index, status: "noCustomer", ...blank };
    if (found.length > 1) return { index, status: "ambiguous", ...blank, name };
    const c = found[0]!;
    const base = { index, projectId: null, customerId: c.id, name: c.name, leftBefore: null, supply: null };
    return amount > 0 ? { ...base, status: "ok" } : { ...base, status: "noAmount" };
  });
}

const NextSortOps = (projectId: string): SqlOps<number> => ({
  sql: `SELECT COALESCE(MAX(sort) + 1, 0) AS n FROM project_billing WHERE project_id = :pid AND kind = 'settle'`,
  parameters: [param("pid", projectId, "id")],
  mapper: (rows) => num(rows[0]?.["n"]),
});

const InsertSettleOps = (projectId: string, row: SettlementBulk["rows"][number], supply: string, sort: number, ctx: WriteContext): SqlOps<null> => ({
  sql: `INSERT INTO project_billing (project_id, kind, method, day, amount, amount_vat, sort, created_by)
        VALUES (:pid, 'settle', :method, :day, :amount, :amount_vat, :sort, :actor)`,
  parameters: [
    param("pid", projectId, "id"),
    param("method", row.method),
    param("day", row.day, "date"),
    param("amount", supply, "money"),
    param("amount_vat", row.amount, "money"),
    param("sort", sort, "int"),
    param("actor", ctx.actor),
  ],
  mapper: () => null,
});

const InsertLedgerSettleOps = (customerId: string, row: SettlementBulk["rows"][number], ctx: WriteContext): SqlOps<null> => ({
  sql: `INSERT INTO customer_ledger (customer_id, kind, method, day, amount_vat, created_by)
        VALUES (:cid, 'settle', :method, :day, :amount, :actor)`,
  parameters: [param("cid", customerId, "id"), param("method", row.method), param("day", row.day, "date"), param("amount", row.amount, "money"), param("actor", ctx.actor)],
  mapper: () => null,
});

const SyncOps = (projectId: string, ctx: WriteContext): SqlOps<null> => ({
  sql: `SELECT neotms_billing_sync_project(:pid, :actor)`,
  parameters: [param("pid", projectId, "id"), param("actor", ctx.actor)],
  mapper: () => null,
});

export async function bulkSettlements(caller: NeotmsCaller, input: SettlementBulk, ctx: WriteContext): Promise<ResponseData<BulkResult | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  const codes = [...new Set(input.rows.map((r) => (r.prjCode ?? "").trim().toUpperCase()).filter(Boolean))];
  const needCustomers = input.rows.some((r) => !(r.prjCode ?? "").trim());
  return runDb("bulk settlements", async () => {
    const customers = needCustomers ? (await pgQuery(CustomersOps)).data : [];
    if (input.dryRun) {
      const targets = codes.length ? (await pgQuery(TargetsOps(codes, false))).data : [];
      return ok({ saved: false, rows: judgeBulk(input.rows, targets, customers), savedCount: 0, projects: 0, customers: 0 });
    }
    // 저장은 한 트랜잭션 — 잔액은 잠근 뒤 다시 계산한다 (검사 뒤에 다른 사람이 정산을 더했을 수 있다).
    const result = await pgTransaction(async (client) => {
      const targets = codes.length ? (await pgQuery(TargetsOps(codes, true), client)).data : [];
      const judged = judgeBulk(input.rows, targets, customers);
      const touched = new Map<string, number>();
      const custs = new Set<string>();
      for (const j of judged) {
        if (j.status !== "ok") continue;
        const row = input.rows[j.index]!;
        if (j.projectId) {
          const sort = touched.get(j.projectId) ?? (await pgQuery(NextSortOps(j.projectId), client)).data;
          await pgExecute(InsertSettleOps(j.projectId, row, j.supply ?? "0", sort, ctx), client);
          touched.set(j.projectId, sort + 1);
        } else if (j.customerId) {
          await pgExecute(InsertLedgerSettleOps(j.customerId, row, ctx), client);
          custs.add(j.customerId);
        }
      }
      for (const pid of touched.keys()) await pgQuery(SyncOps(pid, ctx), client);
      return { judged, projects: touched.size, customers: custs.size };
    });
    const savedCount = result.judged.filter((j) => j.status === "ok").length;
    return ok({ saved: savedCount > 0, rows: result.judged, savedCount, projects: result.projects, customers: result.customers });
  });
}

/* ------------------------------ PRCODE 추천 ------------------------------ */
/*
 * 정산 등록 시트 (팀장님 2026-12-15): 거래처명·정산액을 쓰면 그 업체 프로젝트 가운데
 * 정산액과 같은(1원 이하 차이) 것을 PRCODE 추천으로 돌려준다 — 매출액(부가세 포함)이 같거나,
 * 남은 정산 잔액(부가세 포함)이 같은 것 (팀장님: '정산 잔액이 맞는 PRCODE 도'). 잔액이 남은 프로젝트만. 읽기만 한다.
 */
export const SettlementSuggestSchema = v.object({
  rows: v.pipe(
    v.array(
      v.object({
        customerName: v.pipe(v.string(), v.trim(), v.maxLength(200)),
        amount: MoneySchema,
      }),
    ),
    v.maxLength(1000, "한 번에 1,000줄까지 찾을 수 있습니다."),
  ),
});
export type SettlementSuggest = v.InferOutput<typeof SettlementSuggestSchema>;

export type SuggestCandidate = { id: string; customerId: string; prjCode: string; prjName: string | null; left: number; supply: number; vat: number };
/** by = 무엇이 맞았나: sales(매출액) · left(정산 잔액) · both. */
export type SuggestPick = { prjCode: string; prjName: string | null; left: string; sales: string; by: "sales" | "left" | "both" };
export type SuggestRow = { index: number; picks: SuggestPick[] };

const SuggestCandidatesOps = (customerIds: string[]): SqlOps<SuggestCandidate[]> => ({
  sql: `SELECT * FROM (
          SELECT p.id, p.customer_id, p.prj_code, p.prj_name, neotms_project_billing_balance(p.id, 'settle') AS settle_left,
                 neotms_project_sales_total(p.id) AS supply, neotms_project_sales_vat(p.id) AS vat
            FROM project p
           WHERE p.deleted = false AND p.prj_code IS NOT NULL AND p.customer_id = ANY(:ids::bigint[])
        ) x WHERE x.settle_left >= 1
        ORDER BY x.prj_code DESC`,
  parameters: [param("ids", customerIds, "textArray")],
  mapper: (rows) =>
    rows.map((r) => ({
      id: String(r["id"]),
      customerId: String(r["customer_id"]),
      prjCode: String(r["prj_code"]),
      prjName: readText(r, "prj_name"),
      left: num(r["settle_left"]),
      supply: num(r["supply"]),
      vat: num(r["vat"]),
    })),
});

/** 줄마다 추천 — 순수 함수 (시험용). 같은 이름 업체가 여럿이면 모두에서 찾는다. 최근 코드가 먼저. */
export function judgeSuggest(
  rows: readonly { customerName: string; amount: string }[],
  candidates: readonly SuggestCandidate[],
  customers: readonly CustomerIn[],
): SuggestRow[] {
  const idsOf = new Map<string, string[]>();
  for (const c of customers) {
    const k = customerKey(c.name);
    if (k) idsOf.set(k, [...(idsOf.get(k) ?? []), c.id]);
  }
  return rows.map((r, index) => {
    const amount = Number(r.amount);
    const ids = new Set(idsOf.get(customerKey(r.customerName)) ?? []);
    if (!(amount > 0) || ids.size === 0) return { index, picks: [] };
    const picks = candidates
      .filter((c) => ids.has(c.customerId))
      .map((c) => {
        const leftVat = vatIncl(c.left, c);
        const salesVat = Math.round((c.supply + c.vat) * 100) / 100;
        const byLeft = Math.abs(leftVat - amount) <= 1;
        const bySales = Math.abs(salesVat - amount) <= 1;
        return { c, leftVat, salesVat, by: byLeft && bySales ? ("both" as const) : byLeft ? ("left" as const) : bySales ? ("sales" as const) : null };
      })
      .filter((x) => x.by !== null)
      .map((x) => ({ prjCode: x.c.prjCode, prjName: x.c.prjName, left: String(x.leftVat), sales: String(x.salesVat), by: x.by! }));
    return { index, picks };
  });
}

export async function suggestSettlementCodes(caller: NeotmsCaller, input: SettlementSuggest): Promise<ResponseData<{ rows: SuggestRow[] } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  if (input.rows.length === 0) return ok({ rows: [] });
  return runDb("suggest settlement codes", async () => {
    const customers = (await pgQuery(CustomersOps)).data;
    const wanted = new Set(input.rows.map((r) => customerKey(r.customerName)).filter(Boolean));
    const ids = customers.filter((c) => wanted.has(customerKey(c.name))).map((c) => c.id);
    const candidates = ids.length ? (await pgQuery(SuggestCandidatesOps(ids))).data : [];
    return ok({ rows: judgeSuggest(input.rows, candidates, customers) });
  });
}
