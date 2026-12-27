// SPDX-License-Identifier: MIT
//
// 프로젝트 청구·정산 (팀장님 2026-12-04, db/026_project_billing.sql).
//
// 프로젝트 등록·수정 창의 [청구·정산] 탭이 읽고 쓴다 — 실제로 발행·정산된 것을 적는 곳 (청구 '요청' 은 NeotmsBillingRequest).
// 한 프로젝트의 청구 줄·정산 줄을 통째로 바꾼다 (화면이 늘 전체 목록을 보낸다, 요청에서 온 줄은 requestId 를 함께).
// 저장한 뒤 neotms_billing_sync_project 를 부르지만, db/046 (2026-12-15) 부터 작업 진행상태는 바꾸지 않는다.
// 청구상태·정산상태는 저장하지 않고 읽을 때 계산한다 (db/027).
//   * 금액은 공급가(원화). NULL = 전액 (일부 청구·정산이 아닌 줄).
//   * 읽기: 프로젝트 읽기 권한.   * 쓰기: 프로젝트 수정 권한 (라우트에서 건다).

import * as v from "valibot";
import { param, pgExecute, pgQuery, pgTransaction, readMoney, readText, type SqlOps } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { notFound, ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { DateSchema, IdSchema, MoneySchema } from "../neotms.schemas.js";
import { ProjectRequestsOps, type BillingRequestRow } from "./NeotmsBillingRequest.js";

export const BILL_METHODS = ["세금계산서", "나라빌", "현금영수증"] as const;
export const SETTLE_METHODS = ["카드결제", "계좌송금"] as const;

/** 정산 줄 첨부 (db/030) — 키는 billing/<project id>/ 아래만 받는다 (저장할 때 다시 거른다). */
const FileSchema = v.object({
  key: v.pipe(v.string(), v.startsWith("billing/"), v.maxLength(600)),
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  type: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(200)))),
  size: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0)))),
});
export type BillingFile = { key: string; name: string; type: string | null; size: number | null };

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

export const BillingSaveSchema = v.object({
  lines: v.pipe(v.array(LineSchema), v.maxLength(50)),
});
export type BillingSave = v.InferOutput<typeof BillingSaveSchema>;

/** requestId — 청구요청 처리로 생긴 줄 (db/027). 탭에서 저장해도 그대로 이어진다. */
export type BillingLine = { kind: "bill" | "settle"; method: string; day: string | null; amount: string | null; requestId?: string | null; files?: BillingFile[] };
export type ProjectBilling = {
  projectId: string;
  prjState: string | null;
  /** 매출액 — 작업 공급가 합 (원화, 취소 제외). */
  salesTotal: string;
  /** 선결제로 소진된 금액 (공급가 기준). */
  prepayCovered: string;
  billLeft: string;
  settleLeft: string;
  lines: BillingLine[];
  /** 청구 요청 합 (반려 제외, db/027). */
  requested: string;
  /** 작업 세액 합 — 청구 요청 창의 부가세 어림 (청구액 × 세액/공급가). */
  salesVat: string;
  /** 청구상태·정산상태 (db/027). null = 미청구·미정산. */
  billState: string | null;
  settleState: string | null;
  /** 이 프로젝트의 청구 요청 (오래된 것부터). */
  requests: BillingRequestRow[];
};

export const BillingGetOps = (projectId: string): SqlOps<ProjectBilling | null> => ({
  sql: `
    SELECT p.id::text AS project_id, p.prj_state,
           neotms_project_sales_total(p.id) AS sales_total,
           neotms_project_prepay_covered(p.id) AS prepay_covered,
           neotms_project_billing_balance(p.id, 'bill') AS bill_left,
           neotms_project_billing_balance(p.id, 'settle') AS settle_left,
           neotms_project_requested(p.id) AS requested,
           neotms_project_sales_vat(p.id) AS sales_vat,
           neotms_project_bill_state(p.id) AS bill_state, neotms_project_settle_state(p.id) AS settle_state,
           COALESCE((SELECT json_agg(json_build_object('kind', b.kind, 'method', b.method, 'day', b.day, 'amount', b.amount, 'request_id', b.request_id::text, 'files', b.files)
                                     ORDER BY b.kind, b.sort, b.id)
                       FROM project_billing b WHERE b.project_id = p.id), '[]'::json) AS lines
      FROM project p
     WHERE p.id = :project_id AND p.deleted = false`,
  parameters: [param("project_id", projectId, "id")],
  mapper: (rows) => {
    const r = rows[0];
    if (!r) return null;
    const raw = r["lines"];
    const list = (typeof raw === "string" ? JSON.parse(raw) : raw ?? []) as { kind: string; method: string; day: unknown; amount: unknown; request_id?: string | null; files?: BillingFile[] | null }[];
    return {
      projectId: readText(r, "project_id") ?? projectId,
      prjState: readText(r, "prj_state"),
      salesTotal: readMoney(r, "sales_total") ?? "0",
      prepayCovered: readMoney(r, "prepay_covered") ?? "0",
      billLeft: readMoney(r, "bill_left") ?? "0",
      settleLeft: readMoney(r, "settle_left") ?? "0",
      requested: readMoney(r, "requested") ?? "0",
      salesVat: readMoney(r, "sales_vat") ?? "0",
      billState: readText(r, "bill_state"),
      settleState: readText(r, "settle_state"),
      requests: [],
      lines: list.map((l) => ({
        kind: l.kind === "settle" ? "settle" : "bill",
        method: l.method,
        day: l.day === null || l.day === undefined ? null : String(l.day).slice(0, 10),
        amount: l.amount === null || l.amount === undefined ? null : String(l.amount),
        requestId: l.request_id ?? null,
        files: Array.isArray(l.files) ? l.files : [],
      })),
    };
  },
});

