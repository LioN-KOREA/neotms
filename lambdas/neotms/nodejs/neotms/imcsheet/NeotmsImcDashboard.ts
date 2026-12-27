// SPDX-License-Identifier: MIT
//
// 대시보드(IMC) (팀장님 2026-12-09, db/037_imc_dashboard.sql).
//
// 보는 사람 팀(staff.mgr_team)의 IMC 프로젝트를 한 장으로 — 프로젝트 칸(금액·날짜·사람)은 그때그때 읽고,
// 사람이 적는 것(비고·메모·휴가 신청 현황·자유 칸)과 꾸밈만 팀 문서(imc_dash_sheet)에 저장한다.
//
// 어떤 프로젝트:
//   분야 IMC · 지우지 않음 · 보류/취소 아님 · 그 팀 사람이 총괄PM·담당PM(prj_pm_extra)·작업 담당PM 중 하나 ·
//   기간이 고른 해와 겹침(기간이 없으면 만든 해).
// 금액 (팀장님 2026-12-09, 이어가기 안내 8장 원칙):
//   수주금액 = 작업 공급가 합(취소 작업 제외), 세액 = 작업 세액 합 — 부·포는 둘을 더한다.
//   원가 = 그 프로젝트 PO (미승인 포함). IMC PO 공급가 = 부가세 공제면 공제 후 금액, 미공제·3.3% 면 지출금액 / 부·포 = 지출금액.
//         번역 PO 는 원화 환산 금액 그대로(둘 다).
//   발생 금액 = 청구 확인의 세금계산서 발행 줄(공급가). 금액 없는 '전액' 줄이 있으면 청구할 금액 전부.
// 최종 확인일자 (팀장님 (라)) = 프로젝트·작업·PO·IMC 시트(서식·줄·셀 수정 기록) 중 가장 최근에 바뀐 날.
//
// 누가:
//   보기 = IMC 속성(직무 IMC)이 있는 사람과 관리자. 팀은 자기 팀 — 관리자는 팀을 골라 볼 수 있다.
//   고치기 = 그 팀 사람과 관리자.

import * as v from "valibot";
import { param, pgExecuteCount, pgQuery, readId, readMoney, readText, type SqlOps, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, ok, runDb } from "../NeotmsResult.js";
import { isSheetAdmin } from "../pmsheet/NeotmsSheetAccess.js";
import { PO_KRW, PO_KRW_JOIN } from "../NeotmsMoney.js";
import { splitPatch, type ImcSheetFormat, type ImcSheetFormatPatch } from "./NeotmsImcSheet.js";
import {
  PROJECT_STATE_CANCELLED,
  PROJECT_STATE_DONE,
  PROJECT_STATE_HOLD,
  PROJECT_STATE_IMC_DONE,
  PROJECT_STATE_IMC_ENDED,
  PROJECT_STATES_CLOSED,
} from "../NeotmsProjectStates.js";

const FORBIDDEN_EDIT: ResponseData<string> = { status: 403, body: "이 팀의 대시보드는 그 팀 사람과 시스템관리자만 고칠 수 있습니다." };
// 400 — 화면이 서버 글을 그대로 보인다 (409 는 '이미 사용 중인 값' 으로 바뀌어 보였다, 2026-12-09).
const NO_TEAM: ResponseData<string> = {
  status: 400,
  body: "내 정보에 팀이 없어 대시보드(IMC)를 고칠 수 없습니다 — 시스템관리자에게 사용자 관리 [수정]에서 팀을 넣어 달라고 해 주세요.",
};

/** 프로젝트 분야가 IMC 인가 — NeotmsImcSheet.ts 와 같은 기준. */
const IS_IMC_PROJECT = `p.prj_field IN (SELECT c.code FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code_name = 'IMC')`;
/** 대시보드에서 숨기는 진행 상태 (팀장님 2026-12-09 — 보류·취소 모두 숨김). */
export const IMC_DASH_HIDDEN_STATES: readonly string[] = [PROJECT_STATE_HOLD, PROJECT_STATE_CANCELLED];
/** 순번 자리에 완료 표시 + 회색 줄로 보이는 진행 상태 — 완료 이상(완료·종료·납품). */
export const IMC_DASH_DONE_STATES: readonly string[] = [...new Set([PROJECT_STATE_IMC_DONE, PROJECT_STATE_IMC_ENDED, PROJECT_STATE_DONE, ...PROJECT_STATES_CLOSED])].filter(
  (s) => s !== PROJECT_STATE_CANCELLED,
);

