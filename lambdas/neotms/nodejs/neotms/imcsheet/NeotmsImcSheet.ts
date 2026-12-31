// SPDX-License-Identifier: MIT
//
// IMC 업무 워크시트 (팀장님 2026-12-08, db/033_staff_team_imc_sheet.sql).
//
// IMC 는 한 해 20개 남짓의 프로젝트를 하므로 프로젝트마다 시트가 하나다. 시트는 따로 입력하지 않고 이미 있는 것을 모아 보여 준다:
//   - 위쪽 '프로젝트 수익 관리 현황' = 그 프로젝트 작업들의 세부작업(job.job_subtasks) — 대분류·소분류·액면 예산·실 예산·잔액.
//   - 아래쪽 '예산 사용내역' = 그 프로젝트의 IMC PO + 시트에 먼저 적어 둔 줄(imc_sheet_line).
//     줄에서 [등록] 으로 PO 를 만들면 줄의 po_id 가 그 PO 를 가리키고, 그 뒤로는 PO 값을 보여 준다.
//
// 누가:
//   - 보기: IMC 속성(직무 IMC)이 있는 사람과 관리자 — 다른 IMC 직원의 시트도 본다.
//   - 고치기: 관리자, 또는 IMC 직원 중 그 프로젝트의 PM(총괄PM·작업 담당PM, 추가 PM 포함)이거나 직위가 팀장 이상인 사람.
//   PO 자체를 만들고 고치는 것은 지금처럼 PO 화면·PO 권한이 정한다 — 이 파일은 줄과 '어떤 PO 에 이어졌는가' 만 쓴다.
//
// MICE 업무 워크시트 (팀장님 2026-12-10)도 같은 길을 쓴다 — 프로젝트 분야가 MICE 면 MICE 시트(산출내역서·지출상세내역),
// 보기·고치기는 MICE 속성으로 본다(IMC 와 같은 규칙). 목록·사람 고르기는 ?kind=MICE, 시트 한 장은 프로젝트 분야로 정한다.
// 저장 표(imc_sheet_line·imc_sheet_format·imc_cell_history)는 둘이 함께 쓴다 — DB 구조 변경 없음.

import * as v from "valibot";
import { pgExecute, pgExecuteCount, pgQuery, sqlState } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, created, notFound, ok, runDb } from "../NeotmsResult.js";
import { DateSchema, IdSchema, MoneySchema, staffRank } from "../neotms.schemas.js";
import { canUseImcSheet, canUseMiceSheet, isSheetAdmin } from "../pmsheet/NeotmsSheetAccess.js";
import {
  DEDUCTS,
  FormatOps,
  ImcCellHistoryInsertOps,
  ImcCellHistoryListOps,
  ImcSheetFormat,
  ImcSheetFormatSaveOps,
  ImcSheetJob,
  ImcSheetLine,
  ImcSheetLineDeleteOps,
  ImcSheetLineInsertOps,
  ImcSheetLineUpdateOps,
  ImcSheetMiceInfo,
  ImcSheetPerson,
  ImcSheetPo,
  ImcSheetProject,
  JobsOps,
  lineAssignments,
  LineJobBelongsOps,
  LinePoBelongsOps,
  LineProjectOps,
  LinesOps,
  PeopleOps,
  PosOps,
  ProjectOps,
  ProjectsOfOps,
  SalesOps,
  SheetKind,
  StaffFactsOps,
} from "./NeotmsImcSheet.dbops.js";

/**
 * Where 팀장 sits in the rank order. Derived, not written as a number: 국장 was inserted above it on
 * 2026-12-31 and the planned move to L1..L6 codes will renumber the list again (see
 * STAFF_POSITIONS), either of which would have left a literal 2 pointing at the wrong rank while
 * still compiling and still passing an equality test.
 */
const TEAM_LEADER_RANK = staffRank("팀장");

/* -------------------------------------------------------------------------- */
/* 권한 — 순수 함수라 데이터베이스 없이 시험한다                                  */
/* -------------------------------------------------------------------------- */

/**
 * 이 프로젝트 시트를 고칠 수 있는가 (팀장님 2026-12-08).
 * 팀장이 아닌 IMC 직원은 자기 프로젝트만, 팀장 이상인 IMC 직원은 다른 사람 프로젝트도. 관리자는 모두.
 */
