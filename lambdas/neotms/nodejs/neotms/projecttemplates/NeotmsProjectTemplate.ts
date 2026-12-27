// SPDX-License-Identifier: MIT
//
// 템플릿 프로젝트 (팀장님 2026-12-18, db/055_project_template.sql).
//
//   * GET    /api/v0/project-templates       — 목록 (PROJECT_TEMPLATE 권한)
//   * POST   /api/v0/project-templates       — 새 템플릿
//   * PATCH  /api/v0/project-templates/:id   — 고치기
//   * DELETE /api/v0/project-templates/:id   — 지우기 (표시만 — deleted)
//
// 이 API 는 **템플릿을 보관**만 한다. 프로젝트·세부작업·PO 를 만들고 PO 를 승인하는 일은 화면이 기존
// API(/projects, /jobs, /purchase-orders, /purchase-orders/:id/approval)를 차례로 불러 한다 — 그래야
// 만들 때마다 각 API 의 권한·검사가 그대로 적용되고, 한 줄이 실패해도 어디까지 됐는지 화면이 안다.
//
// 고객사·번역가·직원은 id 가 아니라 **이름 글자**로 보관한다 (db/055 머리말).

import { randomBytes } from "node:crypto";
import * as v from "valibot";
import { param, pgQuery, readBool, readId, readText, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";

const name = (max: number) => v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(max));
const optName = (max: number) => v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(max))), null);

/** PO 한 줄. unit·price 가 null 이면 화면이 기본값(단어)·'기본 조회'(번역가 단가표)로 채운다. */
export const TemplatePoLineSchema = v.object({
  translator: name(100),
  work: name(50),
  unit: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(50))), null),
  price: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.regex(/^\d{1,12}(\.\d{1,6})?$/, "단가는 숫자로 적어 주세요."))), null),
});
export type TemplatePoLine = v.InferOutput<typeof TemplatePoLineSchema>;

const ProjectTemplateFields = {
  label: name(100),
  group: v.picklist(["weekly", "extra"]),
  ordNo: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100000))),
  nameFmt: name(300),
  customerName: name(200),
  coinCode: name(10),
  cusMgrName: optName(100),
  fieldName: optName(100),
  taskType: name(50),
  srcLang: name(50),
  tgtLang: name(50),
  jobUnitPrice: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.regex(/^\d{1,12}(\.\d{1,6})?$/, "세부작업 단가는 숫자로 적어 주세요.")))),
  leadPmName: optName(100),
  salesName: optName(100),
  poLines: v.pipe(v.array(TemplatePoLineSchema), v.maxLength(100)),
  active: v.optional(v.boolean()),
};

export const ProjectTemplateCreateSchema = v.object(ProjectTemplateFields);
export type ProjectTemplateCreate = v.InferOutput<typeof ProjectTemplateCreateSchema>;
export const ProjectTemplatePatchSchema = v.partial(v.object(ProjectTemplateFields));
export type ProjectTemplatePatch = v.InferOutput<typeof ProjectTemplatePatchSchema>;

export interface ProjectTemplateRow {
  id: string;
  key: string;
  label: string;
  group: "weekly" | "extra";
  ordNo: number;
  nameFmt: string;
  customerName: string;
  coinCode: string;
  cusMgrName: string | null;
  fieldName: string | null;
  taskType: string;
  srcLang: string;
  tgtLang: string;
  jobUnitPrice: string | null;
  leadPmName: string | null;
  salesName: string | null;
  poLines: TemplatePoLine[];
  active: boolean;
}

/** numeric(18,6) 의 글자 '0.055000' → '0.055', '14000.000000' → '14000'. */
export const trimNumeric = (s: string | null): string | null => {
  if (s === null || s === undefined || s === "") return null;
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
};

const json = <T>(x: unknown, fallback: T): T => {
  if (x === null || x === undefined) return fallback;
  if (typeof x === "string") {
    try {
      return JSON.parse(x) as T;
    } catch {
      return fallback;
    }
  }
  return x as T;
};

const COLS = `id, tpl_key, tpl_label, tpl_group, ord_no, name_fmt, customer_name, coin_code, cus_mgr_name, field_name,
  task_type, src_lang, tgt_lang, job_unit_price::text AS job_unit_price, lead_pm_name, sales_name, po_lines, active`;

