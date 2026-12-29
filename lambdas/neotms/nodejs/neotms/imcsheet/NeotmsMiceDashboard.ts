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

import { pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, ok, runDb } from "../NeotmsResult.js";
import { canUseMiceSheet, isSheetAdmin } from "../pmsheet/NeotmsSheetAccess.js";
import type { ImcSheetFormatPatch } from "./NeotmsImcSheet.js";
import type { ImcSheetFormat } from "./NeotmsImcSheet.dbops.js";
import { type DashResolver, type ImcDashHistoryEntry, type ImcDashHistoryPost, listImcDashHistory, patchImcDashFormat, postImcDashHistory } from "./NeotmsImcDashboard.js";
import { FormatOps } from "./NeotmsImcDashboard.dbops.js";
import { MiceDashProject, ProjectsOps, YearsOps } from "./NeotmsMiceDashboard.dbops.js";

/** imc_dash_sheet 안 MICE 대시보드 문서의 열쇠 — 팀 이름과 겹치지 않게 '@' 로 시작. */
export const MICE_DASH_DOC = "@MICE";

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