export const mayEditImcSheet = (who: { admin: boolean; imc: boolean; involved: boolean; position: string | null }): boolean =>
  who.admin || (who.imc && (who.involved || staffRank(who.position) >= TEAM_LEADER_RANK));

const FORBIDDEN_VIEW: ResponseData<string> = { status: 403, body: "IMC·MICE 업무 워크시트는 해당 세부 권한이 있는 역할과 시스템관리자만 볼 수 있습니다." };
const FORBIDDEN_EDIT: ResponseData<string> = {
  status: 403,
  body: "이 시트는 고칠 수 없습니다 — 다른 사람의 업무 워크시트는 그 프로젝트의 PM 이나 팀장 이상만 고칠 수 있습니다.",
};

/** ?kind= 읽기 — 없거나 모르는 값이면 IMC (예전 화면 그대로). */
export const readSheetKind = (raw: string | undefined): SheetKind => ((raw ?? "").trim().toUpperCase() === "MICE" ? "MICE" : "IMC");
/** 이 종류의 시트를 볼 수 있는가. */
export const canUseSheetKind = (caller: Parameters<typeof canUseImcSheet>[0], kind: SheetKind): boolean =>
  kind === "MICE" ? canUseMiceSheet(caller) : canUseImcSheet(caller);
/** IMC·MICE 시트 중 하나라도 — 줄·서식·기록 같은 함께 쓰는 길의 문. 프로젝트 종류는 editRight 가 다시 본다. */
const canUseSomeKind = (caller: Parameters<typeof canUseImcSheet>[0]): boolean => canUseImcSheet(caller) || canUseMiceSheet(caller);

/* -------------------------------------------------------------------------- */
/* SQL 조각                                                                    */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* 모양                                                                        */
/* -------------------------------------------------------------------------- */

export type ImcSheetView = {
  project: ImcSheetProject & { pmNames: string[] };
  /** 시트 종류 — 프로젝트 분야 (2026-12-10). */
  kind: SheetKind;
  /** MICE 시트만. */
  mice?: ImcSheetMiceInfo;
  mayEdit: boolean;
  jobs: ImcSheetJob[];
  pos: ImcSheetPo[];
  lines: ImcSheetLine[];
  /** 작업 매출액 합계 — 부가세 포함가 (job_price_ksum + job_price_vat, 팀장님 2026-12-08). */
  salesIncl: string | null;
  /** 시트 서식 (db/034) — { cells, cols }. */
  format: ImcSheetFormat;
};

/* -------------------------------------------------------------------------- */
/* 조회 Ops                                                                    */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* 입력 스키마                                                                 */
/* -------------------------------------------------------------------------- */

const settable = <S extends v.GenericSchema>(schema: S) => v.optional(v.nullable(schema));
const text = (max: number) => v.pipe(v.string(), v.trim(), v.maxLength(max));

export const ImcSheetLineSchema = v.object({
  jobId: settable(IdSchema),
  subtask: settable(text(100)),
  day: settable(DateSchema),
  memo: settable(text(1000)),
  amount: settable(MoneySchema),
  kind: v.optional(v.picklist(DEDUCTS)),
  /** [등록] 으로 만든 PO — 같은 프로젝트의 IMC PO 여야 한다. null = 이음 풀기. */
  poId: settable(IdSchema),
});
export type ImcSheetLineInput = v.InferOutput<typeof ImcSheetLineSchema>;

/* -------------------------------------------------------------------------- */
/* 매니저                                                                      */
/* -------------------------------------------------------------------------- */

const ID = /^\d{1,19}$/;

/** 그 종류의 직원인가 (IMC 속성 / MICE 속성). */
const ofKind = (facts: { imc: boolean; mice: boolean } | null, kind: SheetKind): boolean => (kind === "MICE" ? facts?.mice === true : facts?.imc === true);

/**
 * 부르는 사람이 이 프로젝트를 보고·고칠 수 있는가. 프로젝트가 IMC·MICE 가 아니거나, 그 종류의 시트를 볼 수 없으면 null
 * (IMC 직원이 MICE 프로젝트 시트를 열 수 없게 — 2026-12-10).
 */
