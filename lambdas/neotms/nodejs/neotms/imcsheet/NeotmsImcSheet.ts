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
import { param, pgExecute, pgExecuteCount, pgQuery, readBool, readId, readMoney, readText, sqlState, type SqlOps, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, created, notFound, ok, runDb } from "../NeotmsResult.js";
import { DateSchema, IdSchema, MoneySchema, staffRank } from "../neotms.schemas.js";
import { canUseImcSheet, canUseMiceSheet, isSheetAdmin } from "../pmsheet/NeotmsSheetAccess.js";
import { NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET, NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET } from "../../../../common/layers/nodejs/auth/NeotmsAuthorities.js";

/** 직위 서열에서 '팀장' 의 자리 (매니저 0 · 파트장 1 · 팀장 2 · 이사 3 · 대표 4). */
const TEAM_LEADER_RANK = 2;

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

/** 시트 종류 (팀장님 2026-12-10) — 프로젝트 분야 이름(PRJCAT code_name)과 같다. */
export type SheetKind = "IMC" | "MICE";
/** 시트 종류별 세부 권한 (팀장님 2026-12-17, db/051 — 예전: IMC·MICE 속성). 시트 주인 목록·고칠 자격도 이 권한을 가진 '역할'로 본다. */
export const SHEET_KIND_PERMISSION: Record<SheetKind, string> = {
  IMC: NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET,
  MICE: NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET,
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

/** 프로젝트 분야가 그 종류인가 — 분야 코드(PRJCAT)를 이름으로 찾는다 (dev 는 F4). 화면의 imc.ts 와 같은 기준. :kind 매개변수. */
const IS_KIND_PROJECT = `p.prj_field IN (SELECT c.code FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code_name = :kind)`;
/** 시트가 있는 프로젝트 (IMC·MICE) — 한 장 읽기·쓰기는 프로젝트 분야로 종류를 정한다. */
const IS_SHEET_PROJECT = `p.prj_field IN (SELECT c.code FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code_name IN ('IMC', 'MICE'))`;
const KIND_OF_PROJECT = `(SELECT c.code_name FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code = p.prj_field LIMIT 1)`;

/** :sid 가 이 프로젝트의 PM 인가 — 총괄PM·추가 총괄PM·작업 담당PM·추가 담당PM. */
const INVOLVED = (sid: string) => `(
  p.prj_pm_id = :${sid}
  OR :${sid} = ANY (p.prj_pm_extra)
  OR EXISTS (SELECT 1 FROM job j
              WHERE j.project_id = p.id AND j.deleted = false
                AND (j.job_pm_id = :${sid} OR :${sid} = ANY (j.job_pm_extra)))
)`;

/* -------------------------------------------------------------------------- */
/* 모양                                                                        */
/* -------------------------------------------------------------------------- */

export type ImcSheetPerson = { id: string; name: string | null; team: string | null; position: string | null };

export type ImcSheetProject = {
  id: string;
  prjCode: string;
  prjName: string | null;
  prjState: string | null;
  sday: string | null;
  eday: string | null;
  /** 종료 프로젝트를 연도별로 묶을 해 — 끝 날짜(없으면 시작 날짜, 없으면 만든 날)의 해. */
  year: number;
};

export type ImcSheetSubtask = { major: string; minor: string; face: string | null; faceVatIncl: boolean; real: string | null; realVatIncl: boolean };
export type ImcSheetJob = {
  id: string;
  jobCode: string | null;
  jobName: string | null;
  subtasks: ImcSheetSubtask[];
  /** MICE 시트 (2026-12-10) — 세부작업 원본(내용·단가·수량·금액·맞춤 줄·계산 설정 포함). IMC 시트에는 없다. */
  miceSubtasks?: unknown[];
  /** 작업 매출액 (부가세 포함) — MICE 산출내역서의 맞춤 줄·최종 총계 기준. */
  salesIncl?: string | null;
};

export type ImcSheetPo = {
  id: string;
  poCode: string;
  jobId: string;
  subtask: string | null;
  day: string | null;
  memo: string | null;
  /** 지출금액 — 공제 전 (po_tax_sum). */
  amount: string | null;
  /** 공제 후 금액 (po_price_sum). */
  after: string | null;
  /** 공제율 (po_tax) — 10 = 부가세 공제, 3.3 = 3.3% 공제, 0 = 미공제. */
  rate: string | null;
  approved: boolean;
  moneyState: string | null;
  /** MICE PO 칸 (db/042) — 대분류·협력업체·결제방식·지출자명. */
  major?: string | null;
  vendor?: string | null;
  payMethod?: string | null;
  spender?: string | null;
};

export type ImcSheetLine = {
  id: string;
  jobId: string | null;
  subtask: string | null;
  day: string | null;
  memo: string | null;
  amount: string | null;
  kind: "vat" | "wht" | "none";
  /** 이어진 PO — 지워진 PO 면 null(다시 PO 없는 줄). */
  poId: string | null;
};

/** MICE 시트 머리 정보 (2026-12-10) — 산출내역서·지출상세내역 위쪽 칸의 기본값. */
export type ImcSheetMiceInfo = {
  leadName: string | null;
  extraNames: string[];
  customer: string | null;
  contactName: string | null;
  contactPosition: string | null;
  contactDept: string | null;
  contactPhone: string | null;
  contactMobile: string | null;
  contactEmail: string | null;
};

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

export type ImcExtraRow = { id: string; after: string };
export type ImcSheetFormat = {
  cells: Record<string, { s?: Record<string, unknown>; n?: string; v?: string }>;
  cols: Record<string, number>;
  /** 끌어서 정한 행 높이(px, 100% 배율 기준) — 행 id → 높이. 글이 더 길면 화면이 자동으로 더 키운다 (팀장님 2026-12-22). */
  rowH?: Record<string, number>;
  colOrder?: string[];
  extraRows?: ImcExtraRow[];
  /** 산출내역서 시트 (팀장님 2026-12-09) — 만들기 전에는 없다. 모양은 EstimateSchema. */
  estimate?: ImcEstimate;
  /** 지운 빈 줄 (표 사이 빈 줄 등 행 id, 팀장님 2026-12-09). */
  hiddenRows?: string[];
  /** 예산 사용내역 끝 빈 입력 줄 수 — 없으면 기본(작업별 2·아니면 3). */
  blankTail?: number;
  /** 조건부 서식 (팀장님 2026-12-09) — PM 시트와 같은 규칙 모양(PmCondRule), 시트에 하나. */
  cf?: { rules: Record<string, unknown>[]; defaults: boolean };
};

const toProject = (row: SqlRow): ImcSheetProject => ({
  id: readId(row, "prj_id") ?? "",
  prjCode: readText(row, "prj_code") ?? "",
  prjName: readText(row, "prj_name"),
  prjState: readText(row, "prj_state"),
  sday: readText(row, "prj_sday"),
  eday: readText(row, "prj_eday"),
  year: Number(readText(row, "prj_year") ?? "0") || 0,
});

const PROJECT_COLUMNS = `
  p.id AS prj_id, p.prj_code, p.prj_name, p.prj_state, p.prj_sday, p.prj_eday,
  EXTRACT(YEAR FROM COALESCE(p.prj_eday, p.prj_sday, (p.created_at AT TIME ZONE 'Asia/Seoul')::date))::int::text AS prj_year
`;

function readSubtasks(raw: unknown): ImcSheetSubtask[] {
  if (!Array.isArray(raw)) return [];
  const str = (x: unknown): string => (typeof x === "string" ? x : x === null || x === undefined ? "" : String(x));
  const money = (x: unknown): string | null => (x === null || x === undefined || x === "" ? null : String(x));
  return raw.map((it: Record<string, unknown>) => ({
    major: str(it?.major),
    minor: str(it?.minor),
    face: money(it?.face),
    faceVatIncl: it?.faceVatIncl === true,
    real: money(it?.real),
    realVatIncl: it?.realVatIncl === true,
  }));
}

const DEDUCTS = ["vat", "wht", "none"] as const;
const toLine = (row: SqlRow): ImcSheetLine => {
  const kind = readText(row, "line_deduct");
  return {
    id: readId(row, "line_id") ?? "",
    jobId: readId(row, "job_id"),
    subtask: readText(row, "line_subtask"),
    day: readText(row, "line_day"),
    memo: readText(row, "line_memo"),
    amount: readMoney(row, "line_amount"),
    kind: (DEDUCTS as readonly string[]).includes(kind ?? "") ? (kind as ImcSheetLine["kind"]) : "vat",
    poId: readId(row, "live_po_id"),
  };
};

const LINE_COLUMNS = `
  l.id AS line_id, l.job_id, l.line_subtask, l.line_day, l.line_memo, l.line_amount, l.line_deduct,
  (SELECT po.id FROM purchase_order po WHERE po.id = l.po_id AND po.deleted = false) AS live_po_id
`;

/* -------------------------------------------------------------------------- */
/* 조회 Ops                                                                    */
/* -------------------------------------------------------------------------- */

const PeopleOps = (kind: SheetKind): SqlOps<ImcSheetPerson[]> => ({
  sql: `
    SELECT s.id, s.mgr_name, s.mgr_team, s.mgr_position
      FROM staff s
     WHERE s.deleted = false AND s.active = true
       AND EXISTS (SELECT 1 FROM sys_role_permission rp WHERE rp.role_id = s.role_id AND rp.permission = :permission)
     ORDER BY s.mgr_name NULLS LAST, s.id
  `,
  parameters: [param("permission", SHEET_KIND_PERMISSION[kind], "text")],
  mapper: (rows) =>
    rows.map((r) => ({ id: readId(r, "id") ?? "", name: readText(r, "mgr_name"), team: readText(r, "mgr_team"), position: readText(r, "mgr_position") })),
});

const StaffFactsOps = (staffId: string): SqlOps<{ position: string | null; imc: boolean; mice: boolean } | null> => ({
  sql: `
    SELECT s.mgr_position,
           EXISTS (SELECT 1 FROM sys_role_permission rp WHERE rp.role_id = s.role_id AND rp.permission = '${NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET}') AS imc,
           EXISTS (SELECT 1 FROM sys_role_permission rp WHERE rp.role_id = s.role_id AND rp.permission = '${NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET}') AS mice
      FROM staff s
     WHERE s.id = :id AND s.deleted = false
  `,
  parameters: [param("id", staffId, "id")],
  mapper: (rows) =>
    rows[0] ? { position: readText(rows[0], "mgr_position"), imc: readBool(rows[0], "imc") === true, mice: readBool(rows[0], "mice") === true } : null,
});

const ProjectsOfOps = (staffId: string, kind: SheetKind): SqlOps<ImcSheetProject[]> => ({
  sql: `
    SELECT ${PROJECT_COLUMNS}
      FROM project p
     WHERE p.deleted = false
       AND ${IS_KIND_PROJECT}
       AND ${INVOLVED("sid")}
     ORDER BY COALESCE(p.prj_sday, (p.created_at AT TIME ZONE 'Asia/Seoul')::date) DESC, p.id DESC
  `,
  parameters: [param("sid", staffId, "id"), param("kind", kind, "text")],
  mapper: (rows) => rows.map(toProject),
});

type ProjectFacts = ImcSheetProject & { pmNames: string[]; involved: boolean; kind: SheetKind; mice: ImcSheetMiceInfo };
const names = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((n): n is string => typeof n === "string") : []);

