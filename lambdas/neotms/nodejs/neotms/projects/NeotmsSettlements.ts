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
import { param, pgExecute, pgQuery, pgTransaction, readText, type SqlOps, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { DateSchema, MoneySchema } from "../neotms.schemas.js";
import { PROJECT_STATE_CANCELLED } from "../NeotmsProjectStates.js";
import { NEOTMS_PERMISSION_SETTLEMENT_DELETE } from "../../../../common/layers/nodejs/auth/NeotmsAuthorities.js";
import { isAdmin, mayHandleSettlements } from "./NeotmsBillingRequest.js";
import { SETTLE_METHODS } from "./NeotmsProjectBilling.js";
import {
  BASES,
  customerKey,
  fxRates,
  isForeignCoin,
  summarizeCustomers,
  summarizeForeign,
  supplyOf,
  vatIncl,
  type Basis,
  type CustomerIn,
  type CustomerRow,
  type FxCustomer,
  type FxProject,
  type FxRates,
  type LedgerIn,
  type LineIn,
  type ProjectIn,
  type Range,
} from "./customerSettlementModel.js";

const FORBIDDEN = { status: 403, body: "정산 확인 권한이 없습니다. 시스템관리자에게 역할 관리에서 권한을 받아 주세요." } as const;
const DELETE_FORBIDDEN = { status: 403, body: "정산 등록 내역을 지울 권한이 없습니다. 시스템관리자에게 역할 관리에서 정산 확인 > 삭제 권한을 받아 주세요." } as const;

/** 정산 등록 내역·이월금 삭제 — 정산 확인 세부 권한 '삭제'와 시스템관리자 (팀장님 2026-12-17, db/050 — 예전: 역할 이름이 경지부·경영지원부). */
export const mayDeleteSettlements = (who: Pick<NeotmsCaller, "permissions" | "roleCode" | "attributes" | "isSuperuser">): boolean =>
  isAdmin(who) || who.permissions.has(NEOTMS_PERMISSION_SETTLEMENT_DELETE);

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
  sql: `SELECT b.project_id, b.kind, b.method, b.day, b.amount, b.amount_vat, b.amount_fx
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
      amountFx: numOrNull(r["amount_fx"]),
    })),
};

export const LedgerOps: SqlOps<LedgerIn[]> = {
  sql: `SELECT customer_id, kind, method, COALESCE(day, (created_at AT TIME ZONE 'Asia/Seoul')::date) AS day, amount_vat, amount_fx
          FROM customer_ledger WHERE deleted = false`,
  parameters: [],
  mapper: (rows) =>
    rows.map((r) => ({
      customerId: String(r["customer_id"]),
      kind: String(r["kind"]) === "carry" ? "carry" : "settle",
      method: r["method"] === "카드결제" ? "카드결제" : r["method"] === "계좌송금" ? "계좌송금" : null,
      day: dayOf(r["day"]) ?? "",
      amountVat: num(r["amount_vat"]),
      amountFx: numOrNull(r["amount_fx"]),
    })),
};

/* 해외 업체 (팀장님 2026-12-15, db/045) — 업체 통화가 KRW 가 아니면 해외. cid 를 주면 그 업체만. */
const FOREIGN = `c.cus_coin IS NOT NULL AND btrim(c.cus_coin) <> '' AND upper(c.cus_coin) <> 'KRW'`;
export const FxCustomersOps = (cid: string | null = null): SqlOps<FxCustomer[]> => ({
  sql: `SELECT c.id, upper(c.cus_coin) AS coin,
               (SELECT f.rate FROM fx_rate f WHERE f.currency_code = upper(c.cus_coin) ORDER BY f.effective_date DESC LIMIT 1) AS rate
          FROM customer c WHERE ${FOREIGN} AND (:cid::bigint IS NULL OR c.id = :cid::bigint)`,
  parameters: [param("cid", cid, "id")],
  mapper: (rows) => rows.map((r) => ({ id: String(r["id"]), coin: String(r["coin"]), rate: numOrNull(r["rate"]) })),
});
export const FxProjectsOps = (cid: string | null = null): SqlOps<FxProject[]> => ({
  sql: `SELECT p.id, p.customer_id,
               COALESCE(SUM(j.job_price_sum) FILTER (WHERE upper(j.coin_code) = upper(c.cus_coin)), 0) AS fx_sum,
               COALESCE(SUM(j.job_price_ksum) FILTER (WHERE upper(j.coin_code) = upper(c.cus_coin)), 0) AS fx_ksum
          FROM project p
          JOIN customer c ON c.id = p.customer_id AND ${FOREIGN}
          LEFT JOIN job j ON j.project_id = p.id AND j.deleted = false AND j.job_state IS DISTINCT FROM :job_cancelled
         WHERE p.deleted = false AND (:cid::bigint IS NULL OR c.id = :cid::bigint)
         GROUP BY p.id, p.customer_id`,
  parameters: [param("cid", cid, "id"), param("job_cancelled", PROJECT_STATE_CANCELLED)],
  mapper: (rows) =>
    rows.map((r) => ({ id: String(r["id"]), customerId: String(r["customer_id"]), fxSum: num(r["fx_sum"]), fxKsum: num(r["fx_ksum"]) })),
});
const loadFxRates = async (cid: string | null = null): Promise<FxRates> => {
  const [cs, ps] = await Promise.all([pgQuery(FxCustomersOps(cid)), pgQuery(FxProjectsOps(cid))]);
  return fxRates(cs.data, ps.data);
};
const r2 = (n: number): number => Math.round(n * 100) / 100;

const todayKst = (): string => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

export type Scope = "domestic" | "overseas";
export const readScope = (query: Record<string, string | undefined>): Scope => (query["scope"] === "overseas" ? "overseas" : "domestic");

export function readRange(query: Record<string, string | undefined>): Range {
  const day = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const basis = (BASES as readonly string[]).includes(query["basis"] ?? "") ? (query["basis"] as Basis) : "issue";
  return { basis, from: day(query["from"]), to: day(query["to"]) };
}

export async function listSettlements(caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: CustomerRow[] } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  const range = readRange(request.queryParams ?? {});
  const scope = readScope(request.queryParams ?? {});
  return runDb("list customer settlements", async () => {
    const [customers, projects, lines, ledger, rates] = await Promise.all([
      pgQuery(CustomersOps),
      pgQuery(ProjectsOps),
      pgQuery(LinesOps),
      pgQuery(LedgerOps),
      loadFxRates(),
    ]);
    const input = { customers: customers.data, projects: projects.data, lines: lines.data, ledger: ledger.data };
    // 국내 = 해외 업체를 뺀 나머지 (원화 그대로), 해외 = 업체 통화로 바꾼 것 (팀장님 2026-12-15).
    const items =
      scope === "overseas"
        ? summarizeForeign(input, rates, range, todayKst())
        : summarizeCustomers(input, range, todayKst()).filter((r) => !rates.coinOf.has(r.customerId));
    return ok({ items });
  });
}

/* ------------------------------ 정산 등록 내역 ------------------------------ */

/** 이월금은 [이월금 등록 내역] 탭으로 옮김 (팀장님 2026-12-15). */
export const ENTRY_TYPES = ["카드결제", "계좌송금"] as const;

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
  /** 부가세 포함 금액 (원화). */
  amount: string;
  /** 해외 업체가 그 통화로 넣은 금액·통화 (db/045). */
  amountFx: string | null;
  coin: string | null;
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
             neotms_project_billing_due(p.id) AS due_supply, NULL::text AS memo, b.amount_fx, b.coin_code
        FROM project_billing b
        JOIN project p ON p.id = b.project_id AND p.deleted = false
        LEFT JOIN customer c ON c.id = p.customer_id
        LEFT JOIN s ON s.project_id = p.id
       WHERE b.kind = 'settle'
      UNION ALL
      SELECT 'l' || l.id, l.created_at, l.created_by, COALESCE(l.day, (l.created_at AT TIME ZONE 'Asia/Seoul')::date), l.customer_id, c.cus_name,
             NULL, NULL, NULL, l.method, NULL, l.amount_vat, 0, 0, 0, l.memo, l.amount_fx, l.coin_code
        FROM customer_ledger l
        LEFT JOIN customer c ON c.id = l.customer_id
       WHERE l.deleted = false AND l.kind = 'settle'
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
    amountFx: numOrNull(r["amount_fx"]) === null ? null : String(numOrNull(r["amount_fx"])),
    coin: readText(r, "coin_code"),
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

/** 해외 업체면 그 업체 통화·원화 환산값 (환율 R = 원/1단위). 국내면 null. */
async function carryFx(customerId: string, amount: number): Promise<{ coin: string; fx: number; krw: number } | "noRate" | null> {
  const rates = await loadFxRates(customerId);
  const coin = rates.coinOf.get(customerId);
  if (!coin) return null;
  const rate = rates.customerRate.get(customerId) ?? null;
  if (rate === null) return "noRate";
  return { coin, fx: amount, krw: r2(amount * rate) };
}

export async function addCarry(caller: NeotmsCaller, input: CarryInput, ctx: WriteContext): Promise<ResponseData<{ id: string; coin: string | null } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  const amount = Number(input.amount);
  if (!(Math.abs(amount) > 0)) return badRequest("이월 금액을 넣어 주세요.");
  return runDb("add carry", async () => {
    const fx = await carryFx(input.customerId, amount);
    if (fx === "noRate") return badRequest("이 업체 통화의 환율을 찾지 못했습니다. 시스템관리자에게 환율 등록을 부탁해 주세요.");
    if (fx && !(Math.abs(fx.krw) > 0)) return badRequest("이월 금액이 너무 작습니다.");
    const res = await pgQuery({
      sql: `INSERT INTO customer_ledger (customer_id, kind, method, day, amount_vat, amount_fx, coin_code, memo, created_by)
            SELECT c.id, 'carry', NULL, (now() AT TIME ZONE 'Asia/Seoul')::date, :amount, :fx, :coin, :memo, :actor FROM customer c WHERE c.id = :cid
            RETURNING id`,
      parameters: [
        param("cid", input.customerId, "id"),
        param("amount", fx ? String(fx.krw) : input.amount, "money"),
        param("fx", fx ? String(fx.fx) : null, "money"),
        param("coin", fx ? fx.coin : null),
        param("memo", input.memo || null),
        param("actor", ctx.actor),
      ],
      mapper: (rows) => (rows[0] ? String(rows[0]["id"]) : null),
    });
    return res.data ? ok({ id: res.data, coin: fx ? fx.coin : null }, 201) : notFound("customer");
  });
}

/** 이월금을 넣을 업체의 통화 — 창에서 금액 칸 이름에 쓴다 (해외면 'USD' 등, 국내면 null). */
export async function carryCoin(caller: NeotmsCaller, customerId: string): Promise<ResponseData<{ coin: string | null } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  if (!/^\d{1,18}$/.test(customerId)) return badRequest("업체를 알아볼 수 없습니다.");
  return runDb("carry coin", async () => {
    const cs = (await pgQuery(FxCustomersOps(customerId))).data;
    return ok({ coin: cs[0]?.coin ?? null });
  });
}

/* ------------------------------ 이월금 등록 내역 (팀장님 2026-12-15) ------------------------------ */

export type CarryEntry = {
  id: string;
  key: string;
  createdAt: string | null;
  createdBy: string | null;
  createdById: string | null;
  /** 등록일. */
  day: string | null;
  customerId: string;
  customerName: string | null;
  /** 원화 (부가세 포함). */
  amount: string;
  /** 해외 업체면 그 통화 금액·통화. */
  amountFx: string | null;
  coin: string | null;
  memo: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  canEdit: boolean;
};

/** 검색 항목 (팀장님 2026-12-15) — 거래처명 · 메모 · 등록자 중 하나. */
export type CarryField = "customer" | "memo" | "by";
export type CarryFilter = { from: string | null; to: string | null; q: string; field?: CarryField };
export function readCarryFilter(query: Record<string, string | undefined>): CarryFilter {
  const day = (x: string | undefined) => (x && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  const field: CarryField = query["field"] === "memo" || query["field"] === "by" ? query["field"] : "customer";
  return { from: day(query["from"]), to: day(query["to"]), q: (query["q"] ?? "").trim().slice(0, 100), field };
}

const iso = (x: unknown): string | null => (x === null || x === undefined ? null : x instanceof Date ? x.toISOString() : String(x));

export const CarriesOps = (f: CarryFilter): SqlOps<SqlRow[]> => ({
  sql: `
    SELECT l.id, l.created_at, l.created_by, COALESCE(l.day, (l.created_at AT TIME ZONE 'Asia/Seoul')::date) AS day,
           l.customer_id, c.cus_name, l.amount_vat, l.amount_fx, l.coin_code, l.memo, l.updated_at,
           COALESCE(st.mgr_name, l.created_by) AS created_name, COALESCE(su.mgr_name, l.updated_by) AS updated_name
      FROM customer_ledger l
      LEFT JOIN customer c ON c.id = l.customer_id
      LEFT JOIN staff st ON st.mgr_id = l.created_by
      LEFT JOIN staff su ON su.mgr_id = l.updated_by
     WHERE l.deleted = false AND l.kind = 'carry'
       AND (:from::date IS NULL OR COALESCE(l.day, (l.created_at AT TIME ZONE 'Asia/Seoul')::date) >= :from::date)
       AND (:to::date IS NULL OR COALESCE(l.day, (l.created_at AT TIME ZONE 'Asia/Seoul')::date) <= :to::date)
       AND (:q = '' OR ${f.field === "memo" ? "l.memo" : f.field === "by" ? "COALESCE(st.mgr_name, l.created_by)" : "c.cus_name"} ILIKE '%' || :q || '%')
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT 3000`,
  parameters: [param("from", f.from, "date"), param("to", f.to, "date"), param("q", f.q)],
  mapper: (rows) => rows,
});

/** 고칠 수 있는 사람 — 경영지원부·시스템관리자, 또는 그 이월금을 넣은 사람. */
export const mayEditCarry = (caller: Parameters<typeof mayDeleteSettlements>[0], createdBy: string | null, actor: string): boolean =>
  mayDeleteSettlements(caller) || (createdBy !== null && createdBy === actor);

export function toCarry(r: SqlRow, canEdit: (createdBy: string | null) => boolean): CarryEntry {
  const fx = numOrNull(r["amount_fx"]);
  const createdBy = readText(r, "created_by");
  return {
    id: String(r["id"]),
    key: `l${String(r["id"])}`,
    createdAt: iso(r["created_at"]),
    createdBy: readText(r, "created_name") ?? createdBy,
    createdById: createdBy,
    day: dayOf(r["day"]),
    customerId: String(r["customer_id"]),
    customerName: readText(r, "cus_name"),
    amount: String(num(r["amount_vat"])),
    amountFx: fx === null ? null : String(fx),
    coin: readText(r, "coin_code"),
    memo: readText(r, "memo"),
    updatedAt: iso(r["updated_at"]),
    updatedBy: readText(r, "updated_name"),
    canEdit: canEdit(createdBy),
  };
}

export async function listCarries(caller: NeotmsCaller, request: RequestData, actor: string): Promise<ResponseData<{ items: CarryEntry[]; canDelete: boolean } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  const filter = readCarryFilter(request.queryParams ?? {});
  return runDb("list carries", async () => {
    const rows = (await pgQuery(CarriesOps(filter))).data;
    return ok({ items: rows.map((r) => toCarry(r, (by) => mayEditCarry(caller, by, actor))), canDelete: mayDeleteSettlements(caller) });
  });
}

export const CarryUpdateSchema = v.object({
  amount: MoneySchema,
  memo: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(500))), null),
});
export type CarryUpdate = v.InferOutput<typeof CarryUpdateSchema>;

/**
 * 이월금 고치기 — 금액·메모. 해외 업체 줄(외화로 넣은 줄)은 넣을 때의 환율(원화÷외화)을 그대로 써서 원화도 다시 맞춘다.
 */
export async function updateCarry(caller: NeotmsCaller, id: string, input: CarryUpdate, ctx: WriteContext): Promise<ResponseData<{ id: string } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  if (!/^\d{1,18}$/.test(id)) return badRequest("고칠 이월금을 알아볼 수 없습니다.");
  const amount = Number(input.amount);
  if (!(Math.abs(amount) > 0)) return badRequest("이월 금액을 넣어 주세요 (0 이 아닌 금액).");
  return runDb("update carry", async () => {
    const res = await pgTransaction(async (client) => {
      const cur = (
        await pgQuery(
          {
            sql: `SELECT id, created_by, amount_vat, amount_fx FROM customer_ledger WHERE id = :id AND kind = 'carry' AND deleted = false FOR UPDATE`,
            parameters: [param("id", id, "id")],
            mapper: (rows) => rows[0] ?? null,
          },
          client,
        )
      ).data;
      if (!cur) return "notFound" as const;
      if (!mayEditCarry(caller, readText(cur, "created_by"), ctx.actor)) return "forbidden" as const;
      const oldFx = numOrNull(cur["amount_fx"]);
      const rate = oldFx !== null && oldFx !== 0 ? num(cur["amount_vat"]) / oldFx : null;
      const krw = rate !== null ? r2(amount * rate) : amount;
      if (!(Math.abs(krw) > 0)) return "tooSmall" as const;
      await pgExecute(
        {
          sql: `UPDATE customer_ledger SET amount_vat = :krw, amount_fx = :fx, memo = :memo, updated_at = now(), updated_by = :actor WHERE id = :id`,
          parameters: [
            param("id", id, "id"),
            param("krw", String(krw), "money"),
            param("fx", rate !== null ? String(amount) : null, "money"),
            param("memo", input.memo || null),
            param("actor", ctx.actor),
          ],
          mapper: () => null,
        },
        client,
      );
      return "ok" as const;
    });
    if (res === "notFound") return notFound("carry");
    if (res === "forbidden") return { status: 403, body: "이월금은 넣은 사람과 경영지원부·시스템관리자만 고칠 수 있습니다." };
    if (res === "tooSmall") return badRequest("이월 금액이 너무 작습니다.");
    return ok({ id });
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

export type BulkStatus = "ok" | "notFound" | "noCustomer" | "ambiguous" | "noTarget" | "over" | "noAmount" | "noRate";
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
  /** 해외 업체 (db/045): 그 통화. 정산액·leftBefore 는 그 통화로, amountKrw 는 원화로 바꾼 정산액. 국내면 null. */
  coin?: string | null;
  amountKrw?: string | null;
};
export type BulkResult = { saved: boolean; rows: BulkRowResult[]; savedCount: number; projects: number; customers: number };

export type Target = { id: string; prjCode: string; prjName: string | null; left: number; supply: number; vat: number; customerId?: string | null };

export const TargetsOps = (codes: string[], lock: boolean): SqlOps<Target[]> => ({
  sql: `SELECT p.id, p.customer_id, p.prj_code, p.prj_name, neotms_project_billing_balance(p.id, 'settle') AS settle_left,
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
      customerId: r["customer_id"] === null || r["customer_id"] === undefined ? null : String(r["customer_id"]),
    })),
});

