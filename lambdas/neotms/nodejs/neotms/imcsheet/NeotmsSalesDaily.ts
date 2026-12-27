// SPDX-License-Identifier: MIT
//
// 영업 업무 워크시트 > 데일리리스트 (팀장님 2026-12-15).
//
// 영업담당자마다 시트 한 장 — 의뢰일·회신일자·문의구분·업체명·담당자·연락처·메일주소·언어·업무·견적금액·예상원가·수익율·
// 진행상태·상담내용·특이사항. 칸 값·꾸밈·열 폭은 대시보드(IMC)와 같은 표(imc_dash_sheet)에 사람마다 문서 하나
// (team = '@DAILY:<staff id>')로 저장한다 — 표 구조 변경 없음. 셀 수정 기록도 같은 imc_dash_history.
//
// 누가: 보기 = 영업 업무 워크시트를 쓸 수 있는 사람이 같은 종류(영업) 사람의 것을 (pmSheetAccess 'sales', 팀장님 2026-12-15 '열어볼 수 있게').
//       고치기 = 그 시트 주인과 시스템관리자.
// 업체명 자동완성용으로 지우지 않은 고객사 이름·id 를 함께 준다.

import { pgQuery, readId, readText, type SqlOps } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, ok, runDb } from "../NeotmsResult.js";
import { isSheetAdmin, pmSheetAccess } from "../pmsheet/NeotmsSheetAccess.js";
import { PmStaffNameOps } from "../pmsheet/NeotmsPmSheet.dbops.js";
import type { ImcSheetFormat, ImcSheetFormatPatch } from "./NeotmsImcSheet.js";
import {
  FormatOps,
  listImcDashHistory,
  patchImcDashFormat,
  postImcDashHistory,
  type DashResolver,
  type ImcDashHistoryEntry,
  type ImcDashHistoryPost,
} from "./NeotmsImcDashboard.js";

const ID = /^\d{1,18}$/;

/** imc_dash_sheet 안 데일리리스트 문서의 열쇠 — 팀 이름과 겹치지 않게 '@' 로 시작. */
export const dailyDocOf = (staffId: string): string => `@DAILY:${staffId}`;

export type SalesDailyView = {
  team: string;
  year: number;
  ownerName: string;
  mayEdit: boolean;
  format: ImcSheetFormat;
  updatedAt: string | null;
  updatedByName: string | null;
  customers: { id: string; name: string }[];
};

const CustomerNamesOps = (): SqlOps<{ id: string; name: string }[]> => ({
  sql: `
    SELECT c.id, c.cus_name
      FROM customer c
     WHERE c.deleted = false AND COALESCE(c.cus_name, '') <> ''
     ORDER BY c.cus_name
  `,
  parameters: [],
  mapper: (rows) => rows.map((r) => ({ id: readId(r, "id") ?? "", name: readText(r, "cus_name") ?? "" })).filter((c) => c.id && c.name),
});

/** ?team=<staff id> (없으면 나). 볼 수 있는지 함께 본다. */
async function ownerOf(caller: NeotmsCaller, request: RequestData): Promise<{ owner: string } | ResponseData<string>> {
  const raw = (request.queryParams["team"] ?? "").trim();
  const owner = raw === "" || raw === "me" ? caller.staffId : raw;
  if (!ID.test(owner)) return badRequest("team 은 사용자 id 여야 합니다.");
  const denied = await pmSheetAccess(caller, owner, "sales");
  return denied ?? { owner };
}

/** 고칠 수 있는가 — 주인과 시스템관리자 (순수 함수, 시험용). */
export const mayEditDaily = (caller: Pick<NeotmsCaller, "staffId"> & Parameters<typeof isSheetAdmin>[0], owner: string): boolean =>
  owner === caller.staffId || isSheetAdmin(caller);

const resolveDaily: DashResolver = async (caller, request) => {
  const who = await ownerOf(caller, request);
  if (!("owner" in who)) return null;
  return { team: dailyDocOf(who.owner), admin: isSheetAdmin(caller), mayEdit: mayEditDaily(caller, who.owner) };
};

/* GET /api/v0/sales-daily?team=<staff id> */
export async function readSalesDaily(caller: NeotmsCaller, request: RequestData, today = new Date()): Promise<ResponseData<SalesDailyView | string>> {
  return runDb("sales daily read", async () => {
    const who = await ownerOf(caller, request);
    if (!("owner" in who)) return who;
    const year = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric" }).format(today));
    const [name, format, customers] = await Promise.all([pgQuery(PmStaffNameOps(who.owner)), pgQuery(FormatOps(dailyDocOf(who.owner))), pgQuery(CustomerNamesOps())]);
    return ok({
      team: who.owner,
      year,
      ownerName: name.data ?? "",
      mayEdit: mayEditDaily(caller, who.owner),
      format: format.data.format,
      updatedAt: format.data.updatedAt,
      updatedByName: format.data.updatedByName,
      customers: customers.data,
    });
  });
}

export const patchSalesDailyFormat = (caller: NeotmsCaller, request: RequestData, input: ImcSheetFormatPatch): Promise<ResponseData<ImcSheetFormat | string>> =>
  patchImcDashFormat(caller, request, input, resolveDaily);
export const postSalesDailyHistory = (caller: NeotmsCaller, request: RequestData, input: ImcDashHistoryPost): Promise<ResponseData<string>> =>
  postImcDashHistory(caller, request, input, resolveDaily);
export const listSalesDailyHistory = (caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: ImcDashHistoryEntry[] } | string>> =>
  listImcDashHistory(caller, request, resolveDaily);