/** 프로젝트 한 건 + 부르는 사람이 PM 인가. IMC·MICE 프로젝트가 아니면 null. */
const ProjectOps = (projectId: string, callerId: string): SqlOps<ProjectFacts | null> => ({
  sql: `
    SELECT ${PROJECT_COLUMNS},
           ${INVOLVED("cid")} AS involved,
           ${KIND_OF_PROJECT} AS prj_kind,
           ARRAY(
             SELECT COALESCE(s.mgr_name, s.mgr_id)
               FROM unnest(ARRAY[p.prj_pm_id] || p.prj_pm_extra) WITH ORDINALITY AS x(sid, n)
               JOIN staff s ON s.id = x.sid
              ORDER BY x.n
           ) AS pm_names,
           (SELECT COALESCE(s.mgr_name, s.mgr_id) FROM staff s WHERE s.id = p.prj_pm_id) AS lead_name,
           ARRAY(
             SELECT COALESCE(s.mgr_name, s.mgr_id)
               FROM unnest(COALESCE(p.prj_pm_extra, ARRAY[]::bigint[])) WITH ORDINALITY AS x(sid, n)
               JOIN staff s ON s.id = x.sid
              ORDER BY x.n
           ) AS extra_names,
           p.cus_code_name,
           COALESCE(cc.cus_mgr_name, p.cus_mgr_name) AS contact_name,
           cc.cus_mgr_posi AS contact_position, cc.cus_mgr_ori AS contact_dept,
           cc.cus_mgr_phone AS contact_phone, cc.cus_mgr_hphone AS contact_mobile, cc.cus_mgr_email AS contact_email
      FROM project p
      LEFT JOIN customer_contact cc ON cc.id = p.customer_contact_id
     WHERE p.id = :pid AND p.deleted = false AND ${IS_SHEET_PROJECT}
  `,
  parameters: [param("pid", projectId, "id"), param("cid", callerId, "id")],
  mapper: (rows) => {
    const r = rows[0];
    if (!r) return null;
    return {
      ...toProject(r),
      involved: readBool(r, "involved") === true,
      kind: readText(r, "prj_kind") === "MICE" ? "MICE" : "IMC",
      pmNames: names(r["pm_names"]),
      mice: {
        leadName: readText(r, "lead_name"),
        extraNames: names(r["extra_names"]),
        customer: readText(r, "cus_code_name"),
        contactName: readText(r, "contact_name"),
        contactPosition: readText(r, "contact_position"),
        contactDept: readText(r, "contact_dept"),
        contactPhone: readText(r, "contact_phone"),
        contactMobile: readText(r, "contact_mobile"),
        contactEmail: readText(r, "contact_email"),
      },
    };
  },
});