const BillingClearOps = (projectId: string): SqlOps<null> => ({
  sql: `DELETE FROM project_billing WHERE project_id = :project_id`,
  parameters: [param("project_id", projectId, "id")],
  mapper: () => null,
});

/** 저장 전에 있던 줄 — 바뀌지 않은 줄의 부가세 포함 정산액(db/044)·처음 등록 시각·등록자를 이어 붙이려고. */
export type OldBillingLine = { kind: string; method: string; day: string | null; amount: string | null; amountVat: string | null; createdAt: string | null; createdBy: string | null };

const OldLinesOps = (projectId: string): SqlOps<OldBillingLine[]> => ({
  sql: `SELECT kind, method, day::text AS day, amount::text AS amount, amount_vat::text AS amount_vat, created_at, created_by
          FROM project_billing WHERE project_id = :project_id ORDER BY kind, sort, id`,
  parameters: [param("project_id", projectId, "id")],
  mapper: (rows) =>
    rows.map((r) => ({
      kind: String(r["kind"]),
      method: String(r["method"]),
      day: readText(r, "day"),
      amount: readText(r, "amount"),
      amountVat: readText(r, "amount_vat"),
      createdAt: r["created_at"] instanceof Date ? r["created_at"].toISOString() : readText(r, "created_at"),
      createdBy: readText(r, "created_by"),
    })),
});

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

const BillingInsertOps = (
  projectId: string,
  line: BillingSave["lines"][number],
  sort: number,
  ctx: WriteContext,
  meta: { amountVat: string | null; createdAt: string | null; createdBy: string | null } | null = null,
): SqlOps<null> => ({
  sql: `
    INSERT INTO project_billing (project_id, kind, method, day, amount, amount_vat, sort, created_at, created_by, request_id, files)
    VALUES (:project_id, :kind, :method, :day, :amount, :amount_vat, :sort, COALESCE(:created_at::timestamptz, now()), :actor,
            (SELECT id FROM billing_request WHERE id = :request_id AND project_id = :project_id), :files)`,
  parameters: [
    param("project_id", projectId, "id"),
    param("kind", line.kind),
    param("method", line.method),
    param("day", line.day ?? null, "date"),
    param("amount", line.amount ?? null, "money"),
    param("amount_vat", meta?.amountVat ?? null, "money"),
    param("sort", sort, "int"),
    param("created_at", meta?.createdAt ?? null),
    param("actor", meta?.createdBy ?? ctx.actor),
    param("request_id", line.requestId ?? null, "id"),
    param("files", ownFiles(projectId, "files" in line ? line.files : []), "json"),
  ],
  mapper: () => null,
});

const BillingSyncOps = (projectId: string, ctx: WriteContext): SqlOps<null> => ({
  sql: `SELECT neotms_billing_sync_project(:project_id, :actor)`,
  parameters: [param("project_id", projectId, "id"), param("actor", ctx.actor)],
  mapper: () => null,
});

const ProjectExistsOps = (projectId: string): SqlOps<boolean> => ({
  sql: `SELECT 1 FROM project WHERE id = :project_id AND deleted = false FOR UPDATE`,
  parameters: [param("project_id", projectId, "id")],
  mapper: (rows) => rows.length > 0,
});

/** 이 프로젝트 폴더(billing/<id>/) 의 파일만 — 다른 프로젝트 파일 키를 끼워 넣지 못하게. 순수 함수 (시험용). */
export function ownFiles(projectId: string, files: readonly { key: string; name: string; type?: string | null; size?: number | null }[] | undefined): BillingFile[] {
  const prefix = `billing/${projectId}/`;
  return (files ?? [])
    .filter((f) => f.key.startsWith(prefix) && !f.key.includes(".."))
    .map((f) => ({ key: f.key, name: f.name, type: f.type ?? null, size: f.size ?? null }));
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