async function editRight(caller: NeotmsCaller, projectId: string): Promise<{ may: boolean; kind: SheetKind } | null> {
  const project = (await pgQuery(ProjectOps(projectId, caller.staffId))).data;
  if (!project || !canUseSheetKind(caller, project.kind)) return null;
  const facts = (await pgQuery(StaffFactsOps(caller.staffId))).data;
  return {
    kind: project.kind,
    may: mayEditImcSheet({ admin: isSheetAdmin(caller), imc: ofKind(facts, project.kind), involved: project.involved, position: facts?.position ?? null }),
  };
}

/** GET /api/v0/imc-sheet/people?kind= — 사람 고르기 목록(그 종류의 직원: IMC 또는 MICE). */
export async function listImcSheetPeople(caller: NeotmsCaller, request?: RequestData): Promise<ResponseData<{ items: ImcSheetPerson[] } | string>> {
  const kind = readSheetKind(request?.queryParams["kind"]);
  if (!canUseSheetKind(caller, kind)) return FORBIDDEN_VIEW;
  return runDb("imc sheet people", async () => ok({ items: (await pgQuery(PeopleOps(kind))).data }));
}

/**
 * GET /api/v0/imc-sheet/projects?staffId=&kind= — 그 사람이 PM 인 그 종류의 프로젝트 (없으면 부르는 사람).
 * PM = 총괄PM·담당PM(추가 PM)·작업 담당PM (팀장님 2026-12-10 — MICE 도 같은 기준).
 */
export async function listImcSheetProjects(caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: ImcSheetProject[] } | string>> {
  const kind = readSheetKind(request.queryParams["kind"]);
  if (!canUseSheetKind(caller, kind)) return FORBIDDEN_VIEW;
  const raw = (request.queryParams["staffId"] ?? "").trim();
  if (raw && !ID.test(raw)) return badRequest("staffId 가 올바르지 않습니다.");
  const staffId = raw || caller.staffId;
  return runDb("imc sheet projects", async () => ok({ items: (await pgQuery(ProjectsOfOps(staffId, kind))).data }));
}

/** GET /api/v0/imc-sheet/projects/:id — 시트 한 장 (종류는 프로젝트 분야로). */
export async function readImcSheet(caller: NeotmsCaller, projectId: string): Promise<ResponseData<ImcSheetView | string>> {
  if (!canUseSomeKind(caller)) return FORBIDDEN_VIEW;
  return runDb("imc sheet read", async () => {
    const project = (await pgQuery(ProjectOps(projectId, caller.staffId))).data;
    if (!project) return notFound("IMC project");
    if (!canUseSheetKind(caller, project.kind)) return FORBIDDEN_VIEW;
    const [facts, jobs, pos, lines, sales, format] = await Promise.all([
      pgQuery(StaffFactsOps(caller.staffId)),
      pgQuery(JobsOps(projectId, project.kind)),
      pgQuery(PosOps(projectId, project.kind)),
      pgQuery(LinesOps(projectId)),
      pgQuery(SalesOps(projectId)),
      pgQuery(FormatOps(projectId)),
    ]);
    const { involved, kind, mice, ...rest } = project;
    return ok({
      project: rest,
      kind,
      ...(kind === "MICE" ? { mice } : {}),
      mayEdit: mayEditImcSheet({ admin: isSheetAdmin(caller), imc: ofKind(facts.data, kind), involved, position: facts.data?.position ?? null }),
      jobs: jobs.data,
      pos: pos.data,
      lines: lines.data,
      salesIncl: sales.data,
      format: format.data,
    });
  });
}

/* -------------------------------------------------------------------------- */
/* 서식 (db/034, 팀장님 2026-12-08)                                             */
/* -------------------------------------------------------------------------- */