const toRow = (r: SqlRow): ProjectTemplateRow => ({
  id: readId(r, "id") ?? "",
  key: readText(r, "tpl_key") ?? "",
  label: readText(r, "tpl_label") ?? "",
  group: readText(r, "tpl_group") === "extra" ? "extra" : "weekly",
  ordNo: Number(r["ord_no"] ?? 0),
  nameFmt: readText(r, "name_fmt") ?? "",
  customerName: readText(r, "customer_name") ?? "",
  coinCode: readText(r, "coin_code") ?? "USD",
  cusMgrName: readText(r, "cus_mgr_name"),
  fieldName: readText(r, "field_name"),
  taskType: readText(r, "task_type") ?? "번역",
  srcLang: readText(r, "src_lang") ?? "영어",
  tgtLang: readText(r, "tgt_lang") ?? "한국어",
  jobUnitPrice: trimNumeric(readText(r, "job_unit_price")),
  leadPmName: readText(r, "lead_pm_name"),
  salesName: readText(r, "sales_name"),
  poLines: json<TemplatePoLine[]>(r["po_lines"], []).map((l) => ({
    translator: String(l.translator ?? ""),
    work: String(l.work ?? ""),
    unit: l.unit ? String(l.unit) : null,
    price: l.price ? String(l.price) : null,
  })),
  active: readBool(r, "active") ?? true,
});

const validId = (id: string) => /^\d{1,18}$/.test(id);

export async function listProjectTemplates(): Promise<ResponseData<{ items: ProjectTemplateRow[] } | string>> {
  return runDb("list project templates", async () => {
    const items = (
      await pgQuery({
        sql: `SELECT ${COLS} FROM project_template WHERE deleted = false ORDER BY tpl_group, ord_no, id`,
        parameters: [],
        mapper: (rows) => rows.map(toRow),
      })
    ).data;
    return ok({ items });
  });
}

export async function createProjectTemplate(
  caller: NeotmsCaller,
  input: ProjectTemplateCreate,
): Promise<ResponseData<ProjectTemplateRow | string>> {
  // 이름(tpl_key)은 화면에 보이지 않는 고유값 — 새 템플릿은 무작위로 만든다.
  const key = `custom-${randomBytes(6).toString("hex")}`;
  return runDb("create project template", async () => {
    const row = (
      await pgQuery({
        sql: `
          INSERT INTO project_template
            (tpl_key, tpl_label, tpl_group, ord_no, name_fmt, customer_name, coin_code, cus_mgr_name, field_name,
             task_type, src_lang, tgt_lang, job_unit_price, lead_pm_name, sales_name, po_lines, active, created_by)
          VALUES
            (:key, :label, :grp, COALESCE(:ord::int, (SELECT COALESCE(max(ord_no), 0) + 1 FROM project_template WHERE deleted = false)),
             :name_fmt, :customer, :coin, :cus_mgr, :field, :task, :src, :tgt, :job_price::numeric, :lead, :sales, :lines::jsonb, :active, :by)
          RETURNING ${COLS}`,
        parameters: [
          param("key", key),
          param("label", input.label),
          param("grp", input.group),
          param("ord", input.ordNo ?? null, "int"),
          param("name_fmt", input.nameFmt),
          param("customer", input.customerName),
          param("coin", input.coinCode),
          param("cus_mgr", input.cusMgrName ?? null),
          param("field", input.fieldName ?? null),
          param("task", input.taskType),
          param("src", input.srcLang),
          param("tgt", input.tgtLang),
          param("job_price", input.jobUnitPrice ?? null),
          param("lead", input.leadPmName ?? null),
          param("sales", input.salesName ?? null),
          param("lines", input.poLines, "json"),
          param("active", input.active ?? true, "bool"),
          param("by", caller.name || caller.mgrId),
        ],
        mapper: (rows) => (rows[0] ? toRow(rows[0]) : null),
      })
    ).data;
    return row ? ok(row) : { status: 500, body: "템플릿을 저장하지 못했습니다." };
  });
}