/* -------------------------------------------------------------------------- */
/* 모양                                                                        */
/* -------------------------------------------------------------------------- */

export type ImcDashProject = {
  id: string;
  prjCode: string;
  prjName: string | null;
  prjState: string | null;
  customer: string | null;
  sday: string | null;
  eday: string | null;
  /** 총괄PM (운영 PM). */
  pmName: string | null;
  pmId: string | null;
  /** 담당PM — 총괄PM 먼저, 그다음 추가 순서. 과업별 참여인력. */
  memberNames: string[];
  /** 최종 확인일자 (YYYY-MM-DD, 서울). */
  touched: string | null;
  /** 금액은 모두 원(소수 둘째 자리까지) 글자. */
  salesSupply: string;
  salesVat: string;
  costSupply: string;
  costIncl: string;
  issuedSupply: string;
  done: boolean;
};

export type ImcDashMember = { id: string; name: string | null; position: string | null };

export type ImcDashView = {
  team: string;
  /** 관리자만 — 고를 수 있는 팀. */
  teams: string[];
  year: number;
  years: number[];
  mayEdit: boolean;
  projects: ImcDashProject[];
  members: ImcDashMember[];
  format: ImcSheetFormat;
  updatedAt: string | null;
  updatedByName: string | null;
};

/* -------------------------------------------------------------------------- */
/* 조회                                                                        */
/* -------------------------------------------------------------------------- */

const asRecord = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/** 팀 문서를 읽는다 — IMC 시트 서식 읽기와 같은 모양(산출내역서·끝 빈 줄 없음). 순수 함수(시험용). */
export function readDashFormat(raw: unknown): ImcSheetFormat {
  const d = asRecord(raw);
  const cols: Record<string, number> = {};
  for (const [k, w] of Object.entries(asRecord(d["cols"]))) if (typeof w === "number") cols[k] = w;
  const rowH: Record<string, number> = {};
  for (const [k, h] of Object.entries(asRecord(d["rowH"]))) if (typeof h === "number") rowH[k] = h;
  const order = Array.isArray(d["colOrder"]) ? d["colOrder"].filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  const extra = Array.isArray(d["extraRows"])
    ? d["extraRows"].filter((x): x is { id: string; after: string } => !!x && typeof x === "object" && typeof asRecord(x)["id"] === "string" && typeof asRecord(x)["after"] === "string")
    : [];
  const cf = asRecord(d["cf"]);
  return {
    cells: asRecord(d["cells"]) as ImcSheetFormat["cells"],
    cols,
    ...(Object.keys(rowH).length > 0 ? { rowH } : {}),
    ...(order.length > 0 ? { colOrder: order } : {}),
    ...(extra.length > 0 ? { extraRows: extra } : {}),
    ...(Array.isArray(d["hiddenRows"]) ? { hiddenRows: d["hiddenRows"].filter((x): x is string => typeof x === "string" && x.length > 0) } : {}),
    ...(Array.isArray(cf["rules"])
      ? { cf: { rules: (cf["rules"] as unknown[]).filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r)), defaults: cf["defaults"] === true } }
      : {}),
  };
}

const CallerTeamOps = (staffId: string): SqlOps<string | null> => ({
  sql: `SELECT NULLIF(btrim(mgr_team), '') AS team FROM staff WHERE id = :id AND deleted = false`,
  parameters: [param("id", staffId, "id")],
  mapper: (rows) => (rows[0] ? readText(rows[0], "team") : null),
});

