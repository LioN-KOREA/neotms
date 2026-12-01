// SPDX-License-Identifier: MIT
//
// 선결제 (팀장님 2026-11-30, db/018_prepayment.sql).
//
// 미리 받은 돈을 작업 매출(공급가 + 세액)로 소진해 나간다. 원화만.
//   * 소진은 저장하지 않는다 — `prepay_allocation` 뷰가 작업마다 충당액·부족액을 그때그때 계산한다
//     (먼저 연결한 작업부터, 잔액은 0 아래로 가지 않는다). 그래서 작업이 생기거나 바뀌면 목록·장부에 바로 반영된다.
//   * 프로젝트 입금 상태('선결제 정산'·'추가 정산 필요')는 DB 트리거가 맞춘다 (018 머리말).
//   * 읽기는 모든 직원 (작업 등록창의 [선결제 선택] 목록). 메뉴는 화면에서 PM 유저에게 숨긴다.
//   * 생성·수정·삭제는 영업·경영지원부·MICE·IMC·시스템관리자(속성 또는 역할)만.
//   * 연결된 작업이 있는 선결제는 지우지 못한다.

import * as v from "valibot";
import {
  param,
  pgExecute,
  pgQuery,
  readId,
  readMoney,
  readText,
  type SqlOps,
  type SqlRow,
} from "../../utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import {
  NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT,
  NEOTMS_USER_ATTRIBUTE_IMC,
  NEOTMS_USER_ATTRIBUTE_MICE,
  NEOTMS_USER_ATTRIBUTE_SALES_MANAGER,
  NEOTMS_USER_ATTRIBUTE_SUPERUSER,
} from "../../auth/NeotmsAuthorities.js";
import type { RequestData, ResponseData } from "../../reqres/RequestResponse.js";
import { codeExpression, type CodeMint } from "../NeotmsCodes.js";
import { badRequest, created, notFound, ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { DateSchema, IdSchema, MoneySchema } from "../neotms.schemas.js";

export const PREPAY_CODE: CodeMint = { prefix: "PRE_", sequence: "seq_prepay_code", width: 6 };

/** 생성·수정·삭제할 수 있는 소속 (팀장님 2026-11-30). */
const PREPAY_WRITER_ATTRIBUTES = [
  NEOTMS_USER_ATTRIBUTE_SALES_MANAGER,
  NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT,
  NEOTMS_USER_ATTRIBUTE_MICE,
  NEOTMS_USER_ATTRIBUTE_IMC,
  NEOTMS_USER_ATTRIBUTE_SUPERUSER,
] as const;
export const SYSADMIN_ROLE_CODE = "NEOTMS_SYSADMIN";

export const mayWritePrepayment = (
  caller: Pick<NeotmsCaller, "attributes" | "roleCode" | "isSuperuser">,
): boolean =>
  caller.isSuperuser ||
  caller.roleCode === SYSADMIN_ROLE_CODE ||
  PREPAY_WRITER_ATTRIBUTES.some((a) => caller.attributes.has(a));

const FORBIDDEN: ResponseData<string> = {
  status: 403,
  body: "선결제 생성·수정·삭제는 영업·경영지원부·MICE·IMC·관리자만 할 수 있습니다.",
};

const nullableText = (max: number) =>
  v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(max))));

/** 결제 방식 (db/019, 팀장님 2026-12-01). */
export const PAY_METHODS = ["세금계산서", "카드결제", "현금영수증"] as const;
const PayMethodSchema = v.optional(v.nullable(v.picklist(PAY_METHODS)));

export const PrepaymentCreateSchema = v.object({
  customerId: v.optional(v.nullable(IdSchema)),
  contactName: nullableText(200),
  prepayName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
  supplyAmount: MoneySchema,
  vatAmount: MoneySchema,
  paidDay: v.optional(v.nullable(DateSchema)),
  payMethod: PayMethodSchema,
  taxInvoiceDay: v.optional(v.nullable(DateSchema)),
  cashReceiptDay: v.optional(v.nullable(DateSchema)),
  memo: nullableText(5000),
});
export type PrepaymentCreate = v.InferOutput<typeof PrepaymentCreateSchema>;

