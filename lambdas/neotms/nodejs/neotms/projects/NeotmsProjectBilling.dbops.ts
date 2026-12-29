// SPDX-License-Identifier: MIT
//
// 프로젝트 청구 SQL.

import type { BillingRequestRow } from "./NeotmsBillingRequest.dbops.js";
import type { BillingSave } from "./NeotmsProjectBilling.js";
import { type SqlOps, param, readMoney, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { WriteContext } from "../NeotmsWrite.js";

/** requestId — 청구요청 처리로 생긴 줄 (db/027). 탭에서 저장해도 그대로 이어진다. */
export type BillingLine = { kind: "bill" | "settle"; method: string; day: string | null; amount: string | null; requestId?: string | null; files?: BillingFile[] };

export type BillingFile = { key: string; name: string; type: string | null; size: number | null };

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

/** 저장 전에 있던 줄 — 바뀌지 않은 줄의 부가세 포함 정산액(db/044)·처음 등록 시각·등록자를 이어 붙이려고. */
export type OldBillingLine = { kind: string; method: string; day: string | null; amount: string | null; amountVat: string | null; createdAt: string | null; createdBy: string | null };

/** 이 프로젝트 폴더(billing/<id>/) 의 파일만 — 다른 프로젝트 파일 키를 끼워 넣지 못하게. 순수 함수 (시험용). */
export function ownFiles(projectId: string, files: readonly { key: string; name: string; type?: string | null; size?: number | null }[] | undefined): BillingFile[] {
  const prefix = `billing/${projectId}/`;
  return (files ?? [])
    .filter((f) => f.key.startsWith(prefix) && !f.key.includes(".."))
    .map((f) => ({ key: f.key, name: f.name, type: f.type ?? null, size: f.size ?? null }));
}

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

export const BillingClearOps = (projectId: string): SqlOps<null> => ({
  sql: `DELETE FROM project_billing WHERE project_id = :project_id`,
  parameters: [param("project_id", projectId, "id")],
  mapper: () => null,
});

export const OldLinesOps = (projectId: string): SqlOps<OldBillingLine[]> => ({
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

export const BillingInsertOps = (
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

export const BillingSyncOps = (projectId: string, ctx: WriteContext): SqlOps<null> => ({
  sql: `SELECT neotms_billing_sync_project(:project_id, :actor)`,
  parameters: [param("project_id", projectId, "id"), param("actor", ctx.actor)],
  mapper: () => null,
});

export const ProjectExistsOps = (projectId: string): SqlOps<boolean> => ({
  sql: `SELECT 1 FROM project WHERE id = :project_id AND deleted = false FOR UPDATE`,
  parameters: [param("project_id", projectId, "id")],
  mapper: (rows) => rows.length > 0,
});