const TeamsOps = (): SqlOps<string[]> => ({
  sql: `
    SELECT DISTINCT btrim(s.mgr_team) AS team
      FROM staff s
     WHERE s.deleted = false AND NULLIF(btrim(s.mgr_team), '') IS NOT NULL
     ORDER BY 1
  `,
  parameters: [],
  mapper: (rows) => rows.map((r) => readText(r, "team") ?? "").filter((t) => t.length > 0),
});

const MembersOps = (team: string): SqlOps<ImcDashMember[]> => ({
  sql: `
    SELECT s.id, s.mgr_name, s.mgr_position
      FROM staff s
     WHERE s.deleted = false AND s.active = true AND btrim(s.mgr_team) = :team
     ORDER BY s.mgr_name NULLS LAST, s.id
  `,
  parameters: [param("team", team, "text")],
  mapper: (rows) => rows.map((r) => ({ id: readId(r, "id") ?? "", name: readText(r, "mgr_name"), position: readText(r, "mgr_position") })),
});

/** 그 팀 사람이 PM 인 IMC 프로젝트 (보류·취소 빼고) — WHERE 조건. 해를 고르지 않으면 모든 해. */
const TEAM_WHERE = `
       p.deleted = false
   AND ${IS_IMC_PROJECT}
   AND COALESCE(p.prj_state, '') NOT IN (${IMC_DASH_HIDDEN_STATES.map((s) => `'${s}'`).join(", ")})
   AND EXISTS (
     SELECT 1 FROM staff t
      WHERE t.deleted = false AND btrim(t.mgr_team) = :team
        AND (t.id = p.prj_pm_id OR t.id = ANY (p.prj_pm_extra)
             OR EXISTS (SELECT 1 FROM job j WHERE j.project_id = p.id AND j.deleted = false
                          AND (j.job_pm_id = t.id OR t.id = ANY (j.job_pm_extra))))
   )
`;
const START_YEAR = `EXTRACT(YEAR FROM COALESCE(p.prj_sday, p.prj_eday, (p.created_at AT TIME ZONE 'Asia/Seoul')::date))::int`;
const END_YEAR = `EXTRACT(YEAR FROM COALESCE(p.prj_eday, p.prj_sday, (p.created_at AT TIME ZONE 'Asia/Seoul')::date))::int`;

export const YearsOps = (team: string): SqlOps<number[]> => ({
  sql: `SELECT DISTINCT generate_series(LEAST(${START_YEAR}, ${END_YEAR}), GREATEST(${START_YEAR}, ${END_YEAR})) AS y FROM project p WHERE ${TEAM_WHERE} ORDER BY 1 DESC`,
  parameters: [param("team", team, "text")],
  mapper: (rows) => rows.map((r) => Number(readText(r, "y") ?? "0")).filter((n) => n > 0),
});

