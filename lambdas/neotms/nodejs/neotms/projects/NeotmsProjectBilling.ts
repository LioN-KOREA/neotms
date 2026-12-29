// SPDX-License-Identifier: MIT
//
// 프로젝트 청구·정산 (팀장님 2026-12-04, db/026_project_billing.sql).
//
// 프로젝트 등록·수정 창의 [청구·정산] 탭이 읽고 쓴다 — 실제로 발행·정산된 것을 적는 곳 (청구 '요청' 은 NeotmsBillingRequest).
// 한 프로젝트의 청구 줄·정산 줄을 통째로 바꾼다 (화면이 늘 전체 목록을 보낸다, 요청에서 온 줄은 requestId 를 함께).
// 저장한 뒤 neotms_billing_sync_project 를 부르지만, db/046 (2026-12-15) 부터 작업 진행상태는 바꾸지 않는다.
// 청구상태·정산상태는 저장하지 않고 읽을 때 계산한다 (db/027).
//   * 금액은 공급가(원화). NULL = 전액 (일부 청구·정산이 아닌 줄).
//   * 읽기: 프로젝트 읽기 권한.   * 쓰기: '청구·정산 등록' 권한 (라우트에서 건다, 팀장님 2026-12-29).

import * as v from "valibot";
import { pgExecute, pgQuery, pgTransaction } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { notFound, ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { DateSchema, IdSchema, MoneySchema } from "../neotms.schemas.js";
import { ProjectRequestsOps } from "./NeotmsBillingRequest.dbops.js";
import {
  BillingClearOps,
  BillingGetOps,
  BillingInsertOps,
  BillingSyncOps,
  OldBillingLine,
  OldLinesOps,
  ProjectBilling,
  ProjectExistsOps,
} from "./NeotmsProjectBilling.dbops.js";

export const BILL_METHODS = ["세금계산서", "나라빌", "현금영수증"] as const;
export const SETTLE_METHODS = ["카드결제", "계좌송금"] as const;

/** 정산 줄 첨부 (db/030) — 키는 billing/<project id>/ 아래만 받는다 (저장할 때 다시 거른다). */
const FileSchema = v.object({
  key: v.pipe(v.string(), v.startsWith("billing/"), v.maxLength(600)),
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  type: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(200)))),
  size: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0)))),
});
const LineSchema = v.variant("kind", [
  v.object({
    kind: v.literal("bill"),
    method: v.picklist(BILL_METHODS),
    day: v.optional(v.nullable(DateSchema)),
    amount: v.optional(v.nullable(MoneySchema)),
    requestId: v.optional(v.nullable(IdSchema)),
  }),
  v.object({
    kind: v.literal("settle"),
    method: v.picklist(SETTLE_METHODS),
    day: v.optional(v.nullable(DateSchema)),
    amount: v.optional(v.nullable(MoneySchema)),
    requestId: v.optional(v.nullable(IdSchema)),
    files: v.optional(v.pipe(v.array(FileSchema), v.maxLength(20)), []),
  }),
]);

/**
 * 프로젝트 청구·정산 줄은 저장할 때 통째로 다시 쓴다 — 유형·방식·날짜·공급가가 그대로인 줄은 옛 줄의 부가세 포함 정산액·등록 시각·등록자를
 * 그대로 잇는다 (정산 등록 내역 탭이 바뀌지 않게, 팀장님 2026-12-15). 같은 줄이 여럿이면 위에서부터 하나씩. 순수 함수 (시험용).
 */
export function carryOverMeta(
  old: readonly OldBillingLine[],
  lines: readonly { kind: string; method: string; day?: string | null; amount?: string | null }[],
): ({ amountVat: string | null; createdAt: string | null; createdBy: string | null } | null)[] {
  const used = new Set<number>();
  const same = (a: string | null | undefined, b: string | null | undefined) =>
    a === null || a === undefined || a === "" ? b === null || b === undefined || b === "" : b !== null && b !== undefined && b !== "" && Number(a) === Number(b);
  return lines.map((l) => {
    const i = old.findIndex(
      (o, k) => !used.has(k) && o.kind === l.kind && o.method === l.method && (o.day ?? null) === (l.day ?? null) && same(o.amount, l.amount),
    );
    if (i < 0) return null;
    used.add(i);
    const o = old[i]!;
    return { amountVat: o.amountVat, createdAt: o.createdAt, createdBy: o.createdBy };
  });
}


/** 줄의 정렬 순서 — 청구·정산 각각 0 부터. */
export function lineSorts(lines: readonly { kind: string }[]): number[] {
  const seen: Record<string, number> = {};
  return lines.map((l) => {
    const n = seen[l.kind] ?? 0;
    seen[l.kind] = n + 1;
    return n;
  });
}

/* -------------------------------------------------------------------------- */

export async function getProjectBilling(projectId: string): Promise<ResponseData<ProjectBilling | string>> {
  return runDb("get project billing", async () => {
    const row = (await pgQuery(BillingGetOps(projectId))).data;
    return row ? ok({ ...row, requests: (await pgQuery(ProjectRequestsOps(projectId))).data }) : notFound("project");
  });
}

export async function saveProjectBilling(
  projectId: string,
  input: BillingSave,
  ctx: WriteContext,
): Promise<ResponseData<ProjectBilling | string>> {
  return runDb("save project billing", async () => {
    const found = await pgTransaction(async (client) => {
      if (!(await pgQuery(ProjectExistsOps(projectId), client)).data) return false;
      const old = (await pgQuery(OldLinesOps(projectId), client)).data;
      const metas = carryOverMeta(old, input.lines);
      await pgExecute(BillingClearOps(projectId), client);
      const sorts = lineSorts(input.lines);
      for (const [i, line] of input.lines.entries()) {
        await pgExecute(BillingInsertOps(projectId, line, sorts[i] ?? 0, ctx, metas[i] ?? null), client);
      }
      await pgQuery(BillingSyncOps(projectId, ctx), client);
      return true;
    });
    if (!found) return notFound("project");
    const row = (await pgQuery(BillingGetOps(projectId))).data;
    return row ? ok({ ...row, requests: (await pgQuery(ProjectRequestsOps(projectId))).data }) : notFound("project");
  });
}

export const BillingSaveSchema = v.object({
  lines: v.pipe(v.array(LineSchema), v.maxLength(50)),
});

export type BillingSave = v.InferOutput<typeof BillingSaveSchema>;
