// SPDX-License-Identifier: MIT
//
// 템플릿 프로젝트 SQL (db/055_project_template.sql).

import { param, readBool, readId, readText, type SqlOps, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { trimNumeric } from "./NeotmsProjectTemplate.js";
import type {
  ProjectTemplateCreate,
  ProjectTemplatePatch,
  ProjectTemplateRow,
  TemplatePoLine,
} from "./NeotmsProjectTemplate.js";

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

export const COLS = `id, tpl_key, tpl_label, tpl_group, ord_no, name_fmt, customer_name, coin_code, cus_mgr_name, field_name,
  task_type, src_lang, tgt_lang, job_unit_price::text AS job_unit_price, lead_pm_name, sales_name, po_lines, active`;

export const toRow = (r: SqlRow): ProjectTemplateRow => ({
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

/** 살아 있는 템플릿 전부 — 화면이 묶음·순서대로 보여 준다. */
export const ProjectTemplateListOps = (): SqlOps<ProjectTemplateRow[]> => ({
  sql: `SELECT ${COLS} FROM project_template WHERE deleted = false ORDER BY tpl_group, ord_no, id`,
  parameters: [],
  mapper: (rows) => rows.map(toRow),
});

/**
 * 새 템플릿. `tpl_key` 는 부르는 쪽이 만든다 (화면에 안 보이는 고유값).
 *
 * 순서를 안 주면 맨 뒤로 — COALESCE 안의 SELECT 가 지금 제일 큰 순서 + 1 을 집는다.
 */
export const ProjectTemplateInsertOps = (
  key: string,
  input: ProjectTemplateCreate,
  actor: string,
): SqlOps<ProjectTemplateRow | null> => ({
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
    param("by", actor),
  ],
  mapper: (rows) => (rows[0] ? toRow(rows[0]) : null),
});

/**
 * 보낸 칸만 바꾼다.
 *
 * 칸마다 `:has_*` 로 가린다 — 빈 값(null)을 보내면 비우고, 아예 안 보내면 그대로 둔다. 그 둘은
 * JSON 에서 구별되지 않으므로, 부르는 쪽이 `has` 로 알려 주어야 한다.
 */
export const ProjectTemplateUpdateOps = (
  id: string,
  input: ProjectTemplatePatch,
  has: (k: keyof ProjectTemplatePatch) => boolean,
  actor: string,
): SqlOps<ProjectTemplateRow | null> => ({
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
    param("by", actor),
  ],
  mapper: (rows) => (rows[0] ? toRow(rows[0]) : null),
});

/** 표시만 지운다. 바꾼 줄 수 — 0 이면 없거나 이미 지워진 것. */
export const ProjectTemplateDeleteOps = (id: string, actor: string): SqlOps<number> => ({
  sql: `UPDATE project_template SET deleted = true, updated_at = now(), updated_by = :by WHERE id = :id AND deleted = false RETURNING id`,
  parameters: [param("id", id, "id"), param("by", actor)],
  mapper: (rows) => rows.length,
});