export const ProjectsOps = (team: string, year: number): SqlOps<ImcDashProject[]> => ({
  sql: `
    SELECT p.id, p.prj_pm_id, p.prj_code, p.prj_name, p.prj_state, p.cus_code_name, p.prj_sday, p.prj_eday,
           (SELECT COALESCE(s.mgr_name, s.mgr_id) FROM staff s WHERE s.id = p.prj_pm_id) AS pm_name,
           ARRAY(
             SELECT COALESCE(s.mgr_name, s.mgr_id)
               FROM (SELECT DISTINCT ON (x.sid) x.sid, x.n
                       FROM unnest(ARRAY[p.prj_pm_id] || COALESCE(p.prj_pm_extra, '{}')) WITH ORDINALITY AS x(sid, n)
                      WHERE x.sid IS NOT NULL
                      ORDER BY x.sid, x.n) m
               JOIN staff s ON s.id = m.sid
              ORDER BY m.n
           ) AS member_names,
           to_char(GREATEST(
             p.created_at, p.updated_at,
             (SELECT MAX(GREATEST(j.created_at, j.updated_at)) FROM job j WHERE j.project_id = p.id),
             (SELECT MAX(GREATEST(po.created_at, po.updated_at)) FROM purchase_order po WHERE po.project_id = p.id),
             (SELECT f.updated_at FROM imc_sheet_format f WHERE f.project_id = p.id),
             (SELECT MAX(GREATEST(l.created_at, l.updated_at)) FROM imc_sheet_line l WHERE l.project_id = p.id),
             (SELECT MAX(h.changed_at) FROM imc_cell_history h WHERE h.project_id = p.id)
           ) AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD') AS touched,
           js.supply AS sales_supply, js.vat AS sales_vat,
           pc.supply AS cost_supply, pc.incl AS cost_incl,
           CASE WHEN bl.has_whole THEN neotms_project_billing_due(p.id) ELSE bl.part END AS issued_supply
      FROM project p
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(COALESCE(j.job_price_ksum, 0)), 0) AS supply, COALESCE(SUM(COALESCE(j.job_price_vat, 0)), 0) AS vat
          FROM job j
         WHERE j.project_id = p.id AND j.deleted = false AND j.job_state IS DISTINCT FROM :job_cancelled
      ) js ON true
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(CASE WHEN po.po_type = 'IMC'
                                 THEN CASE WHEN po.po_tax = 10 THEN COALESCE(po.po_price_sum, 0) ELSE COALESCE(po.po_tax_sum, 0) END
                                 ELSE COALESCE(${PO_KRW}, 0) END), 0) AS supply,
               COALESCE(SUM(CASE WHEN po.po_type = 'IMC' THEN COALESCE(po.po_tax_sum, 0) ELSE COALESCE(${PO_KRW}, 0) END), 0) AS incl
          FROM purchase_order po
          ${PO_KRW_JOIN}
         WHERE po.project_id = p.id AND po.deleted = false
      ) pc ON true
      LEFT JOIN LATERAL (
        SELECT COALESCE(bool_or(b.amount IS NULL), false) AS has_whole, COALESCE(SUM(b.amount), 0) AS part
          FROM project_billing b
         WHERE b.project_id = p.id AND b.kind = 'bill' AND b.method = '세금계산서'
      ) bl ON true
     WHERE ${TEAM_WHERE}
       AND :year BETWEEN LEAST(${START_YEAR}, ${END_YEAR}) AND GREATEST(${START_YEAR}, ${END_YEAR})
     ORDER BY p.id
  `,
  parameters: [param("team", team, "text"), param("year", year, "int"), param("job_cancelled", PROJECT_STATE_CANCELLED, "text")],
  mapper: (rows) => rows.map(toProject),
});

const DONE = new Set<string>(IMC_DASH_DONE_STATES);
const toProject = (r: SqlRow): ImcDashProject => {
  const names = r["member_names"];
  const state = readText(r, "prj_state");
  return {
    id: readId(r, "id") ?? "",
    prjCode: readText(r, "prj_code") ?? "",
    prjName: readText(r, "prj_name"),
    prjState: state,
    customer: readText(r, "cus_code_name"),
    sday: readText(r, "prj_sday"),
    eday: readText(r, "prj_eday"),
    pmName: readText(r, "pm_name"),
    pmId: readId(r, "prj_pm_id"),
    memberNames: Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [],
    touched: readText(r, "touched"),
    salesSupply: readMoney(r, "sales_supply") ?? "0",
    salesVat: readMoney(r, "sales_vat") ?? "0",
    costSupply: readMoney(r, "cost_supply") ?? "0",
    costIncl: readMoney(r, "cost_incl") ?? "0",
    issuedSupply: readMoney(r, "issued_supply") ?? "0",
    done: DONE.has(state ?? ""),
  };
};

export const FormatOps = (team: string): SqlOps<{ format: ImcSheetFormat; updatedAt: string | null; updatedByName: string | null }> => ({
  sql: `
    SELECT d.data, to_char(d.updated_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI:SS') AS updated_at,
           (SELECT s.mgr_name FROM staff s WHERE s.mgr_id = d.updated_by AND s.deleted = false LIMIT 1) AS updated_by_name
      FROM imc_dash_sheet d
     WHERE d.team = :team
  `,
  parameters: [param("team", team, "text")],
  mapper: (rows) => ({
    format: readDashFormat(rows[0]?.["data"]),
    updatedAt: rows[0] ? readText(rows[0], "updated_at") : null,
    updatedByName: rows[0] ? readText(rows[0], "updated_by_name") : null,
  }),
});