export const PrepaymentUpdateSchema = v.object({
  customerId: v.optional(v.nullable(IdSchema)),
  contactName: nullableText(200),
  prepayName: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200))),
  supplyAmount: v.optional(MoneySchema),
  vatAmount: v.optional(MoneySchema),
  paidDay: v.optional(v.nullable(DateSchema)),
  payMethod: PayMethodSchema,
  taxInvoiceDay: v.optional(v.nullable(DateSchema)),
  cashReceiptDay: v.optional(v.nullable(DateSchema)),
  memo: nullableText(5000),
});
export type PrepaymentUpdate = v.InferOutput<typeof PrepaymentUpdateSchema>;

export type PrepaymentRow = {
  id: string;
  prepayCode: string;
  customerId: string | null;
  customerName: string | null;
  contactName: string | null;
  prepayName: string;
  supplyAmount: string;
  vatAmount: string;
  /** 합계 = 공급가 + 세액. */
  totalAmount: string;
  paidDay: string | null;
  payMethod: string | null;
  taxInvoiceDay: string | null;
  cashReceiptDay: string | null;
  memo: string | null;
  createdAt: string | null;
  /** 충당된 금액 합 (최대 합계). */
  usedAmount: string;
  /** 잔액이 모자라 추가 정산이 필요한 금액 합. */
  overAmount: string;
  /** 연결된 작업 수 ('취소'·금액 0 제외). */
  jobCount: number;
};

/** 장부 한 줄 — 연결된 작업 하나. */
export type PrepayLedgerRow = {
  jobId: string;
  jobCode: string | null;
  jobName: string | null;
  projectId: string;
  prjCode: string | null;
  prjName: string | null;
  linkedAt: string | null;
  supply: string | null;
  vat: string | null;
  total: string | null;
  allocated: string | null;
  shortfall: string | null;
  balanceAfter: string | null;
};

const PREPAY_SELECT = `
  SELECT pp.id, pp.prepay_code, pp.customer_id, c.cus_name AS customer_name, pp.contact_name, pp.prepay_name,
         pp.supply_amount, pp.vat_amount, pp.supply_amount + pp.vat_amount AS total_amount,
         to_char(pp.paid_day, 'YYYY-MM-DD') AS paid_day, pp.pay_method,
         to_char(pp.tax_invoice_day, 'YYYY-MM-DD') AS tax_invoice_day,
         to_char(pp.cash_receipt_day, 'YYYY-MM-DD') AS cash_receipt_day, pp.memo, pp.created_at,
         COALESCE(u.used, 0) AS used_amount, COALESCE(u.over_sum, 0) AS over_amount, COALESCE(u.cnt, 0) AS job_count
    FROM prepayment pp
    LEFT JOIN customer c ON c.id = pp.customer_id
    LEFT JOIN LATERAL (
      SELECT SUM(pa.allocated) AS used, SUM(pa.shortfall) AS over_sum,
             COUNT(*) FILTER (WHERE pa.job_total > 0) AS cnt
        FROM prepay_allocation pa WHERE pa.prepay_id = pp.id
    ) u ON true
   WHERE pp.deleted = false`;

const toPrepaymentRow = (r: SqlRow): PrepaymentRow => ({
  id: readId(r, "id") ?? "",
  prepayCode: readText(r, "prepay_code") ?? "",
  customerId: readId(r, "customer_id"),
  customerName: readText(r, "customer_name"),
  contactName: readText(r, "contact_name"),
  prepayName: readText(r, "prepay_name") ?? "",
  supplyAmount: readMoney(r, "supply_amount") ?? "0",
  vatAmount: readMoney(r, "vat_amount") ?? "0",
  totalAmount: readMoney(r, "total_amount") ?? "0",
  paidDay: readText(r, "paid_day"),
  payMethod: readText(r, "pay_method"),
  taxInvoiceDay: readText(r, "tax_invoice_day"),
  cashReceiptDay: readText(r, "cash_receipt_day"),
  memo: readText(r, "memo"),
  createdAt: readText(r, "created_at"),
  usedAmount: readMoney(r, "used_amount") ?? "0",
  overAmount: readMoney(r, "over_amount") ?? "0",
  jobCount: Number(r["job_count"] ?? 0),
});