// 산출내역서 칸 열쇠는 줄 열쇠(작업 id·대분류·소분류)를 품어 길다 — 300 까지 (2026-12-09).
const CELL_KEY = v.pipe(v.string(), v.minLength(1), v.maxLength(300));
const StyleValue = v.union([v.string(), v.number(), v.boolean(), v.null()]);
const ColKey = v.pipe(v.string(), v.minLength(1), v.maxLength(16));
const ExtraRowSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1), v.maxLength(40)),
  after: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
});
/*
 * 산출내역서 (팀장님 2026-12-09) — imc_sheet_format.data.estimate (jsonb, 표 구조 변경 없음).
 * 줄: 세부작업에서 가져온 대분류·소분류·금액(액면 예산 공급가) + 사람이 넣는 중분류·단가·수량·단위·2차 수량·단위·비고.
 * 값은 모두 글자(빈 값은 '') — jsonb_strip_nulls 가 null 을 지우므로 null 을 쓰지 않는다.
 */
const EstText = (max: number) => v.pipe(v.string(), v.maxLength(max));
const EstimateLineSchema = v.object({
  key: EstText(80),
  jobId: EstText(40),
  major: EstText(200),
  minor: EstText(200),
  mid: EstText(200),
  amount: EstText(40),
  price: EstText(40),
  qty: EstText(40),
  unit: EstText(20),
  qty2: EstText(40),
  unit2: EstText(20),
  note: EstText(500),
});
const EstimateSchema = v.object({
  issued: EstText(20),
  showMid: v.boolean(),
  showQty2: v.boolean(),
  adminRate: EstText(10),
  profitRate: EstText(10),
  roundUnit: EstText(12),
  budget: EstText(40),
  lines: v.pipe(v.array(EstimateLineSchema), v.maxLength(1000)),
});
export const ImcSheetFormatPatchSchema = v.object({
  /** 칸 서식·메모·미연동 자유 셀 값 — null 이면 그 칸 서식을 지운다. */
  cells: v.optional(
    v.pipe(
      v.record(
        CELL_KEY,
        v.nullable(
          v.object({
            s: v.optional(v.record(v.pipe(v.string(), v.maxLength(30)), StyleValue)),
            n: v.optional(v.pipe(v.string(), v.maxLength(2000))),
            v: v.optional(v.pipe(v.string(), v.maxLength(2000))),
          }),
        ),
      ),
      v.check((r) => Object.keys(r).length <= 5000, "한 번에 고칠 수 있는 칸이 너무 많습니다."),
    ),
  ),
  /** 열 폭(px) — null 이면 기본 폭. */
  cols: v.optional(v.record(ColKey, v.nullable(v.pipe(v.number(), v.minValue(12), v.maxValue(2000))))),
  /** 행 높이(px) — 행 id 별, null 이면 자동 높이로 (팀장님 2026-12-22). */
  rowH: v.optional(
    v.pipe(
      v.record(v.pipe(v.string(), v.minLength(1), v.maxLength(80)), v.nullable(v.pipe(v.number(), v.minValue(8), v.maxValue(1000)))),
      v.check((r) => Object.keys(r).length <= 2000, "한 번에 고칠 수 있는 행이 너무 많습니다."),
    ),
  ),
  /** 열 순서(중간 열 추가·삭제, 팀장님 2026-12-08) — 있으면 덮어쓴다. */
  colOrder: v.optional(v.pipe(v.array(ColKey), v.maxLength(60))),
  /** 미연동 자유 행 목록 — 있으면 덮어쓴다. */
  extraRows: v.optional(v.pipe(v.array(ExtraRowSchema), v.maxLength(200))),
  /** 산출내역서 — 있으면 통째로 덮어쓰고, null 이면 지운다 (팀장님 2026-12-09). */
  estimate: v.optional(v.nullable(EstimateSchema)),
  /** 지운 빈 줄 목록 — 있으면 덮어쓴다 (팀장님 2026-12-09). */
  hiddenRows: v.optional(v.pipe(v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(80))), v.maxLength(100))),
  /** 끝 빈 입력 줄 수 — null 이면 기본으로. */
  blankTail: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(20)))),
  /** 조건부 서식 — 있으면 통째로 덮어쓰고, null 이면 지운다 (팀장님 2026-12-09). 규칙 모양은 화면(PM 시트와 같음)이 정한다. */
  cf: v.optional(
    v.nullable(
      v.pipe(
        v.object({ rules: v.pipe(v.array(v.record(v.string(), v.unknown())), v.maxLength(50)), defaults: v.boolean() }),
        v.check((x) => JSON.stringify(x).length <= 100_000, "조건부 서식이 너무 큽니다."),
      ),
    ),
  ),
});
export type ImcSheetFormatPatch = v.InferOutput<typeof ImcSheetFormatPatchSchema>;

