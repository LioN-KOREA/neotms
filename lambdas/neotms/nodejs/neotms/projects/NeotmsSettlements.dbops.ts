// SPDX-License-Identifier: MIT
//
// 정산 SQL.

import type { CarryInput, CarryUpdate, SettlementBulk } from "./NeotmsSettlements.js";
import { type SqlOps, type SqlRow, param, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { PROJECT_STATE_CANCELLED } from "../NeotmsProjectStates.js";
import { type CustomerIn, type FxCustomer, type FxProject, type LedgerIn, type LineIn, type ProjectIn } from "./customerSettlementModel.js";

/** 검색 항목 (팀장님 2026-12-15) — 거래처명 · 메모 · 등록자 중 하나. */
export type CarryField = "customer" | "memo" | "by";

export const num = (x: unknown): number => (x === null || x === undefined ? 0 : Number(x));

export const numOrNull = (x: unknown): number | null => (x === null || x === undefined ? null : Number(x));

/** date 칸 → 'YYYY-MM-DD'. 서버는 글자로 받지만(PostgresUtils 형 변환), Date 로 오면 그 시각대의 날짜 그대로(하루 밀림 없게). */
export const dayOf = (x: unknown): string | null => {
  if (x === null || x === undefined) return null;
  if (x instanceof Date) return `${String(x.getFullYear())}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  return String(x).slice(0, 10);
};

/* 해외 업체 (팀장님 2026-12-15, db/045) — 업체 통화가 KRW 가 아니면 해외. cid 를 주면 그 업체만. */
export const FOREIGN = `c.cus_coin IS NOT NULL AND btrim(c.cus_coin) <> '' AND upper(c.cus_coin) <> 'KRW'`;

export type EntryFilter = { from: string | null; to: string | null; type: string | null; q: string };

export type CarryFilter = { from: string | null; to: string | null; q: string; field?: CarryField };

export type Target = { id: string; prjCode: string; prjName: string | null; left: number; supply: number; vat: number; customerId?: string | null };

/** fx = 해외 업체 줄: 원화로 바꾼 정산액·그 통화 금액·통화 (db/045). */
export type FxSave = { krw: string; fx: string; coin: string } | null;

export type SuggestCandidate = { id: string; customerId: string; prjCode: string; prjName: string | null; left: number; supply: number; vat: number };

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

export const NextSortOps = (projectId: string): SqlOps<number> => ({
  sql: `SELECT COALESCE(MAX(sort) + 1, 0) AS n FROM project_billing WHERE project_id = :pid AND kind = 'settle'`,
  parameters: [param("pid", projectId, "id")],
  mapper: (rows) => num(rows[0]?.["n"]),
});

export const InsertSettleOps = (projectId: string, row: SettlementBulk["rows"][number], supply: string, sort: number, ctx: WriteContext, fx: FxSave = null): SqlOps<null> => ({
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

export const InsertLedgerSettleOps = (customerId: string, row: SettlementBulk["rows"][number], ctx: WriteContext, fx: FxSave = null): SqlOps<null> => ({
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

export const SyncOps = (projectId: string, ctx: WriteContext): SqlOps<null> => ({
  sql: `SELECT neotms_billing_sync_project(:pid, :actor)`,
  parameters: [param("pid", projectId, "id"), param("actor", ctx.actor)],
  mapper: () => null,
});

export const SuggestCandidatesOps = (customerIds: string[]): SqlOps<SuggestCandidate[]> => ({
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

/** 이월금 한 줄을 표시만 지운다. 지웠으면 true — 없거나 이미 지워졌으면 false. */
export const CarrySoftDeleteOps = (id: string, ctx: WriteContext): SqlOps<boolean> => ({
  sql: `UPDATE customer_ledger SET deleted = true, deleted_at = now(), deleted_by = :actor WHERE id = :id AND deleted = false RETURNING id`,
  parameters: [param("id", id, "id"), param("actor", ctx.actor)],
  mapper: (rows) => rows.length > 0,
});

/**
 * 정산 줄 하나를 진짜로 지운다 (표시만이 아니라). 지운 줄의 프로젝트 id — 없으면 null.
 *
 * 부르는 쪽이 그 id 로 `SyncOps` 를 돌려 프로젝트의 정산 상태를 다시 셈한다.
 */
export const SettlementEntryDeleteOps = (id: string): SqlOps<string | null> => ({
  sql: `DELETE FROM project_billing WHERE id = :id AND kind = 'settle' RETURNING project_id`,
  parameters: [param("id", id, "id")],
  mapper: (rows) => (rows[0] ? String(rows[0]["project_id"]) : null),
});

/**
 * 이월금 한 줄 등록. 만든 id — 업체가 없으면 null.
 *
 * `SELECT ... FROM customer c WHERE c.id = :cid` 로 넣는다: 없는 업체면 넣을 줄이 없으므로,
 * 따로 있는지 확인하지 않고도 "없는 업체" 가 null 로 돌아온다.
 */
export const CarryInsertOps = (
  input: CarryInput,
  krwAmount: string,
  fxAmount: string | null,
  coin: string | null,
  ctx: WriteContext,
): SqlOps<string | null> => ({
  sql: `INSERT INTO customer_ledger (customer_id, kind, method, day, amount_vat, amount_fx, coin_code, memo, created_by)
        SELECT c.id, 'carry', NULL, (now() AT TIME ZONE 'Asia/Seoul')::date, :amount, :fx, :coin, :memo, :actor FROM customer c WHERE c.id = :cid
        RETURNING id`,
  parameters: [
    param("cid", input.customerId, "id"),
    param("amount", krwAmount, "money"),
    param("fx", fxAmount, "money"),
    param("coin", coin),
    param("memo", input.memo || null),
    param("actor", ctx.actor),
  ],
  mapper: (rows) => (rows[0] ? String(rows[0]["id"]) : null),
});

/** 고칠 이월금 줄을 잠그고 읽는다 (FOR UPDATE) — 환율을 되계산해야 하므로 원본 행 그대로. */
export const CarryForUpdateOps = (id: string): SqlOps<SqlRow | null> => ({
  sql: `SELECT id, created_by, amount_vat, amount_fx FROM customer_ledger WHERE id = :id AND kind = 'carry' AND deleted = false FOR UPDATE`,
  parameters: [param("id", id, "id")],
  mapper: (rows) => rows[0] ?? null,
});

/** 이월금 금액·메모를 고친다. 원화는 늘, 외화는 환율이 있던 줄만. */
export const CarryUpdateOps = (
  id: string,
  krw: number,
  fxAmount: string | null,
  input: CarryUpdate,
  ctx: WriteContext,
): SqlOps<null> => ({
  sql: `UPDATE customer_ledger SET amount_vat = :krw, amount_fx = :fx, memo = :memo, updated_at = now(), updated_by = :actor WHERE id = :id`,
  parameters: [
    param("id", id, "id"),
    param("krw", String(krw), "money"),
    param("fx", fxAmount, "money"),
    param("memo", input.memo || null),
    param("actor", ctx.actor),
  ],
  mapper: () => null,
});