const JobsOps = (projectId: string, kind: SheetKind): SqlOps<ImcSheetJob[]> => ({
  sql: `
    SELECT j.id, j.job_code, j.job_name, j.job_subtasks,
           (COALESCE(j.job_price_ksum, 0) + COALESCE(j.job_price_vat, 0)) AS sales_incl
      FROM job j
     WHERE j.project_id = :pid AND j.deleted = false
     ORDER BY j.id
  `,
  parameters: [param("pid", projectId, "id")],
  mapper: (rows) =>
    rows.map((r) => ({
      id: readId(r, "id") ?? "",
      jobCode: readText(r, "job_code"),
      jobName: readText(r, "job_name"),
      subtasks: readSubtasks(r["job_subtasks"]),
      ...(kind === "MICE"
        ? { miceSubtasks: Array.isArray(r["job_subtasks"]) ? (r["job_subtasks"] as unknown[]) : [], salesIncl: readMoney(r, "sales_incl") }
        : {}),
    })),
});

const PosOps = (projectId: string, kind: SheetKind): SqlOps<ImcSheetPo[]> => ({
  sql: `
    SELECT po.id, po.po_code, po.job_id, po.po_subtask, po.po_sday, po.po_name, po.po_tax_sum, po.po_price_sum,
           po.po_tax, po.po_approved, po.po_money_state, po.po_major, po.po_vendor, po.po_pay_method, po.po_spender
      FROM purchase_order po
     WHERE po.project_id = :pid AND po.deleted = false AND po.po_type = :kind
     ORDER BY po.po_sday NULLS LAST, po.id
  `,
  parameters: [param("pid", projectId, "id"), param("kind", kind, "text")],
  mapper: (rows) =>
    rows.map((r) => ({
      id: readId(r, "id") ?? "",
      poCode: readText(r, "po_code") ?? "",
      jobId: readId(r, "job_id") ?? "",
      subtask: readText(r, "po_subtask"),
      day: readText(r, "po_sday"),
      // 지출내역 = PO 의 po_name (팀장님 2026-12-08 — IMC PO 창의 지출내역 칸). 비고(po_content)와 다르다.
      memo: readText(r, "po_name"),
      amount: readMoney(r, "po_tax_sum"),
      after: readMoney(r, "po_price_sum"),
      rate: readMoney(r, "po_tax"),
      approved: readBool(r, "po_approved") === true,
      moneyState: readText(r, "po_money_state"),
      ...(kind === "MICE"
        ? { major: readText(r, "po_major"), vendor: readText(r, "po_vendor"), payMethod: readText(r, "po_pay_method"), spender: readText(r, "po_spender") }
        : {}),
    })),
});

