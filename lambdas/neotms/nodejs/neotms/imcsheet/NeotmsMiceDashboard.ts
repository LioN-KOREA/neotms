// SPDX-License-Identifier: MIT
//
// 대시보드(MICE) (팀장님 2026-12-14, db/043 권한).
//
// 모든 MICE 프로젝트(분야 MICE · 지우지 않음 · 보류/취소 아님 · 기간이 고른 해와 겹침)를 시트 한 장으로.
// 프로젝트 칸(고객사·행사명·금액·날짜·담당자·경로)은 그때그때 읽고, 사람이 적는 칸(구분·진행 현황·지급현황·비고·자유 칸)과
// 꾸밈은 대시보드(IMC)와 같은 표(imc_dash_sheet)의 MICE 전용 문서 한 장(team = MICE_DASH_DOC)에 저장한다 — 표 구조 변경 없음.
//
// 누가: 보기 = 길(route)의 DASHBOARD_MICE_READ 권한. 고치기 = MICE 역할·MICE 속성 사람과 시스템관리자 (팀장님 2026-12-14).
// 금액 원칙은 대시보드(IMC)와 같다 (이어가기 안내 8장). 계약금액 = 작업 공급가 + 작업 세액 (부가세 포함가 총계, 취소 작업 제외).

import { param, pgQuery, readId, readMoney, readText, type SqlOps, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, ok, runDb } from "../NeotmsResult.js";
import { canUseMiceSheet, isSheetAdmin } from "../pmsheet/NeotmsSheetAccess.js";
import { PO_KRW, PO_KRW_JOIN } from "../NeotmsMoney.js";
import type { ImcSheetFormat, ImcSheetFormatPatch } from "./NeotmsImcSheet.js";
import { PROJECT_STATE_CANCELLED } from "../NeotmsProjectStates.js";
import {
  FormatOps,
  IMC_DASH_HIDDEN_STATES,
  listImcDashHistory,
  patchImcDashFormat,
  postImcDashHistory,
  type DashResolver,
  type ImcDashHistoryEntry,
  type ImcDashHistoryPost,
} from "./NeotmsImcDashboard.js";

/** imc_dash_sheet 안 MICE 대시보드 문서의 열쇠 — 팀 이름과 겹치지 않게 '@' 로 시작. */
export const MICE_DASH_DOC = "@MICE";

const IS_MICE_PROJECT = `p.prj_field IN (SELECT c.code FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code_name = 'MICE')`;
const WHERE = `
       p.deleted = false
   AND ${IS_MICE_PROJECT}
   AND COALESCE(p.prj_state, '') NOT IN (${IMC_DASH_HIDDEN_STATES.map((s) => `'${s}'`).join(", ")})
`;
const START_YEAR = `EXTRACT(YEAR FROM COALESCE(p.prj_sday, p.prj_eday, (p.created_at AT TIME ZONE 'Asia/Seoul')::date))::int`;
const END_YEAR = `EXTRACT(YEAR FROM COALESCE(p.prj_eday, p.prj_sday, (p.created_at AT TIME ZONE 'Asia/Seoul')::date))::int`;

/** 작업 하나의 과업 일자 — 하루 일정이면 end = start. */
export type MiceDashPeriod = { start: string; end: string };

export type MiceDashProject = {
  id: string;
  prjCode: string;
  prjName: string | null;
  customer: string | null;
  /** 총괄PM. */
  pmName: string | null;
  pmId: string | null;
  extraPmIds: string[];
  soleJobId: string | null;
  /** 담당PM (prj_pm_extra) — 추가 순서. */
  extraPmNames: string[];
  sday: string | null;
  eday: string | null;
  /** 작업들의 과업 일자 — 작업 시작일 순, 과업 일자(db/041)가 있으면 줄마다, 없으면 작업 시작일~완료일. */
  periods: MiceDashPeriod[];
  path: string | null;
  contact: { dept: string | null; name: string | null; position: string | null; phone: string | null; email: string | null } | null;
  /** 금액 — 원(소수 둘째 자리까지) 글자. 대시보드(IMC)와 같은 이름(위 숫자 칸 계산을 같이 쓴다). */
  salesSupply: string;
  salesVat: string;
  costSupply: string;
  costIncl: string;
  issuedSupply: string;
};

export type MiceDashView = {
  team: string;
  year: number;
  years: number[];
  mayEdit: boolean;
  projects: MiceDashProject[];
  format: ImcSheetFormat;
  updatedAt: string | null;
  updatedByName: string | null;
};

const YearsOps = (): SqlOps<number[]> => ({
  sql: `SELECT DISTINCT generate_series(LEAST(${START_YEAR}, ${END_YEAR}), GREATEST(${START_YEAR}, ${END_YEAR})) AS y FROM project p WHERE ${WHERE} ORDER BY 1 DESC`,
  parameters: [],
  mapper: (rows) => rows.map((r) => Number(readText(r, "y") ?? "0")).filter((n) => n > 0),
});