export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export const PrepaymentListOps = (search: string): SqlOps<PrepaymentRow[]> => ({
  sql: `${PREPAY_SELECT}
     AND (CAST(:q AS text) IS NULL
          OR pp.prepay_code ILIKE :q OR pp.prepay_name ILIKE :q OR c.cus_name ILIKE :q OR pp.contact_name ILIKE :q)
   ORDER BY pp.id DESC
   LIMIT 1000`,
  parameters: [param("q", search ? `%${escapeLike(search)}%` : null)],
  mapper: (rows) => rows.map(toPrepaymentRow),
});

const PrepaymentGetOps = (id: string): SqlOps<PrepaymentRow | null> => ({
  sql: `${PREPAY_SELECT} AND pp.id = :id`,
  parameters: [param("id", id, "id")],
  mapper: (rows) => (rows[0] ? toPrepaymentRow(rows[0]) : null),
});

const PrepayLedgerOps = (id: string): SqlOps<PrepayLedgerRow[]> => ({
  sql: `
    SELECT pa.job_id, j.job_code, j.job_name, j.project_id, p.prj_code, p.prj_name, pa.prepay_linked_at,
           j.job_price_ksum, j.job_price_vat, pa.job_total, pa.allocated, pa.shortfall, pa.balance_after
      FROM prepay_allocation pa
      JOIN job j ON j.id = pa.job_id
      JOIN project p ON p.id = j.project_id
     WHERE pa.prepay_id = :id AND pa.job_total > 0
     ORDER BY pa.prepay_linked_at NULLS FIRST, pa.job_id`,
  parameters: [param("id", id, "id")],
  mapper: (rows) =>
    rows.map((r) => ({
      jobId: readId(r, "job_id") ?? "",
      jobCode: readText(r, "job_code"),
      jobName: readText(r, "job_name"),
      projectId: readId(r, "project_id") ?? "",
      prjCode: readText(r, "prj_code"),
      prjName: readText(r, "prj_name"),
      linkedAt: readText(r, "prepay_linked_at"),
      supply: readMoney(r, "job_price_ksum"),
      vat: readMoney(r, "job_price_vat"),
      total: readMoney(r, "job_total"),
      allocated: readMoney(r, "allocated"),
      shortfall: readMoney(r, "shortfall"),
      balanceAfter: readMoney(r, "balance_after"),
    })),
});

type ColKind = "id" | "text" | "money" | "date";
/** 쓸 수 있는 칸 — 키가 없으면 그대로, null 이면 비움. 열 이름은 이 상수에서만 온다. */
const COLUMNS: readonly (readonly [keyof PrepaymentCreate, string, ColKind])[] = [
  ["customerId", "customer_id", "id"],
  ["contactName", "contact_name", "text"],
  ["prepayName", "prepay_name", "text"],
  ["supplyAmount", "supply_amount", "money"],
  ["vatAmount", "vat_amount", "money"],
  ["paidDay", "paid_day", "date"],
  ["payMethod", "pay_method", "text"],
  ["taxInvoiceDay", "tax_invoice_day", "date"],
  ["cashReceiptDay", "cash_receipt_day", "date"],
  ["memo", "memo", "text"],
];

const cast = (kind: ColKind, name: string): string =>
  kind === "id"
    ? `CAST(:${name} AS bigint)`
    : kind === "money"
      ? `CAST(:${name} AS numeric)`
      : kind === "date"
        ? `CAST(:${name} AS date)`
        : `CAST(:${name} AS text)`;

const PrepaymentCreateOps = (input: PrepaymentCreate, ctx: WriteContext): SqlOps<string | null> => ({
  sql: `
    INSERT INTO prepayment (prepay_code, ${COLUMNS.map((c) => c[1]).join(", ")}, created_by, created_ip)
    VALUES (${codeExpression(PREPAY_CODE)}, ${COLUMNS.map((c) => cast(c[2], c[1])).join(", ")}, :actor, CAST(:ip AS inet))
    RETURNING id`,
  parameters: [
    ...COLUMNS.map(([key, col]) => param(col, input[key] ?? null)),
    param("actor", ctx.actor),
    param("ip", ctx.ip),
  ],
  mapper: (rows) => readId(rows[0] ?? {}, "id"),
});

const PrepaymentUpdateOps = (id: string, input: PrepaymentUpdate, ctx: WriteContext): SqlOps<string | null> => {
  const used = COLUMNS.filter(([key]) => input[key] !== undefined);
  const sets = [...used.map(([, col, kind]) => `${col} = ${cast(kind, col)}`), "updated_at = now()", "updated_by = :actor"];
  return {
    sql: `
      UPDATE prepayment
         SET ${sets.join(", ")}
       WHERE id = :id AND deleted = false
      RETURNING id`,
    parameters: [
      param("id", id, "id"),
      ...used.map(([key, col]) => param(col, input[key] ?? null)),
      param("actor", ctx.actor),
    ],
    mapper: (rows) => readId(rows[0] ?? {}, "id"),
  };
};