/* -------------------------------------------------------------------------- */
/* 팀 정하기 · 권한                                                             */
/* -------------------------------------------------------------------------- */

const TEAM_TEXT = /^.{1,100}$/su;

/**
 * 볼 팀 — 관리자는 ?team= 으로 고를 수 있고, 아니면 자기 팀. 순수 함수(시험용).
 * 결과 null = 팀이 없음(자기 팀이 비었고 관리자가 고르지도 않음).
 */
export function pickTeam(who: { admin: boolean; ownTeam: string | null }, asked: string | null): string | null {
  const want = (asked ?? "").trim();
  if (who.admin && want && TEAM_TEXT.test(want)) return want;
  return who.ownTeam;
}

/** 이 팀 문서를 고칠 수 있는가 — 그 팀 사람이나 관리자. 순수 함수(시험용). */
export const mayEditImcDash = (who: { admin: boolean; ownTeam: string | null }, team: string): boolean => who.admin || (!!who.ownTeam && who.ownTeam === team);

/** 시트 문서를 고르는 방법 — IMC 는 팀, MICE 대시보드(NeotmsMiceDashboard)는 MICE 전체 문서 한 장. */
export type DashResolver = (caller: NeotmsCaller, request: RequestData) => Promise<{ team: string; admin: boolean; mayEdit: boolean } | null>;

async function resolve(caller: NeotmsCaller, request: RequestData): Promise<{ team: string; admin: boolean; mayEdit: boolean } | null> {
  const admin = isSheetAdmin(caller);
  const ownTeam = (await pgQuery(CallerTeamOps(caller.staffId))).data;
  const team = pickTeam({ admin, ownTeam }, request.queryParams["team"] ?? null);
  if (!team) return null;
  return { team, admin, mayEdit: mayEditImcDash({ admin, ownTeam }, team) };
}

/* -------------------------------------------------------------------------- */
/* GET /api/v0/imc-dashboard?team=&year=                                       */
/* -------------------------------------------------------------------------- */

export async function readImcDashboard(caller: NeotmsCaller, request: RequestData, today = new Date()): Promise<ResponseData<ImcDashView | string>> {
  // 볼 수 있는지는 길(route)의 DASHBOARD_IMC_READ 권한이 정한다 (팀장님 2026-12-10, db/039 — 예전에는 IMC 속성).
  const rawYear = (request.queryParams["year"] ?? "").trim();
  if (rawYear && !/^\d{4}$/.test(rawYear)) return badRequest("year 가 올바르지 않습니다.");
  const thisYear = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric" }).format(today));
  const year = rawYear ? Number(rawYear) : thisYear;
  return runDb("imc dashboard read", async () => {
    const who = await resolve(caller, request);
    if (!who) {
      // 팀이 없는 사람 — 빈 화면(화면이 '팀 없음' 안내). 관리자는 팀 목록을 받아 고른다.
      const teams = isSheetAdmin(caller) ? (await pgQuery(TeamsOps())).data : [];
      return ok({ team: "", teams, year, years: [year], mayEdit: false, projects: [], members: [], format: { cells: {}, cols: {} }, updatedAt: null, updatedByName: null });
    }
    const [teams, years, projects, members, format] = await Promise.all([
      who.admin ? pgQuery(TeamsOps()) : Promise.resolve({ data: [] as string[] }),
      pgQuery(YearsOps(who.team)),
      pgQuery(ProjectsOps(who.team, year)),
      pgQuery(MembersOps(who.team)),
      pgQuery(FormatOps(who.team)),
    ]);
    const yearList = [...new Set([thisYear, year, ...years.data])].sort((a, b) => b - a);
    return ok({
      team: who.team,
      teams: teams.data,
      year,
      years: yearList,
      mayEdit: who.mayEdit,
      projects: projects.data,
      members: members.data,
      format: format.data.format,
      updatedAt: format.data.updatedAt,
      updatedByName: format.data.updatedByName,
    });
  });
}