const ProjectsOps = (year: number): SqlOps<MiceDashProject[]> => ({
  sql: `
    SELECT p.id, p.prj_code, p.prj_name, p.cus_code_name, p.prj_sday, p.prj_eday, p.prj_path,
           (SELECT COALESCE(s.mgr_name, s.mgr_id) FROM staff s WHERE s.id = p.prj_pm_id) AS pm_name,
           ARRAY(
             SELECT COALESCE(s.mgr_name, s.mgr_id)
               FROM unnest(COALESCE(p.prj_pm_extra, '{}')) WITH ORDINALITY AS x(sid, n)
               JOIN staff s ON s.id = x.sid
              ORDER BY x.n
           ) AS extra_names,
           p.prj_pm_id,
           ARRAY(
             SELECT s.id::text
               FROM unnest(COALESCE(p.prj_pm_extra, '{}')) WITH ORDINALITY AS x(sid, n)
               JOIN staff s ON s.id = x.sid
              ORDER BY x.n
           ) AS extra_ids,
           js.sole_job_id,
           (SELECT COALESCE(jsonb_agg(jsonb_build_object('start', q.s, 'end', q.e) ORDER BY q.s, q.e), '[]'::jsonb)
              FROM (
                SELECT COALESCE(per->>'start', '') AS s,
                       CASE WHEN (per->>'oneDay')::boolean IS TRUE THEN COALESCE(per->>'start', '') ELSE COALESCE(per->>'end', per->>'start', '') END AS e
                  FROM job j CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(j.job_periods) = 'array' THEN j.job_periods ELSE '[]'::jsonb END) per
                 WHERE j.project_id = p.id AND j.deleted = false AND j.job_state IS DISTINCT FROM :job_cancelled
                UNION ALL
                SELECT COALESCE(to_char(j.job_sday, 'YYYY-MM-DD'), ''), COALESCE(to_char(COALESCE(j.job_eday, j.job_sday), 'YYYY-MM-DD'), '')
                  FROM job j
                 WHERE j.project_id = p.id AND j.deleted = false AND j.job_state IS DISTINCT FROM :job_cancelled
                   AND (jsonb_typeof(j.job_periods) IS DISTINCT FROM 'array' OR jsonb_array_length(j.job_periods) = 0)
                   AND (j.job_sday IS NOT NULL OR j.job_eday IS NOT NULL)
              ) q
             WHERE q.s <> '' OR q.e <> '') AS periods,
           cc.cus_mgr_ori, cc.cus_mgr_name, cc.cus_mgr_posi, COALESCE(NULLIF(cc.cus_mgr_hphone, ''), cc.cus_mgr_phone) AS cus_mgr_tel, cc.cus_mgr_email,
           (cc.id IS NOT NULL) AS has_contact,
           js.supply AS sales_supply, js.vat AS sales_vat,
           pc.supply AS cost_supply, pc.incl AS cost_incl,
           CASE WHEN bl.has_whole THEN neotms_project_billing_due(p.id) ELSE bl.part END AS issued_supply
      FROM project p
      LEFT JOIN customer_contact cc ON cc.id = p.customer_contact_id
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(COALESCE(j.job_price_ksum, 0)), 0) AS supply, COALESCE(SUM(COALESCE(j.job_price_vat, 0)), 0) AS vat,
               CASE WHEN COUNT(*) = 1 THEN MIN(j.id::text) END AS sole_job_id
          FROM job j
         WHERE j.project_id = p.id AND j.deleted = false AND j.job_state IS DISTINCT FROM :job_cancelled
      ) js ON true
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(CASE WHEN po.po_type IN ('IMC', 'MICE')
                                 THEN CASE WHEN po.po_tax = 10 THEN COALESCE(po.po_price_sum, 0) ELSE COALESCE(po.po_tax_sum, 0) END
                                 ELSE COALESCE(${PO_KRW}, 0) END), 0) AS supply,
               COALESCE(SUM(CASE WHEN po.po_type IN ('IMC', 'MICE') THEN COALESCE(po.po_tax_sum, 0) ELSE COALESCE(${PO_KRW}, 0) END), 0) AS incl
          FROM purchase_order po
          ${PO_KRW_JOIN}
         WHERE po.project_id = p.id AND po.deleted = false
      ) pc ON true
      LEFT JOIN LATERAL (
        SELECT COALESCE(bool_or(b.amount IS NULL), false) AS has_whole, COALESCE(SUM(b.amount), 0) AS part
          FROM project_billing b
         WHERE b.project_id = p.id AND b.kind = 'bill' AND b.method = '세금계산서'
      ) bl ON true
     WHERE ${WHERE}
       AND :year BETWEEN LEAST(${START_YEAR}, ${END_YEAR}) AND GREATEST(${START_YEAR}, ${END_YEAR})
     ORDER BY p.prj_sday NULLS LAST, p.prj_code
  `,
  parameters: [param("year", year, "int"), param("job_cancelled", PROJECT_STATE_CANCELLED, "text")],
  mapper: (rows) => rows.map(toProject),
});

