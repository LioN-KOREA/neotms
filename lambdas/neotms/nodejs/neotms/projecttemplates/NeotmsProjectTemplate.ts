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

import {
  ProjectTemplateDeleteOps,
  ProjectTemplateInsertOps,
  ProjectTemplateListOps,
  ProjectTemplateUpdateOps,
} from "./NeotmsProjectTemplate.dbops.js";
import { randomBytes } from "node:crypto";
import * as v from "valibot";
import { pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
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

const validId = (id: string) => /^\d{1,18}$/.test(id);

export async function listProjectTemplates(): Promise<ResponseData<{ items: ProjectTemplateRow[] } | string>> {
  return runDb("list project templates", async () => {
    const items = (
      await pgQuery(ProjectTemplateListOps())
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
      await pgQuery(ProjectTemplateInsertOps(key, input, caller.name || caller.mgrId))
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
      await pgQuery(ProjectTemplateUpdateOps(id, input, has, caller.name || caller.mgrId))
    ).data;
    return row ? ok(row) : notFound("project template");
  });
}

export async function deleteProjectTemplate(caller: NeotmsCaller, id: string): Promise<ResponseData<{ id: string } | string>> {
  if (!validId(id)) return badRequest("템플릿을 알아볼 수 없습니다.");
  return runDb("delete project template", async () => {
    const n = (
      await pgQuery(ProjectTemplateDeleteOps(id, caller.name || caller.mgrId))
    ).data;
    return n > 0 ? ok({ id }) : notFound("project template");
  });
}