/**
 * 줄마다 판정 — 순수 함수 (시험용).
 *   * PRCODE 가 있으면 프로젝트: 정산액(부가세 포함)을 프로젝트 비율로 공급가로 바꿔 정산 잔액(공급가)과 견준다.
 *     같은 프로젝트 줄은 위에서부터 잔액을 깎아 나간다. 1원 넘게 넘으면 over, 1원 이하 차이(반올림)는 잔액에 맞춘다.
 *   * 없으면 거래처명으로 업체(띄어쓰기·(주) 무시). 못 찾으면 noCustomer, 둘 이상이면 ambiguous, 둘 다 비면 noTarget.
 *   * 해외 업체 (db/045, rates 에 있음): 정산액은 그 업체 통화 — 프로젝트(없으면 업체) 환율로 원화로 바꿔 위와 똑같이 판정하고,
 *     잔액(leftBefore)은 다시 그 통화로 보인다. 환율이 없으면 noRate.
 */
export function judgeBulk(
  rows: readonly { prjCode?: string; customerName?: string; amount: string }[],
  targets: readonly Target[],
  customers: readonly CustomerIn[],
  rates: FxRates = { coinOf: new Map(), customerRate: new Map(), projectRate: new Map() },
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
      const coin = t.customerId ? (rates.coinOf.get(t.customerId) ?? null) : null;
      const rate = coin ? (rates.projectRate.get(t.id) ?? (t.customerId ? (rates.customerRate.get(t.customerId) ?? null) : null)) : 1;
      if (rate === null) return { index, status: "noRate", ...blank, name: t.prjName, coin };
      const leftVat = vatIncl(Math.max(0, before), t);
      const base = { index, projectId: t.id, customerId: null, name: t.prjName, leftBefore: String(coin ? r2(leftVat / rate) : leftVat), supply: null, coin };
      if (!(amount > 0)) return { ...base, status: "noAmount" };
      const krw = coin ? r2(amount * rate) : amount;
      let supply = supplyOf(krw, t);
      // 남은 잔액이 없거나(1원 아래) 1원 넘게 넘으면 초과. 1원 이하 차이는 반올림이라 잔액에 맞춘다.
      if (before < 1 || supply > before + 1) return { ...base, status: "over" };
      supply = Math.min(supply, Math.max(0, before));
      left.set(t.id, before - supply);
      return { ...base, status: "ok", supply: String(supply), amountKrw: coin ? String(krw) : null };
    }
    const name = (r.customerName ?? "").trim();
    if (!name) return { index, status: "noTarget", ...blank };
    const found = byKey.get(customerKey(name)) ?? [];
    if (found.length === 0) return { index, status: "noCustomer", ...blank };
    if (found.length > 1) return { index, status: "ambiguous", ...blank, name };
    const c = found[0]!;
    const coin = rates.coinOf.get(c.id) ?? null;
    const rate = coin ? (rates.customerRate.get(c.id) ?? null) : 1;
    if (rate === null) return { index, status: "noRate", ...blank, name: c.name, coin };
    const base = { index, projectId: null, customerId: c.id, name: c.name, leftBefore: null, supply: null, coin };
    return amount > 0 ? { ...base, status: "ok", amountKrw: coin ? String(r2(amount * rate)) : null } : { ...base, status: "noAmount" };
  });
}