/** 바꿀 것(set)·지울 것(del)으로 나눈다. 순수 함수 (시험용). */
export function splitPatch<T>(rec: Record<string, T | null> | undefined): { set: Record<string, T>; del: string[] } {
  const set: Record<string, T> = {};
  const del: string[] = [];
  for (const [k, val] of Object.entries(rec ?? {})) {
    if (val === null) del.push(k);
    else set[k] = val;
  }
  return { set, del };
}

export async function patchImcSheetFormat(caller: NeotmsCaller, projectId: string, input: ImcSheetFormatPatch): Promise<ResponseData<ImcSheetFormat | string>> {
  if (!canUseSomeKind(caller)) return FORBIDDEN_VIEW;
  return runDb("imc sheet format", async () => {
    const right = await editRight(caller, projectId);
    if (!right) return notFound("IMC project");
    if (!right.may) return FORBIDDEN_EDIT;
    const cells = splitPatch(input.cells);
    const cols = splitPatch(input.cols);
    const rows = splitPatch(input.rowH);
    await pgExecuteCount(ImcSheetFormatSaveOps(projectId, input, cells, cols, rows, caller.mgrId));
    return ok((await pgQuery(FormatOps(projectId))).data);
  });
}

/** 줄의 작업·PO 가 이 프로젝트 것인지 — 아니면 거절 글. PO 는 시트 종류(IMC·MICE)의 PO 여야 한다. */
async function checkRefs(projectId: string, input: ImcSheetLineInput, kind: SheetKind = "IMC"): Promise<string | null> {
  if (input.jobId) {
    const hit = await pgQuery(LineJobBelongsOps(input.jobId, projectId));
    if (!hit.data) return "그 작업은 이 프로젝트의 작업이 아닙니다.";
  }
  if (input.poId) {
    const hit = await pgQuery(LinePoBelongsOps(input.poId, projectId, kind));
    if (!hit.data) return `그 PO 는 이 프로젝트의 ${kind} PO 가 아닙니다.`;
  }
  return null;
}

const UNIQUE_VIOLATION = "23505";
const PO_TAKEN: ResponseData<string> = { status: 409, body: "그 PO 는 이미 다른 줄에 이어져 있습니다." };

/** POST /api/v0/imc-sheet/projects/:id/lines — 줄 하나 만들기. */
export async function createImcSheetLine(caller: NeotmsCaller, projectId: string, input: ImcSheetLineInput): Promise<ResponseData<ImcSheetLine | string>> {
  if (!canUseSomeKind(caller)) return FORBIDDEN_VIEW;
  return runDb("imc sheet line create", async () => {
    const right = await editRight(caller, projectId);
    if (!right) return notFound("IMC project");
    if (!right.may) return FORBIDDEN_EDIT;
    const bad = await checkRefs(projectId, input, right.kind);
    if (bad) return badRequest(bad);
    const cols = lineAssignments(input);
    try {
      const row = await pgExecute(ImcSheetLineInsertOps(projectId, cols, caller.mgrId));
      return row.data ? created(row.data) : badRequest("줄을 만들지 못했습니다.");
    } catch (err) {
      if (sqlState(err) === UNIQUE_VIOLATION) return PO_TAKEN;
      throw err;
    }
  });
}

/** PATCH /api/v0/imc-sheet/lines/:id — 줄 고치기 (들어온 칸만). */
export async function updateImcSheetLine(caller: NeotmsCaller, lineId: string, input: ImcSheetLineInput): Promise<ResponseData<ImcSheetLine | string>> {
  if (!canUseSomeKind(caller)) return FORBIDDEN_VIEW;
  const cols = lineAssignments(input);
  if (cols.length === 0) return badRequest("고칠 칸이 없습니다.");
  return runDb("imc sheet line update", async () => {
    const projectId = (await pgQuery(LineProjectOps(lineId))).data;
    if (!projectId) return notFound("IMC sheet line");
    const right = await editRight(caller, projectId);
    if (!right) return notFound("IMC project");
    if (!right.may) return FORBIDDEN_EDIT;
    const bad = await checkRefs(projectId, input, right.kind);
    if (bad) return badRequest(bad);
    try {
      const row = await pgExecute(ImcSheetLineUpdateOps(lineId, cols, caller.mgrId));
      return row.data ? ok(row.data) : notFound("IMC sheet line");
    } catch (err) {
      if (sqlState(err) === UNIQUE_VIOLATION) return PO_TAKEN;
      throw err;
    }
  });
}