/* -------------------------------------------------------------------------- */
/* PATCH /api/v0/imc-dashboard/format?team=                                    */
/* -------------------------------------------------------------------------- */

export async function patchImcDashFormat(
  caller: NeotmsCaller,
  request: RequestData,
  input: ImcSheetFormatPatch,
  pick: DashResolver = resolve,
): Promise<ResponseData<ImcSheetFormat | string>> {
  // 볼 수 있는지는 길(route)의 DASHBOARD_IMC_READ 권한이 정한다 (팀장님 2026-12-10, db/039 — 예전에는 IMC 속성).
  if (input.estimate !== undefined || input.blankTail !== undefined) return badRequest("대시보드에는 산출내역서·끝 빈 줄이 없습니다.");
  return runDb("imc dashboard format", async () => {
    const who = await pick(caller, request);
    if (!who) return NO_TEAM;
    if (!who.mayEdit) return FORBIDDEN_EDIT;
    const cells = splitPatch(input.cells);
    const cols = splitPatch(input.cols);
    const rows = splitPatch(input.rowH);
    await pgExecuteCount({
      sql: `
        INSERT INTO imc_dash_sheet (team, data, updated_at, updated_by)
        VALUES (
          :team,
          jsonb_strip_nulls(jsonb_build_object(
            'cells', :cset,
            'cols', :colset,
            'rowH', :rowset,
            'colOrder', CASE WHEN :hasOrder THEN :colOrder ELSE NULL END,
            'extraRows', CASE WHEN :hasExtra THEN :extraRows ELSE NULL END,
            'hiddenRows', CASE WHEN :hasHidden THEN :hiddenRows ELSE NULL END,
            'cf', CASE WHEN :hasCf THEN :cf ELSE NULL END
          )),
          now(),
          :by
        )
        ON CONFLICT (team) DO UPDATE SET
          data = jsonb_strip_nulls(jsonb_build_object(
            'cells', (COALESCE(imc_dash_sheet.data->'cells', '{}'::jsonb) || :cset) - :cdel,
            'cols',  (COALESCE(imc_dash_sheet.data->'cols',  '{}'::jsonb) || :colset) - :coldel,
            'rowH',  (COALESCE(imc_dash_sheet.data->'rowH',  '{}'::jsonb) || :rowset) - :rowdel,
            'colOrder', CASE WHEN :hasOrder THEN :colOrder ELSE imc_dash_sheet.data->'colOrder' END,
            'extraRows', CASE WHEN :hasExtra THEN :extraRows ELSE imc_dash_sheet.data->'extraRows' END,
            'hiddenRows', CASE WHEN :hasHidden THEN :hiddenRows ELSE imc_dash_sheet.data->'hiddenRows' END,
            'cf', CASE WHEN :hasCf THEN :cf ELSE imc_dash_sheet.data->'cf' END
          )),
          updated_at = now(),
          updated_by = :by
      `,
      parameters: [
        param("team", who.team, "text"),
        param("cset", cells.set, "json"),
        param("cdel", cells.del, "textArray"),
        param("colset", cols.set, "json"),
        param("coldel", cols.del, "textArray"),
        param("rowset", rows.set, "json"),
        param("rowdel", rows.del, "textArray"),
        param("hasOrder", input.colOrder !== undefined),
        param("colOrder", input.colOrder ?? null, "json"),
        param("hasExtra", input.extraRows !== undefined),
        param("extraRows", input.extraRows ?? null, "json"),
        param("hasHidden", input.hiddenRows !== undefined),
        param("hiddenRows", input.hiddenRows ?? null, "json"),
        param("hasCf", input.cf !== undefined),
        param("cf", input.cf ?? null, "json"),
        param("by", caller.mgrId),
      ],
    });
    return ok((await pgQuery(FormatOps(who.team))).data.format);
  });
}

/* -------------------------------------------------------------------------- */
/* 셀 수정 기록                                                                 */
/* -------------------------------------------------------------------------- */

export type ImcDashHistoryEntry = {
  changedAt: string;
  changedBy: string | null;
  changedByName: string | null;
  key: string;
  addr: string | null;
  oldValue: string | null;
  newValue: string | null;
};