const NextSortOps = (projectId: string): SqlOps<number> => ({
  sql: `SELECT COALESCE(MAX(sort) + 1, 0) AS n FROM project_billing WHERE project_id = :pid AND kind = 'settle'`,
  parameters: [param("pid", projectId, "id")],
  mapper: (rows) => num(rows[0]?.["n"]),
});

/** fx = 해외 업체 줄: 원화로 바꾼 정산액·그 통화 금액·통화 (db/045). */
type FxSave = { krw: string; fx: string; coin: string } | null;
const fxOf = (j: BulkRowResult, row: SettlementBulk["rows"][number]): FxSave =>
  j.coin && j.amountKrw ? { krw: j.amountKrw, fx: row.amount, coin: j.coin } : null;

const InsertSettleOps = (projectId: string, row: SettlementBulk["rows"][number], supply: string, sort: number, ctx: WriteContext, fx: FxSave = null): SqlOps<null> => ({
  sql: `INSERT INTO project_billing (project_id, kind, method, day, amount, amount_vat, amount_fx, coin_code, sort, created_by)
        VALUES (:pid, 'settle', :method, :day, :amount, :amount_vat, :fx, :coin, :sort, :actor)`,
  parameters: [
    param("pid", projectId, "id"),
    param("method", row.method),
    param("day", row.day, "date"),
    param("amount", supply, "money"),
    param("amount_vat", fx ? fx.krw : row.amount, "money"),
    param("fx", fx ? fx.fx : null, "money"),
    param("coin", fx ? fx.coin : null),
    param("sort", sort, "int"),
    param("actor", ctx.actor),
  ],
  mapper: () => null,
});