const SalesOps = (projectId: string): SqlOps<string | null> => ({
  sql: `
    SELECT SUM(COALESCE(j.job_price_ksum, 0) + COALESCE(j.job_price_vat, 0)) AS sales
      FROM job j
     WHERE j.project_id = :pid AND j.deleted = false
  `,
  parameters: [param("pid", projectId, "id")],
  mapper: (rows) => (rows[0] ? readMoney(rows[0], "sales") : null),
});

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const FormatOps = (projectId: string): SqlOps<ImcSheetFormat> => ({
  sql: `SELECT data FROM imc_sheet_format WHERE project_id = :pid`,
  parameters: [param("pid", projectId, "id")],
  mapper: (rows) => {
    const d = asRecord(rows[0]?.["data"]);
    const cols: Record<string, number> = {};
    for (const [k, w] of Object.entries(asRecord(d["cols"]))) if (typeof w === "number") cols[k] = w;
    const rowH: Record<string, number> = {};
    for (const [k, h] of Object.entries(asRecord(d["rowH"]))) if (typeof h === "number") rowH[k] = h;
    const rawOrder = Array.isArray(d["colOrder"]) ? d["colOrder"].filter((x): x is string => typeof x === "string" && x.length > 0) : undefined;
    const rawExtra = Array.isArray(d["extraRows"])
      ? d["extraRows"].filter((x): x is ImcExtraRow => !!x && typeof x === "object" && typeof (x as ImcExtraRow).id === "string" && typeof (x as ImcExtraRow).after === "string")
      : undefined;
    return {
      cells: asRecord(d["cells"]) as ImcSheetFormat["cells"],
      cols,
      ...(Object.keys(rowH).length > 0 ? { rowH } : {}),
      ...(rawOrder && rawOrder.length > 0 ? { colOrder: rawOrder } : {}),
      ...(rawExtra ? { extraRows: rawExtra } : {}),
      ...(Array.isArray(d["hiddenRows"]) ? { hiddenRows: d["hiddenRows"].filter((x): x is string => typeof x === "string" && x.length > 0) } : {}),
      ...(typeof d["blankTail"] === "number" ? { blankTail: d["blankTail"] } : {}),
      ...(Array.isArray(asRecord(d["cf"])["rules"])
        ? { cf: { rules: (asRecord(d["cf"])["rules"] as unknown[]).filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r)), defaults: asRecord(d["cf"])["defaults"] === true } }
        : {}),
      ...(d["estimate"] && typeof d["estimate"] === "object" && !Array.isArray(d["estimate"]) ? { estimate: readEstimate(d["estimate"]) } : {}),
    };
  },
});