/** DELETE /api/v0/imc-sheet/lines/:id — 줄 지우기. 이어진 PO 는 그대로 남는다(시트에 PO 줄로 다시 보인다). */
export async function deleteImcSheetLine(caller: NeotmsCaller, lineId: string): Promise<ResponseData<string>> {
  if (!canUseSomeKind(caller)) return FORBIDDEN_VIEW;
  return runDb("imc sheet line delete", async () => {
    const projectId = (await pgQuery(LineProjectOps(lineId))).data;
    if (!projectId) return notFound("IMC sheet line");
    const right = await editRight(caller, projectId);
    if (!right) return notFound("IMC project");
    if (!right.may) return FORBIDDEN_EDIT;
    await pgExecuteCount(ImcSheetLineDeleteOps(lineId));
    return { status: 204, body: "" };
  });
}

/* -------------------------------------------------------------------------- */
/* 셀 수정 기록 (팀장님 2026-12-09, db/036_imc_cell_history)                    */
/* -------------------------------------------------------------------------- */

export type ImcCellHistoryEntry = {
  changedAt: string;
  changedBy: string | null;
  changedByName: string | null;
  addr: string | null;
  oldValue: string | null;
  newValue: string | null;
};

const HistoryText = v.nullable(v.pipe(v.string(), v.maxLength(2000)));
export const ImcCellHistoryPostSchema = v.object({
  entries: v.pipe(
    v.array(
      v.object({
        sheet: v.picklist(["project", "estimate"]),
        key: CELL_KEY,
        addr: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(20)))),
        old: HistoryText,
        new: HistoryText,
      }),
    ),
    v.minLength(1),
    v.maxLength(500),
  ),
});
export type ImcCellHistoryPost = v.InferOutput<typeof ImcCellHistoryPostSchema>;

/**
 * POST /api/v0/imc-sheet/projects/:id/history — 화면이 칸 값을 바꾼 뒤 바뀐 칸들을 남긴다.
 * 이전 값과 새 값이 같으면(빈칸끼리 포함) 남기지 않는다. 기록은 덤이라 화면은 실패해도 저장을 되돌리지 않는다.
 */
export async function postImcCellHistory(caller: NeotmsCaller, projectId: string, input: ImcCellHistoryPost): Promise<ResponseData<string>> {
  if (!canUseSomeKind(caller)) return FORBIDDEN_VIEW;
  return runDb("imc cell history", async () => {
    const right = await editRight(caller, projectId);
    if (!right) return notFound("IMC project");
    if (!right.may) return FORBIDDEN_EDIT;
    await pgExecuteCount(ImcCellHistoryInsertOps(projectId, input.entries, caller.mgrId));
    return { status: 204, body: "" };
  });
}

/** GET /api/v0/imc-sheet/projects/:id/history?sheet=&key= — 한 칸의 기록, 최근 것부터 (최대 200). */
export async function listImcCellHistory(caller: NeotmsCaller, projectId: string, request: RequestData): Promise<ResponseData<{ items: ImcCellHistoryEntry[] } | string>> {
  if (!canUseSomeKind(caller)) return FORBIDDEN_VIEW;
  const sheet = request.queryParams["sheet"] === "estimate" ? "estimate" : "project";
  const key = (request.queryParams["key"] ?? "").trim();
  if (!key || key.length > 300) return badRequest("key 가 올바르지 않습니다.");
  return runDb("imc cell history list", async () => {
    const right = await editRight(caller, projectId);
    if (!right) return notFound("IMC project");
    const rows = await pgQuery(ImcCellHistoryListOps(projectId, sheet, key));
    return ok({ items: rows.data });
  });
}

export type ImcEstimate = v.InferOutput<typeof EstimateSchema>;
