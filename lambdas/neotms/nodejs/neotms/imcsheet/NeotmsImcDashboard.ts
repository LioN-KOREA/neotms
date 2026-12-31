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
//
// Teams: staff.mgr_team holds a comma-separated list since 2026-12-31 (splitTeams in
// neotms.schemas.ts), because a 국장 oversees several teams. Somebody who spans more than one gets
// a team picker of their own - an administrator's, narrowed to their teams - and may edit each of
// those teams' documents. Everybody with a single team sees exactly what they saw before.

import * as v from "valibot";
import { pgExecuteCount, pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, ok, runDb } from "../NeotmsResult.js";
import { isSheetAdmin } from "../pmsheet/NeotmsSheetAccess.js";
import { type ImcSheetFormatPatch, splitPatch } from "./NeotmsImcSheet.js";
import { type ImcSheetFormat } from "./NeotmsImcSheet.dbops.js";
import {
  CallerTeamsOps,
  FormatOps,
  ImcDashFormatSaveOps,
  ImcDashHistoryInsertOps,
  ImcDashHistoryListOps,
  ImcDashMember,
  ImcDashProject,
  MembersOps,
  ProjectsOps,
  TeamsOps,
  YearsOps,
} from "./NeotmsImcDashboard.dbops.js";

const FORBIDDEN_EDIT: ResponseData<string> = { status: 403, body: "이 팀의 대시보드는 그 팀 사람과 시스템관리자만 고칠 수 있습니다." };
// 400 — 화면이 서버 글을 그대로 보인다 (409 는 '이미 사용 중인 값' 으로 바뀌어 보였다, 2026-12-09).
const NO_TEAM: ResponseData<string> = {
  status: 400,
  body: "내 정보에 팀이 없어 대시보드(IMC)를 고칠 수 없습니다 — 시스템관리자에게 사용자 관리 [수정]에서 팀을 넣어 달라고 해 주세요.",
};

/* -------------------------------------------------------------------------- */
/* 모양                                                                        */
/* -------------------------------------------------------------------------- */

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

/* -------------------------------------------------------------------------- */
/* 팀 정하기 · 권한                                                             */
/* -------------------------------------------------------------------------- */

const TEAM_TEXT = /^.{1,100}$/su;

/**
 * Which team to show. A person sees one of their own; an administrator may ask for any team.
 * null = nothing to show (no team of their own, and no administrator's choice). Pure, so it is
 * tested without a database.
 *
 * `ownTeams` is a LIST because staff.mgr_team is a comma-separated one since 2026-12-31 (splitTeams
 * in neotms.schemas.ts) - a 국장 oversees several teams. The first is the default, so somebody with
 * one team lands exactly where they landed before. A team asked for that is not theirs is ignored
 * rather than refused, which is what the single-team form did too: the screen keeps a stale ?team=
 * in the address long after an administrator moves somebody.
 */
export function pickTeam(who: { admin: boolean; ownTeams: readonly string[] }, asked: string | null): string | null {
  const want = (asked ?? "").trim();
  if (want && TEAM_TEXT.test(want) && (who.admin || who.ownTeams.includes(want))) return want;
  return who.ownTeams[0] ?? null;
}

/** May this person edit that team's document - a member of it, or an administrator. Pure (tested). */
export const mayEditImcDash = (who: { admin: boolean; ownTeams: readonly string[] }, team: string): boolean => who.admin || who.ownTeams.includes(team);

/**
 * How a sheet document is chosen - IMC by team, and one document for everybody on the MICE
 * dashboard (NeotmsMiceDashboard), the PM 카카오톡 sheet and 영업일일현황 (which keys on a person).
 *
 * `teams` - what the team picker may offer - is OPTIONAL because only the IMC dashboard has a
 * picker: the other three address one fixed document, so there is nothing to choose and absent is
 * the honest answer rather than an empty list each of them has to remember to write.
 */
export type DashResolver = (caller: NeotmsCaller, request: RequestData) => Promise<{ team: string; admin: boolean; mayEdit: boolean; teams?: string[] } | null>;

async function resolve(caller: NeotmsCaller, request: RequestData): Promise<{ team: string; admin: boolean; mayEdit: boolean; teams: string[] } | null> {
  const admin = isSheetAdmin(caller);
  const ownTeams = (await pgQuery(CallerTeamsOps(caller.staffId))).data;
  const team = pickTeam({ admin, ownTeams }, request.queryParams["team"] ?? null);
  if (!team) return null;
  /*
   * What the team picker offers. An administrator gets every team; somebody who spans several (a
   * 국장) gets their own. One team means there is nothing to pick, so the list stays empty and the
   * screen draws no dropdown - which is why this is not simply `ownTeams`.
   */
  const teams = admin ? (await pgQuery(TeamsOps())).data : ownTeams.length > 1 ? [...ownTeams] : [];
  return { team, admin, mayEdit: mayEditImcDash({ admin, ownTeams }, team), teams };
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
    const [years, projects, members, format] = await Promise.all([
      pgQuery(YearsOps(who.team)),
      pgQuery(ProjectsOps(who.team, year)),
      pgQuery(MembersOps(who.team)),
      pgQuery(FormatOps(who.team)),
    ]);
    const yearList = [...new Set([thisYear, year, ...years.data])].sort((a, b) => b - a);
    return ok({
      team: who.team,
      teams: who.teams ?? [],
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
    await pgExecuteCount(ImcDashFormatSaveOps(who.team, input, cells, cols, rows, caller.mgrId));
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
    await pgExecuteCount(ImcDashHistoryInsertOps(who.team, input.entries, caller.mgrId));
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
    const rows = await pgQuery(ImcDashHistoryListOps(who.team, key));
    return ok({ items: rows.data });
  });
}