const LinesOps = (projectId: string): SqlOps<ImcSheetLine[]> => ({
  sql: `
    SELECT ${LINE_COLUMNS}
      FROM imc_sheet_line l
     WHERE l.project_id = :pid
     ORDER BY l.line_day NULLS LAST, l.id
  `,
  parameters: [param("pid", projectId, "id")],
  mapper: (rows) => rows.map(toLine),
});

const LineProjectOps = (lineId: string): SqlOps<string | null> => ({
  sql: `SELECT project_id FROM imc_sheet_line WHERE id = :id`,
  parameters: [param("id", lineId, "id")],
  mapper: (rows) => (rows[0] ? readId(rows[0], "project_id") : null),
});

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
export type ImcEstimate = v.InferOutput<typeof EstimateSchema>;
/** 저장된 산출내역서를 읽는다 — 모양이 어긋난 값은 빈 값으로. */
function readEstimate(raw: unknown): ImcEstimate {
  const d = asRecord(raw);
  const t = (x: unknown) => (typeof x === "string" ? x : "");
  const lines = Array.isArray(d["lines"]) ? d["lines"] : [];
  return {
    issued: t(d["issued"]),
    showMid: d["showMid"] !== false,
    showQty2: d["showQty2"] !== false,
    adminRate: t(d["adminRate"]),
    profitRate: t(d["profitRate"]),
    roundUnit: t(d["roundUnit"]),
    budget: t(d["budget"]),
    lines: lines.map((x) => {
      const l = asRecord(x);
      return {
        key: t(l["key"]),
        jobId: t(l["jobId"]),
        major: t(l["major"]),
        minor: t(l["minor"]),
        mid: t(l["mid"]),
        amount: t(l["amount"]),
        price: t(l["price"]),
        qty: t(l["qty"]),
        unit: t(l["unit"]),
        qty2: t(l["qty2"]),
        unit2: t(l["unit2"]),
        note: t(l["note"]),
      };
    }),
  };
}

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
    const hasOrder = input.colOrder !== undefined;
    const hasExtra = input.extraRows !== undefined;
    const hasEstimate = input.estimate !== undefined;
    const hasHidden = input.hiddenRows !== undefined;
    const hasTail = input.blankTail !== undefined;
    const hasCf = input.cf !== undefined;
    await pgExecuteCount({
      sql: `
        INSERT INTO imc_sheet_format (project_id, data, updated_at, updated_by)
        VALUES (
          :pid,
          jsonb_strip_nulls(jsonb_build_object(
            'cells', :cset,
            'cols', :colset,
            'rowH', :rowset,
            'colOrder', CASE WHEN :hasOrder THEN :colOrder ELSE NULL END,
            'extraRows', CASE WHEN :hasExtra THEN :extraRows ELSE NULL END,
            'estimate', CASE WHEN :hasEstimate THEN :estimate ELSE NULL END,
            'hiddenRows', CASE WHEN :hasHidden THEN :hiddenRows ELSE NULL END,
            'blankTail', CASE WHEN :hasTail THEN :blankTail ELSE NULL END,
            'cf', CASE WHEN :hasCf THEN :cf ELSE NULL END
          )),
          now(),
          :by
        )
        ON CONFLICT (project_id) DO UPDATE SET
          data = jsonb_strip_nulls(jsonb_build_object(
            'cells', (COALESCE(imc_sheet_format.data->'cells', '{}'::jsonb) || :cset) - :cdel,
            'cols',  (COALESCE(imc_sheet_format.data->'cols',  '{}'::jsonb) || :colset) - :coldel,
            'rowH',  (COALESCE(imc_sheet_format.data->'rowH',  '{}'::jsonb) || :rowset) - :rowdel,
            'colOrder', CASE WHEN :hasOrder THEN :colOrder ELSE imc_sheet_format.data->'colOrder' END,
            'extraRows', CASE WHEN :hasExtra THEN :extraRows ELSE imc_sheet_format.data->'extraRows' END,
            'estimate', CASE WHEN :hasEstimate THEN :estimate ELSE imc_sheet_format.data->'estimate' END,
            'hiddenRows', CASE WHEN :hasHidden THEN :hiddenRows ELSE imc_sheet_format.data->'hiddenRows' END,
            'blankTail', CASE WHEN :hasTail THEN :blankTail ELSE imc_sheet_format.data->'blankTail' END,
            'cf', CASE WHEN :hasCf THEN :cf ELSE imc_sheet_format.data->'cf' END
          )),
          updated_at = now(),
          updated_by = :by
      `,
      parameters: [
        param("pid", projectId, "id"),
        param("cset", cells.set, "json"),
        param("cdel", cells.del, "textArray"),
        param("colset", cols.set, "json"),
        param("coldel", cols.del, "textArray"),
        param("rowset", rows.set, "json"),
        param("rowdel", rows.del, "textArray"),
        param("hasOrder", hasOrder),
        param("colOrder", input.colOrder ?? null, "json"),
        param("hasExtra", hasExtra),
        param("extraRows", input.extraRows ?? null, "json"),
        param("hasEstimate", hasEstimate),
        param("estimate", input.estimate ?? null, "json"),
        param("hasHidden", hasHidden),
        param("hiddenRows", input.hiddenRows ?? null, "json"),
        param("hasTail", hasTail),
        param("blankTail", input.blankTail ?? null, "json"),
        param("hasCf", hasCf),
        param("cf", input.cf ?? null, "json"),
        param("by", caller.mgrId),
      ],
    });
    return ok((await pgQuery(FormatOps(projectId))).data);
  });
}

