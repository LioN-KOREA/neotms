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
import { pgExecute, pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import { NEOTMS_PERMISSION_PREPAYMENT_WRITE } from "../../auth/NeotmsAuthorities.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, created, notFound, ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { DateSchema, IdSchema, MoneySchema } from "../neotms.schemas.js";
import {
  PrepayLedgerOps,
  PrepayLedgerRow,
  PrepaymentCreateOps,
  PrepaymentDeleteOps,
  PrepaymentGetOps,
  PrepaymentListOps,
  PrepaymentRow,
  PrepaymentUpdateOps,
} from "./NeotmsPrepayment.dbops.js";

export const SYSADMIN_ROLE_CODE = "NEOTMS_SYSADMIN";

/** 생성·수정·삭제 — 선결제 세부 권한 '등록·수정·삭제'와 관리자 (팀장님 2026-12-17, db/050 — 예전: 영업·경영지원부·MICE·IMC·관리자 속성). */
export const mayWritePrepayment = (caller: Pick<NeotmsCaller, "permissions" | "roleCode" | "isSuperuser">): boolean =>
  caller.isSuperuser || caller.roleCode === SYSADMIN_ROLE_CODE || caller.permissions.has(NEOTMS_PERMISSION_PREPAYMENT_WRITE);

const FORBIDDEN: ResponseData<string> = {
  status: 403,
  body: "선결제 생성·수정·삭제 권한이 없습니다. 시스템관리자에게 역할 관리에서 선결제 > 등록·수정·삭제 권한을 받아 주세요.",
};

const nullableText = (max: number) =>
  v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(max))));

/** 결제 방식 (db/019, 팀장님 2026-12-01). */
export const PAY_METHODS = ["세금계산서", "카드결제", "현금영수증"] as const;
const PayMethodSchema = v.optional(v.nullable(v.picklist(PAY_METHODS)));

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

export type ColKind = "id" | "text" | "money" | "date";

export type PrepaymentCreate = v.InferOutput<typeof PrepaymentCreateSchema>;

export type PrepaymentUpdate = v.InferOutput<typeof PrepaymentUpdateSchema>;