const InsertLedgerSettleOps = (customerId: string, row: SettlementBulk["rows"][number], ctx: WriteContext, fx: FxSave = null): SqlOps<null> => ({
  sql: `INSERT INTO customer_ledger (customer_id, kind, method, day, amount_vat, amount_fx, coin_code, created_by)
        VALUES (:cid, 'settle', :method, :day, :amount, :fx, :coin, :actor)`,
  parameters: [
    param("cid", customerId, "id"),
    param("method", row.method),
    param("day", row.day, "date"),
    param("amount", fx ? fx.krw : row.amount, "money"),
    param("fx", fx ? fx.fx : null, "money"),
    param("coin", fx ? fx.coin : null),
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
  const codes = [...new Set(input.rows.map((r) => (r.prjCode ?? "").trim().toUpperCase()).filter(Boolean))];
  const needCustomers = input.rows.some((r) => !(r.prjCode ?? "").trim());
  return runDb("bulk settlements", async () => {
    const customers = needCustomers ? (await pgQuery(CustomersOps)).data : [];
    const rates = await loadFxRates();
    if (input.dryRun) {
      const targets = codes.length ? (await pgQuery(TargetsOps(codes, false))).data : [];
      return ok({ saved: false, rows: judgeBulk(input.rows, targets, customers, rates), savedCount: 0, projects: 0, customers: 0 });
    }
    // 저장은 한 트랜잭션 — 잔액은 잠근 뒤 다시 계산한다 (검사 뒤에 다른 사람이 정산을 더했을 수 있다).
    const result = await pgTransaction(async (client) => {
      const targets = codes.length ? (await pgQuery(TargetsOps(codes, true), client)).data : [];
      const judged = judgeBulk(input.rows, targets, customers, rates);
      const touched = new Map<string, number>();
      const custs = new Set<string>();
      for (const j of judged) {
        if (j.status !== "ok") continue;
        const row = input.rows[j.index]!;
        if (j.projectId) {
          const sort = touched.get(j.projectId) ?? (await pgQuery(NextSortOps(j.projectId), client)).data;
          await pgExecute(InsertSettleOps(j.projectId, row, j.supply ?? "0", sort, ctx, fxOf(j, row)), client);
          touched.set(j.projectId, sort + 1);
        } else if (j.customerId) {
          await pgExecute(InsertLedgerSettleOps(j.customerId, row, ctx, fxOf(j, row)), client);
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
  /** 해외 업체 (db/045) — 매출액·잔액을 그 통화로 바꿔 견준다. */
  rates: FxRates = { coinOf: new Map(), customerRate: new Map(), projectRate: new Map() },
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
        const foreign = rates.coinOf.has(c.customerId);
        const rate = foreign ? (rates.projectRate.get(c.id) ?? rates.customerRate.get(c.customerId) ?? null) : 1;
        const k = rate && rate > 0 ? rate : 1;
        const leftVat = r2(vatIncl(c.left, c) / k);
        const salesVat = r2((c.supply + c.vat) / k);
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
    const [candidates, rates] = await Promise.all([ids.length ? pgQuery(SuggestCandidatesOps(ids)).then((r) => r.data) : Promise.resolve([]), loadFxRates()]);
    return ok({ rows: judgeSuggest(input.rows, candidates, customers, rates) });
  });
}

/* ------------------------------ 줄의 통화 미리 보기 ------------------------------ */
/*
 * 정산 등록 시트 (팀장님 2026-12-21): 통화 칸은 고르는 칸이 아니라 업체 통화가 자동으로 채워지는 잠긴 칸이다.
 * PRCODE 가 있으면 그 프로젝트 고객사, 없으면 거래처명(유일할 때)의 통화 — 외화 업체는 그 통화, 아니면 KRW. 못 찾으면 null. 읽기만 한다.
 */
export const SettlementCoinsSchema = v.object({
  rows: v.pipe(
    v.array(
      v.object({
        prjCode: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(50))),
        customerName: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(200))),
      }),
    ),
    v.maxLength(1000, "한 번에 1,000줄까지 찾을 수 있습니다."),
  ),
});
export type SettlementCoins = v.InferOutput<typeof SettlementCoinsSchema>;
export type CoinRow = { index: number; coin: string | null };

/** 줄마다 통화 — 순수 함수 (시험용). */
export function judgeCoins(
  rows: readonly { prjCode?: string; customerName?: string }[],
  targets: readonly Target[],
  customers: readonly CustomerIn[],
  rates: FxRates,
): CoinRow[] {
  const byCode = new Map(targets.map((t) => [t.prjCode.toUpperCase(), t]));
  const byKey = new Map<string, CustomerIn[]>();
  for (const c of customers) {
    const k = customerKey(c.name);
    if (k) byKey.set(k, [...(byKey.get(k) ?? []), c]);
  }
  const coinOfCustomer = (id: string | null | undefined): string => (id ? (rates.coinOf.get(id) ?? "KRW") : "KRW");
  return rows.map((r, index) => {
    const code = (r.prjCode ?? "").trim();
    if (code) {
      const t = byCode.get(code.toUpperCase());
      return { index, coin: t ? coinOfCustomer(t.customerId) : null };
    }
    const found = byKey.get(customerKey((r.customerName ?? "").trim())) ?? [];
    return { index, coin: found.length === 1 ? coinOfCustomer(found[0]!.id) : null };
  });
}

export async function settlementCoins(caller: NeotmsCaller, input: SettlementCoins): Promise<ResponseData<{ rows: CoinRow[] } | string>> {
  if (!mayHandleSettlements(caller)) return FORBIDDEN;
  if (input.rows.length === 0) return ok({ rows: [] });
  const codes = [...new Set(input.rows.map((r) => (r.prjCode ?? "").trim().toUpperCase()).filter(Boolean))];
  const needCustomers = input.rows.some((r) => !(r.prjCode ?? "").trim() && (r.customerName ?? "").trim());
  return runDb("settlement coins", async () => {
    const [customers, targets, rates] = await Promise.all([
      needCustomers ? pgQuery(CustomersOps).then((r) => r.data) : Promise.resolve([]),
      codes.length ? pgQuery(TargetsOps(codes, false)).then((r) => r.data) : Promise.resolve([]),
      loadFxRates(),
    ]);
    return ok({ rows: judgeCoins(input.rows, targets, customers, rates) });
  });
}