const HistoryText = v.nullable(v.pipe(v.string(), v.maxLength(2000)));
export const ImcDashHistoryPostSchema = v.object({
  entries: v.pipe(
    v.array(
      v.object({
        key: v.pipe(v.string(), v.minLength(1), v.maxLength(300)),
        addr: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(20)))),
        old: HistoryText,
        new: HistoryText,
      }),
    ),
    v.minLength(1),
    v.maxLength(500),
  ),
});
export type ImcDashHistoryPost = v.InferOutput<typeof ImcDashHistoryPostSchema>;

/** POST /api/v0/imc-dashboard/history?team= — 화면이 바꾼 칸들을 남긴다 (같은 값이면 남기지 않음). */
export async function postImcDashHistory(caller: NeotmsCaller, request: RequestData, input: ImcDashHistoryPost, pick: DashResolver = resolve): Promise<ResponseData<string>> {
  // 볼 수 있는지는 길(route)의 DASHBOARD_IMC_READ 권한이 정한다 (팀장님 2026-12-10, db/039 — 예전에는 IMC 속성).
  return runDb("imc dashboard history", async () => {
    const who = await pick(caller, request);
    if (!who) return NO_TEAM;
    if (!who.mayEdit) return FORBIDDEN_EDIT;
    await pgExecuteCount({
      sql: `
        INSERT INTO imc_dash_history (team, cell_key, cell_addr, old_value, new_value, changed_by)
        SELECT :team, x.key, x.addr, NULLIF(x.old, ''), NULLIF(x.new, ''), :actor
          FROM jsonb_to_recordset(:entries) AS x(key text, addr text, old text, new text)
         WHERE NULLIF(x.old, '') IS DISTINCT FROM NULLIF(x.new, '')
      `,
      parameters: [param("team", who.team, "text"), param("entries", input.entries, "json"), param("actor", caller.mgrId, "text")],
    });
    return { status: 204, body: "" };
  });
}

/**
 * GET /api/v0/imc-dashboard/history?team=&key= — 한 칸의 기록(최대 200), key 가 없으면 팀 전체의 최근 수정(최대 100).
 * 다른 사람이 고친 것을 보는 곳 (팀장님 2026-12-09 '다른 사람의 수정도 내가 볼 수 있게').
 */
export async function listImcDashHistory(
  caller: NeotmsCaller,
  request: RequestData,
  pick: DashResolver = resolve,
): Promise<ResponseData<{ items: ImcDashHistoryEntry[] } | string>> {
  // 볼 수 있는지는 길(route)의 DASHBOARD_IMC_READ 권한이 정한다 (팀장님 2026-12-10, db/039 — 예전에는 IMC 속성).
  const key = (request.queryParams["key"] ?? "").trim();
  if (key.length > 300) return badRequest("key 가 올바르지 않습니다.");
  return runDb("imc dashboard history list", async () => {
    const who = await pick(caller, request);
    if (!who) return NO_TEAM;
    const rows = await pgQuery({
      sql: `
        SELECT to_char(h.changed_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') AS changed_at,
               h.changed_by, s.mgr_name AS changed_by_name, h.cell_key, h.cell_addr, h.old_value, h.new_value
          FROM imc_dash_history h
          LEFT JOIN staff s ON s.mgr_id = h.changed_by AND s.deleted = false
         WHERE h.team = :team AND (:key = '' OR h.cell_key = :key)
         ORDER BY h.changed_at DESC, h.id DESC
         LIMIT ${key ? 200 : 100}
      `,
      parameters: [param("team", who.team, "text"), param("key", key, "text")],
      mapper: (rs: SqlRow[]) =>
        rs.map((row) => ({
          changedAt: readText(row, "changed_at") ?? "",
          changedBy: readText(row, "changed_by"),
          changedByName: readText(row, "changed_by_name"),
          key: readText(row, "cell_key") ?? "",
          addr: readText(row, "cell_addr"),
          oldValue: readText(row, "old_value"),
          newValue: readText(row, "new_value"),
        })),
    });
    return ok({ items: rows.data });
  });
}