export async function patchProjectTemplate(
  caller: NeotmsCaller,
  id: string,
  input: ProjectTemplatePatch,
): Promise<ResponseData<ProjectTemplateRow | string>> {
  if (!validId(id)) return badRequest("템플릿을 알아볼 수 없습니다.");
  const has = (k: keyof ProjectTemplatePatch) => input[k] !== undefined;
  // 보낸 칸만 바꾼다. 칸마다 'has' 로 가려서, 빈 값(null)을 보내면 비우고 안 보내면 그대로 둔다.
  return runDb("patch project template", async () => {
    const row = (
      await pgQuery({
        sql: `
          UPDATE project_template SET
            tpl_label      = CASE WHEN :has_label THEN :label ELSE tpl_label END,
            tpl_group      = CASE WHEN :has_grp THEN :grp ELSE tpl_group END,
            ord_no         = CASE WHEN :has_ord THEN :ord::int ELSE ord_no END,
            name_fmt       = CASE WHEN :has_name_fmt THEN :name_fmt ELSE name_fmt END,
            customer_name  = CASE WHEN :has_customer THEN :customer ELSE customer_name END,
            coin_code      = CASE WHEN :has_coin THEN :coin ELSE coin_code END,
            cus_mgr_name   = CASE WHEN :has_cus_mgr THEN :cus_mgr ELSE cus_mgr_name END,
            field_name     = CASE WHEN :has_field THEN :field ELSE field_name END,
            task_type      = CASE WHEN :has_task THEN :task ELSE task_type END,
            src_lang       = CASE WHEN :has_src THEN :src ELSE src_lang END,
            tgt_lang       = CASE WHEN :has_tgt THEN :tgt ELSE tgt_lang END,
            job_unit_price = CASE WHEN :has_job_price THEN :job_price::numeric ELSE job_unit_price END,
            lead_pm_name   = CASE WHEN :has_lead THEN :lead ELSE lead_pm_name END,
            sales_name     = CASE WHEN :has_sales THEN :sales ELSE sales_name END,
            po_lines       = CASE WHEN :has_lines THEN :lines::jsonb ELSE po_lines END,
            active         = CASE WHEN :has_active THEN :active ELSE active END,
            updated_at     = now(),
            updated_by     = :by
          WHERE id = :id AND deleted = false
          RETURNING ${COLS}`,
        parameters: [
          param("id", id, "id"),
          param("has_label", has("label"), "bool"), param("label", input.label ?? null),
          param("has_grp", has("group"), "bool"), param("grp", input.group ?? null),
          param("has_ord", has("ordNo"), "bool"), param("ord", input.ordNo ?? null, "int"),
          param("has_name_fmt", has("nameFmt"), "bool"), param("name_fmt", input.nameFmt ?? null),
          param("has_customer", has("customerName"), "bool"), param("customer", input.customerName ?? null),
          param("has_coin", has("coinCode"), "bool"), param("coin", input.coinCode ?? null),
          param("has_cus_mgr", has("cusMgrName"), "bool"), param("cus_mgr", input.cusMgrName ?? null),
          param("has_field", has("fieldName"), "bool"), param("field", input.fieldName ?? null),
          param("has_task", has("taskType"), "bool"), param("task", input.taskType ?? null),
          param("has_src", has("srcLang"), "bool"), param("src", input.srcLang ?? null),
          param("has_tgt", has("tgtLang"), "bool"), param("tgt", input.tgtLang ?? null),
          param("has_job_price", has("jobUnitPrice"), "bool"), param("job_price", input.jobUnitPrice ?? null),
          param("has_lead", has("leadPmName"), "bool"), param("lead", input.leadPmName ?? null),
          param("has_sales", has("salesName"), "bool"), param("sales", input.salesName ?? null),
          param("has_lines", has("poLines"), "bool"), param("lines", input.poLines ?? [], "json"),
          param("has_active", has("active"), "bool"), param("active", input.active ?? true, "bool"),
          param("by", caller.name || caller.mgrId),
        ],
        mapper: (rows) => (rows[0] ? toRow(rows[0]) : null),
      })
    ).data;
    return row ? ok(row) : notFound("project template");
  });
}

export async function deleteProjectTemplate(caller: NeotmsCaller, id: string): Promise<ResponseData<{ id: string } | string>> {
  if (!validId(id)) return badRequest("템플릿을 알아볼 수 없습니다.");
  return runDb("delete project template", async () => {
    const n = (
      await pgQuery({
        sql: `UPDATE project_template SET deleted = true, updated_at = now(), updated_by = :by WHERE id = :id AND deleted = false RETURNING id`,
        parameters: [param("id", id, "id"), param("by", caller.name || caller.mgrId)],
        mapper: (rows) => rows.length,
      })
    ).data;
    return n > 0 ? ok({ id }) : notFound("project template");
  });
}