const PrepaymentDeleteOps = (id: string, ctx: WriteContext): SqlOps<{ deleted: boolean; linked: boolean }> => ({
  sql: `
    WITH linked AS (SELECT EXISTS (SELECT 1 FROM job WHERE prepay_id = :id AND deleted = false) AS v),
    del AS (
      UPDATE prepayment SET deleted = true, updated_at = now(), updated_by = :actor
       WHERE id = :id AND deleted = false AND NOT (SELECT v FROM linked)
      RETURNING id)
    SELECT (SELECT COUNT(*) FROM del) > 0 AS deleted, (SELECT v FROM linked) AS linked`,
  parameters: [param("id", id, "id"), param("actor", ctx.actor)],
  mapper: (rows) => ({ deleted: rows[0]?.["deleted"] === true, linked: rows[0]?.["linked"] === true }),
});

/* -------------------------------------------------------------------------- */

export async function listPrepayments(request: RequestData): Promise<ResponseData<PrepaymentRow[] | string>> {
  const search = (request.queryParams["q"] ?? "").trim().slice(0, 100);
  return runDb("list prepayments", async () => ok((await pgQuery(PrepaymentListOps(search))).data));
}

export async function getPrepayment(
  id: string,
): Promise<ResponseData<{ prepayment: PrepaymentRow; ledger: PrepayLedgerRow[] } | string>> {
  return runDb("get prepayment", async () => {
    const prepayment = (await pgQuery(PrepaymentGetOps(id))).data;
    if (!prepayment) return notFound("prepayment");
    const ledger = (await pgQuery(PrepayLedgerOps(id))).data;
    return ok({ prepayment, ledger });
  });
}

export async function createPrepayment(
  caller: NeotmsCaller,
  input: PrepaymentCreate,
  ctx: WriteContext,
): Promise<ResponseData<PrepaymentRow | string>> {
  if (!mayWritePrepayment(caller)) return FORBIDDEN;
  if (Number(input.supplyAmount) < 0 || Number(input.vatAmount) < 0) {
    return badRequest("금액은 0 이상이어야 합니다.");
  }
  return runDb("create prepayment", async () => {
    const id = (await pgExecute(PrepaymentCreateOps(input, ctx))).data;
    if (!id) return { status: 500, body: "The prepayment was not created" };
    const row = (await pgQuery(PrepaymentGetOps(id))).data;
    return row ? created(row) : notFound("prepayment");
  });
}

export async function updatePrepayment(
  caller: NeotmsCaller,
  id: string,
  input: PrepaymentUpdate,
  ctx: WriteContext,
): Promise<ResponseData<PrepaymentRow | string>> {
  if (!mayWritePrepayment(caller)) return FORBIDDEN;
  if (Object.keys(input).length === 0) return badRequest("No editable field was supplied");
  if (Number(input.supplyAmount ?? 0) < 0 || Number(input.vatAmount ?? 0) < 0) {
    return badRequest("금액은 0 이상이어야 합니다.");
  }
  return runDb("update prepayment", async () => {
    const done = (await pgExecute(PrepaymentUpdateOps(id, input, ctx))).data;
    if (!done) return notFound("prepayment");
    const row = (await pgQuery(PrepaymentGetOps(id))).data;
    return row ? ok(row) : notFound("prepayment");
  });
}

export async function deletePrepayment(
  caller: NeotmsCaller,
  id: string,
  ctx: WriteContext,
): Promise<ResponseData<{ id: string } | string>> {
  if (!mayWritePrepayment(caller)) return FORBIDDEN;
  return runDb("delete prepayment", async () => {
    const r = (await pgExecute(PrepaymentDeleteOps(id, ctx))).data;
    if (r.linked) {
      return {
        status: 409,
        body: "연결된 작업이 있는 선결제는 지울 수 없습니다. 작업의 선결제 연결을 먼저 풀어 주세요.",
      };
    }
    return r.deleted ? ok({ id }) : notFound("prepayment");
  });
}