/** 줄의 작업·PO 가 이 프로젝트 것인지 — 아니면 거절 글. PO 는 시트 종류(IMC·MICE)의 PO 여야 한다. */
async function checkRefs(projectId: string, input: ImcSheetLineInput, kind: SheetKind = "IMC"): Promise<string | null> {
  if (input.jobId) {
    const hit = await pgQuery({
      sql: `SELECT 1 FROM job WHERE id = :jid AND project_id = :pid AND deleted = false`,
      parameters: [param("jid", input.jobId, "id"), param("pid", projectId, "id")],
      mapper: (rows) => rows.length > 0,
    });
    if (!hit.data) return "그 작업은 이 프로젝트의 작업이 아닙니다.";
  }
  if (input.poId) {
    const hit = await pgQuery({
      sql: `SELECT 1 FROM purchase_order WHERE id = :po AND project_id = :pid AND deleted = false AND po_type = :kind`,
      parameters: [param("po", input.poId, "id"), param("pid", projectId, "id"), param("kind", kind, "text")],
      mapper: (rows) => rows.length > 0,
    });
    if (!hit.data) return `그 PO 는 이 프로젝트의 ${kind} PO 가 아닙니다.`;
  }
  return null;
}

const UNIQUE_VIOLATION = "23505";
const PO_TAKEN: ResponseData<string> = { status: 409, body: "그 PO 는 이미 다른 줄에 이어져 있습니다." };