const toPeriods = (raw: unknown): MiceDashPeriod[] => {
  const list = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
  if (!Array.isArray(list)) return [];
  return list
    .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
    .map((x) => ({ start: typeof x["start"] === "string" ? x["start"] : "", end: typeof x["end"] === "string" ? x["end"] : "" }))
    .filter((x) => x.start || x.end);
};

const toProject = (r: SqlRow): MiceDashProject => {
  const names = r["extra_names"];
  const ids = r["extra_ids"];
  const hasContact = r["has_contact"] === true || r["has_contact"] === "t";
  return {
    id: readId(r, "id") ?? "",
    prjCode: readText(r, "prj_code") ?? "",
    prjName: readText(r, "prj_name"),
    customer: readText(r, "cus_code_name"),
    pmName: readText(r, "pm_name"),
    extraPmNames: Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [],
    sday: readText(r, "prj_sday"),
    eday: readText(r, "prj_eday"),
    pmId: readId(r, "prj_pm_id") ?? null,
    extraPmIds: Array.isArray(ids) ? ids.filter((n): n is string => typeof n === "string") : [],
    soleJobId: readText(r, "sole_job_id") ?? null,
    periods: toPeriods(r["periods"]),
    path: readText(r, "prj_path"),
    contact: hasContact
      ? {
          dept: readText(r, "cus_mgr_ori"),
          name: readText(r, "cus_mgr_name"),
          position: readText(r, "cus_mgr_posi"),
          phone: readText(r, "cus_mgr_tel"),
          email: readText(r, "cus_mgr_email"),
        }
      : null,
    salesSupply: readMoney(r, "sales_supply") ?? "0",
    salesVat: readMoney(r, "sales_vat") ?? "0",
    costSupply: readMoney(r, "cost_supply") ?? "0",
    costIncl: readMoney(r, "cost_incl") ?? "0",
    issuedSupply: readMoney(r, "issued_supply") ?? "0",
  };
};

/** 고칠 수 있는가 — 세부 권한 'MICE 업무 워크시트'와 시스템관리자 (팀장님 2026-12-17, db/051 — 예전: MICE 속성·역할 이름). 순수 함수(시험용). */
export const mayEditMiceDash = (caller: Parameters<typeof canUseMiceSheet>[0]): boolean => canUseMiceSheet(caller);

const resolveMice: DashResolver = async (caller) => ({ team: MICE_DASH_DOC, admin: isSheetAdmin(caller), mayEdit: mayEditMiceDash(caller) });

/* GET /api/v0/mice-dashboard?year= */
export async function readMiceDashboard(caller: NeotmsCaller, request: RequestData, today = new Date()): Promise<ResponseData<MiceDashView | string>> {
  const rawYear = (request.queryParams["year"] ?? "").trim();
  if (rawYear && !/^\d{4}$/.test(rawYear)) return badRequest("year 가 올바르지 않습니다.");
  const thisYear = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric" }).format(today));
  const year = rawYear ? Number(rawYear) : thisYear;
  return runDb("mice dashboard read", async () => {
    const [years, projects, format] = await Promise.all([pgQuery(YearsOps()), pgQuery(ProjectsOps(year)), pgQuery(FormatOps(MICE_DASH_DOC))]);
    return ok({
      team: MICE_DASH_DOC,
      year,
      years: [...new Set([thisYear, year, ...years.data])].sort((a, b) => b - a),
      mayEdit: mayEditMiceDash(caller),
      projects: projects.data,
      format: format.data.format,
      updatedAt: format.data.updatedAt,
      updatedByName: format.data.updatedByName,
    });
  });
}

/* PATCH /api/v0/mice-dashboard/format · POST/GET /api/v0/mice-dashboard/history — 대시보드(IMC)와 같은 처리, 문서만 MICE. */
export const patchMiceDashFormat = (caller: NeotmsCaller, request: RequestData, input: ImcSheetFormatPatch): Promise<ResponseData<ImcSheetFormat | string>> =>
  patchImcDashFormat(caller, request, input, resolveMice);
export const postMiceDashHistory = (caller: NeotmsCaller, request: RequestData, input: ImcDashHistoryPost): Promise<ResponseData<string>> =>
  postImcDashHistory(caller, request, input, resolveMice);
export const listMiceDashHistory = (caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: ImcDashHistoryEntry[] } | string>> =>
  listImcDashHistory(caller, request, resolveMice);