/** 줄에 쓸 열 — 들어온 것만. */
function lineAssignments(input: ImcSheetLineInput) {
  const cols: { column: string; kind: "id" | "text" | "date" | "money"; value: unknown }[] = [];
  if (input.jobId !== undefined) cols.push({ column: "job_id", kind: "id", value: input.jobId });
  if (input.subtask !== undefined) cols.push({ column: "line_subtask", kind: "text", value: input.subtask || null });
  if (input.day !== undefined) cols.push({ column: "line_day", kind: "date", value: input.day });
  if (input.memo !== undefined) cols.push({ column: "line_memo", kind: "text", value: input.memo || null });
  if (input.amount !== undefined) cols.push({ column: "line_amount", kind: "money", value: input.amount });
  if (input.kind !== undefined) cols.push({ column: "line_deduct", kind: "text", value: input.kind });
  if (input.poId !== undefined) cols.push({ column: "po_id", kind: "id", value: input.poId });
  return cols;
}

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
      const row = await pgExecute({
        sql: `
          WITH ins AS (
            INSERT INTO imc_sheet_line (project_id, created_by${cols.map((c) => `, ${c.column}`).join("")})
            VALUES (:pid, :actor${cols.map((c) => `, :${c.column}`).join("")})
            RETURNING *
          )
          SELECT ${LINE_COLUMNS} FROM ins l
        `,
        parameters: [param("pid", projectId, "id"), param("actor", caller.mgrId, "text"), ...cols.map((c) => param(c.column, c.value, c.kind))],
        mapper: (rows) => (rows[0] ? toLine(rows[0]) : null),
      });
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
      const row = await pgExecute({
        sql: `
          WITH up AS (
            UPDATE imc_sheet_line
               SET ${cols.map((c) => `${c.column} = :${c.column}`).join(", ")}, updated_at = now(), updated_by = :actor
             WHERE id = :id
            RETURNING *
          )
          SELECT ${LINE_COLUMNS} FROM up l
        `,
        parameters: [param("id", lineId, "id"), param("actor", caller.mgrId, "text"), ...cols.map((c) => param(c.column, c.value, c.kind))],
        mapper: (rows) => (rows[0] ? toLine(rows[0]) : null),
      });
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
    await pgExecuteCount({ sql: `DELETE FROM imc_sheet_line WHERE id = :id`, parameters: [param("id", lineId, "id")] });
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
    await pgExecuteCount({
      sql: `
        INSERT INTO imc_cell_history (project_id, sheet, cell_key, cell_addr, old_value, new_value, changed_by)
        SELECT :pid, x.sheet, x.key, x.addr, NULLIF(x.old, ''), NULLIF(x.new, ''), :actor
          FROM jsonb_to_recordset(:entries) AS x(sheet text, key text, addr text, old text, new text)
         WHERE NULLIF(x.old, '') IS DISTINCT FROM NULLIF(x.new, '')
      `,
      parameters: [param("pid", projectId, "id"), param("entries", input.entries, "json"), param("actor", caller.mgrId, "text")],
    });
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
    const rows = await pgQuery({
      sql: `
        SELECT to_char(h.changed_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') AS changed_at,
               h.changed_by, s.mgr_name AS changed_by_name, h.cell_addr, h.old_value, h.new_value
          FROM imc_cell_history h
          LEFT JOIN staff s ON s.mgr_id = h.changed_by AND s.deleted = false
         WHERE h.project_id = :pid AND h.sheet = :sheet AND h.cell_key = :key
         ORDER BY h.changed_at DESC, h.id DESC
         LIMIT 200
      `,
      parameters: [param("pid", projectId, "id"), param("sheet", sheet, "text"), param("key", key, "text")],
      mapper: (rs: SqlRow[]) =>
        rs.map((row) => ({
          changedAt: readText(row, "changed_at") ?? "",
          changedBy: readText(row, "changed_by"),
          changedByName: readText(row, "changed_by_name"),
          addr: readText(row, "cell_addr"),
          oldValue: readText(row, "old_value"),
          newValue: readText(row, "new_value"),
        })),
    });
    return ok({ items: rows.data });
  });
}
