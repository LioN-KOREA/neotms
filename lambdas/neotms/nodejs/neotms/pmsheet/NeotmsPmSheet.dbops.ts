// SPDX-License-Identifier: MIT
//
// The PM work sheet ("나의 업무" v2) - one row per JOB, per-JOB handover, notifications.
//
// See db/009_pm_sheet.sql for the tables and for why this is a parallel model next to the PO-level
// workspace (workspace/) rather than a re-keying of it.
//
// ## Which jobs are on a sheet
//
// A job is on staff S's sheet when either
//   * its LATEST job_handover is to S and was accepted (status 1), or
//   * it has never been handed over per job, its job_pm_id is S and its project was accepted
//     (project.acceptance_status = 1) - the project-level acceptance that predates this module, so
//     every job already on the PO-level workspace is also here from day one.
// A job the PM removed from the sheet (pm_sheet_row.hidden) is left out.
//
// A RE-handover (db/012: job_handover.rehandover - the job was already on the receiver's sheet when
// it was sent) that is still waiting or was sent back for revision does not count as "the latest
// handover": the job stays where it is while the re-handover is only a request to confirm.
//
// ## Changed cells (db/012)
//
// pm_sheet_seen holds, per owner and job, the linked values as the owner last confirmed them
// (`sheetSnapshot`). A row's `changedKeys` are the linked columns whose value differs now.
//
// ## Translator and reviewer
//
// The sheet shows a translator PO and a reviewer PO on the same line. The reviewer PO is the first
// live PO of the job whose work code is 감수 (WORK_CODE_REVIEW); the translator PO is the first live
// PO that is not.
// "Live" = not deleted and not cancelled. A job with more POs than that shows the first of each
// kind; the PO screen remains the place for the rest.

import { PROJECT_STATE_ACTIVE, PROJECT_STATE_DONE, PROJECT_STATE_IMC_DONE, PROJECT_STATE_IMC_ENDED, PROJECT_STATE_DONE_LEGACY, PROJECT_STATE_HOLD } from "../NeotmsProjectStates.js";
import { KIND_OF_PROJECT } from "../imcsheet/NeotmsImcSheet.dbops.js";
import { WORK_CODE_REVIEW } from "../NeotmsWorkCodes.js";
import { PM_STATES } from "./NeotmsPmSheet.schemas.js";
import { type SqlOps, type SqlRow, param, readBool, readId, readInt, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";

/* -------------------------------------------------------------------------- */
/* Shapes                                                                     */
/* -------------------------------------------------------------------------- */

export type PmPoBrief = {
  poId: string;
  poCode: string;
  translatorId: string | null;
  tranName: string | null;
  volume: string | null;
  eday: string | null;
  edayTime: string | null;
  approved: boolean;
  moneyState: string | null;
  coinCode: string | null;
};

export type PmSheetRow = {
  jobId: string;
  jobCode: string;
  jobName: string | null;
  workCode: string | null;
  jobType: string | null;
  slang: string | null;
  elang: string | null;
  jobVolume: string | null;
  jobEday: string | null;
  jobEdayTime: string | null;
  jobState: string | null;
  /** 작업 그룹 (db/014) — 시트 라벨의 '동일 그룹' 배치·취합에 쓴다 (2026-11-30). */
  jobGroup: string | null;
  projectId: string;
  prjCode: string;
  prjName: string | null;
  prjState: string | null;
  customerId: string | null;
  cusCodeName: string | null;
  cusMgrName: string | null;
  prjMgrName: string | null;
  handoverAt: string | null;
  tr: PmPoBrief | null;
  rv: PmPoBrief | null;
  pmState: string | null;
  fields: Record<string, string>;
  rowStyle: Record<string, unknown>;
  ordNo: number | null;
  groupMonthly: boolean;
  mergedInto: string | null;
  /** Linked columns whose value changed since the owner last confirmed them (db/012). */
  changedKeys: string[];
  /** A waiting re-handover of this job to the sheet's owner, if any. */
  rehandoverId: string | null;
  /*
   * 영업 업무 워크시트에서만 채우는 값 (팀장님 2026-12-03, SalesSheetRowsOps). PM 시트에서는 없다.
   */
  jobSday?: string | null;
  /** 작업 통화 — 단가·금액이 이 통화. */
  jobCoin?: string | null;
  jobPrice?: string | null;
  jobPriceDis?: string | null;
  /** 공급가액 (작업 통화). */
  jobPriceSum?: string | null;
  prjPmName?: string | null;
  cusMgrEmail?: string | null;
  /** 고객사 담당자 전화 — 휴대전화가 있으면 그것, 없으면 일반 전화. */
  cusMgrTel?: string | null;
  prjPayMethod?: string | null;
  prjPayDay?: string | null;
  /** 이 프로젝트의 작업이 소진하는 선결제 (팀장님 2026-12-03, 코드 순). 없으면 빈 배열. */
  prepays?: { id: string; code: string }[];
  /** 선결제 밖에서 더 받을 금액 (project.prj_prepay_short, db/018). 0 = 선결제로 다 소진, 0 보다 크면 일부 소진. */
  prjPrepayShort?: string | null;
  /** 프로젝트 청구·정산 줄 (db/026, 팀장님 2026-12-04) — 정산 칸에 보인다. amount null = 전액. */
  billing?: { kind: string; method: string; day: string | null; amount: string | null }[];
  /** 정산 잔액 (공급가) — 0 이하면 정산 완료. 정산 줄이 없으면 null. */
  settleLeft?: string | null;
  /** 청구상태 (db/027): null=미청구 · 일부 청구 요청 · 전체 청구 요청 · 일부 발행 · 전체 발행. */
  billState?: string | null;
  /** 정산상태 (db/027): null=미정산 · 일부 정산 · 전체 정산 (선결제 소진 포함). */
  settleState?: string | null;
  /** 마지막 정산일. */
  settleDay?: string | null;
};

export type PmSheetCell = {
  jobId: string;
  colKey: string;
  value: string | null;
  style: Record<string, unknown>;
  note: string | null;
};

export type PmHandover = {
  id: string;
  jobId: string;
  status: number;
  message: string | null;
  reply: string | null;
  snapshot: Record<string, unknown>;
  changedKeys: string[];
  fromStaffId: string | null;
  fromName: string | null;
  toStaffId: string;
  toName: string | null;
  createdAt: string;
  answeredAt: string | null;
  /** Sent while the job was already on the receiver's sheet (db/012) - confirm or revise only. */
  rehandover: boolean;
  /** 인계 경로 (db/015). */
  path: string | null;
};

export type PmNotice = {
  id: string;
  kind: string;
  jobId: string | null;
  handoverId: string | null;
  message: string | null;
  fromName: string | null;
  createdAt: string;
  read: boolean;
  jobCode: string | null;
  jobName: string | null;
  prjCode: string | null;
  /** 청구 알림(db/027)이 가리키는 프로젝트. */
  projectId: string | null;
};

export type PmStaff = { id: string; name: string; rows: number };
/** 시트 종류를 가르는 값까지 (팀장님 2026-12-03) — 목록은 보는 사람에 맞춰 거른 뒤 PmStaff 로 보낸다. */
export type PmStaffKind = PmStaff & { roleCode: string | null; admin: boolean; salesRows: number };

/* -------------------------------------------------------------------------- */
/* Readers                                                                    */
/* -------------------------------------------------------------------------- */

export const readJson = <T>(row: SqlRow, column: string, fallback: T): T => {
  const raw = row[column];
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return raw as T;
};

const readTs = (row: SqlRow, column: string): string | null => {
  const raw = row[column];
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) return raw.toISOString();
  return String(raw);
};

/** A `date` column as `YYYY-MM-DD` whatever the driver handed back. */
const readDate = (row: SqlRow, column: string): string | null => {
  const raw = row[column];
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, "0");
    const d = String(raw.getDate()).padStart(2, "0");
    return `${String(y)}-${m}-${d}`;
  }
  return String(raw).slice(0, 10);
};

/** A `time` column as `HH:MM`. */
const readTime = (row: SqlRow, column: string): string | null => {
  const raw = readText(row, column);
  return raw ? raw.slice(0, 5) : null;
};

const readNum = (row: SqlRow, column: string): string | null => {
  const raw = row[column];
  if (raw === null || raw === undefined) return null;
  return String(raw);
};

function readPo(row: SqlRow, p: string): PmPoBrief | null {
  const poId = readId(row, `${p}_po_id`);
  if (!poId) return null;
  return {
    poId,
    poCode: readText(row, `${p}_po_code`) ?? "",
    translatorId: readId(row, `${p}_translator_id`),
    tranName: readText(row, `${p}_tran_name`),
    volume: readNum(row, `${p}_volume`),
    eday: readDate(row, `${p}_eday`),
    edayTime: readTime(row, `${p}_eday_time`),
    approved: readBool(row, `${p}_approved`) ?? false,
    moneyState: readText(row, `${p}_money_state`),
    coinCode: readText(row, `${p}_coin_code`),
  };
}

export function toPmSheetRow(row: SqlRow): PmSheetRow {
  return {
    jobId: readId(row, "job_id") ?? "",
    jobCode: readText(row, "job_code") ?? "",
    jobName: readText(row, "job_name"),
    workCode: readText(row, "work_code"),
    jobType: readText(row, "job_type"),
    slang: readText(row, "job_slang"),
    elang: readText(row, "job_elang"),
    jobVolume: readNum(row, "job_volume"),
    jobEday: readDate(row, "job_eday"),
    jobEdayTime: readTime(row, "job_eday_time"),
    jobState: readText(row, "job_state"),
    jobGroup: readText(row, "job_group"),
    projectId: readId(row, "project_id") ?? "",
    prjCode: readText(row, "prj_code") ?? "",
    prjName: readText(row, "prj_name"),
    prjState: readText(row, "prj_state"),
    customerId: readId(row, "customer_id"),
    cusCodeName: readText(row, "cus_code_name"),
    cusMgrName: readText(row, "cus_mgr_name"),
    prjMgrName: readText(row, "prj_mgr_name"),
    handoverAt: readTs(row, "handover_at"),
    tr: readPo(row, "tr"),
    rv: readPo(row, "rv"),
    pmState: readText(row, "pm_state"),
    fields: readJson<Record<string, string>>(row, "fields", {}),
    rowStyle: readJson<Record<string, unknown>>(row, "row_style", {}),
    ordNo: readInt(row, "ord_no"),
    groupMonthly: readBool(row, "group_monthly") ?? false,
    mergedInto: readId(row, "merged_into"),
    changedKeys: [],
    rehandoverId: readId(row, "rehandover_id"),
  };
}

/** 영업 시트 행 — PM 시트 행에 영업 칸을 더한다. */
export function toSalesSheetRow(row: SqlRow): PmSheetRow {
  return {
    ...toPmSheetRow(row),
    jobSday: readDate(row, "job_sday"),
    jobCoin: readText(row, "job_coin"),
    jobPrice: readNum(row, "job_price"),
    jobPriceDis: readNum(row, "job_price_dis"),
    jobPriceSum: readNum(row, "job_price_sum"),
    prjPmName: readText(row, "prj_pm_name"),
    cusMgrEmail: readText(row, "cus_mgr_email"),
    cusMgrTel: readText(row, "cus_mgr_tel"),
    prjPayMethod: readText(row, "prj_pay_method"),
    prjPayDay: readDate(row, "prj_pay_day"),
    prepays: readJson<{ id: string; code: string }[]>(row, "prepays", []),
    prjPrepayShort: readNum(row, "prj_prepay_short"),
    billing: readJson<{ kind: string; method: string; day: string | null; amount: string | null }[]>(row, "billing", []),
    settleLeft: readNum(row, "settle_left"),
    billState: readText(row, "bill_state"),
    settleState: readText(row, "settle_state"),
    settleDay: readDate(row, "settle_day"),
  };
}

/**
 * The linked values of a sheet row, keyed by sheet column - what pm_sheet_seen stores and what a
 * changed cell is measured against. Only values that come from the job / project / POs.
 */
export function sheetSnapshot(row: PmSheetRow): Record<string, string> {
  const s = (value: string | null | undefined) => value ?? "";
  return {
    cusCodeName: s(row.cusCodeName),
    cusMgrName: s(row.cusMgrName),
    prjMgrName: s(row.prjMgrName),
    prjCode: s(row.prjCode),
    jobName: s(row.jobName),
    lang: [row.slang, row.elang].filter(Boolean).join("→"),
    translator: s(row.tr?.tranName),
    trVolume: s(row.tr?.volume),
    trPo: row.tr ? "발행" : "-",
    trEday: s(row.tr?.eday),
    trTime: s(row.tr?.edayTime),
    reviewer: s(row.rv?.tranName),
    rvVolume: s(row.rv?.volume),
    rvPo: row.rv ? "발행" : "-",
    rvEday: s(row.rv?.eday),
    rvTime: s(row.rv?.edayTime),
    jobEday: s(row.jobEday),
    jobTime: s(row.jobEdayTime),
  };
}

/** Keys of `now` whose value differs from `seen` (a key `seen` never recorded counts as unchanged). */
export function seenDiff(seen: Record<string, unknown>, now: Record<string, string>): string[] {
  return Object.keys(now)
    .filter((key) => key in seen && String(seen[key] ?? "") !== now[key])
    .sort();
}

function toHandover(row: SqlRow): PmHandover {
  return {
    id: readId(row, "id") ?? "",
    jobId: readId(row, "job_id") ?? "",
    status: readInt(row, "status") ?? 0,
    message: readText(row, "message"),
    reply: readText(row, "reply"),
    snapshot: readJson<Record<string, unknown>>(row, "snapshot", {}),
    changedKeys: readJson<string[]>(row, "changed_keys", []),
    fromStaffId: readId(row, "from_staff_id"),
    fromName: readText(row, "from_name"),
    toStaffId: readId(row, "to_staff_id") ?? "",
    toName: readText(row, "to_name"),
    createdAt: readTs(row, "created_at") ?? "",
    answeredAt: readTs(row, "answered_at"),
    rehandover: readBool(row, "rehandover") ?? false,
    path: readText(row, "path"),
  };
}

/* -------------------------------------------------------------------------- */
/* The sheet                                                                  */
/* -------------------------------------------------------------------------- */

/** The PO columns of one lateral, prefixed. */
const poSelect = (p: string) => `
        ${p}.id AS ${p}_po_id, ${p}.po_code AS ${p}_po_code, ${p}.translator_id AS ${p}_translator_id,
        ${p}.po_tran_name AS ${p}_tran_name, ${p}.po_volume AS ${p}_volume, ${p}.po_eday AS ${p}_eday,
        ${p}.po_eday_time AS ${p}_eday_time, ${p}.po_approved AS ${p}_approved,
        ${p}.po_money_state AS ${p}_money_state, ${p}.po_coin_code AS ${p}_coin_code`;

const poLateral = (p: string, predicate: string) => `
    LEFT JOIN LATERAL (
      SELECT po.id, po.po_code, po.translator_id, po.po_tran_name, pdl.po_volume, po.po_eday,
             po.po_eday_time, po.po_approved, po.po_money_state, po.po_coin_code
        FROM purchase_order po
        LEFT JOIN po_detail_linguistic pdl ON pdl.po_id = po.id
       WHERE po.job_id = j.id AND po.deleted = false
         AND ${predicate}
       ORDER BY po.id
       LIMIT 1
    ) ${p} ON true`;

/** The latest handover of each job - the job's current handover state. */
const LATEST_HANDOVER = `
    LEFT JOIN LATERAL (
      SELECT h.id, h.to_staff_id, h.status, h.created_at, h.answered_at
        FROM job_handover h
       WHERE h.job_id = j.id
         AND NOT (h.rehandover AND h.status IN (0, 2))
       ORDER BY h.id DESC
       LIMIT 1
    ) hv ON true`;

/** When the project was accepted by this PM - the 인계일 of a job that was never handed over per job. */
const PROJECT_ACCEPTED = `
    LEFT JOIN LATERAL (
      SELECT pa.created_at
        FROM project_acceptance pa
       WHERE pa.project_id = p.id AND pa.acceptance_status = 1
       ORDER BY pa.id DESC
       LIMIT 1
    ) pacc ON true`;

export const PmSheetRowsOps = (staffId: string): SqlOps<PmSheetRow[]> => ({
  sql: `
    SELECT j.id AS job_id, j.job_code, j.job_name, j.work_code, j.job_type, j.job_eday, j.job_eday_time,
           j.job_state, j.job_group, jdl.job_slang, jdl.job_elang, jdl.job_volume,
           p.id AS project_id, p.prj_code, p.prj_name, p.prj_state, p.customer_id, p.cus_code_name,
           p.cus_mgr_name, p.prj_mgr_name,
           COALESCE(hv.answered_at, hv.created_at, pacc.created_at) AS handover_at,
           ${poSelect("tr")},
           ${poSelect("rv")},
           r.pm_state, r.fields, r.row_style, r.ord_no, r.group_monthly, r.merged_into,
           (SELECT rh.id FROM job_handover rh
             WHERE rh.job_id = j.id AND rh.rehandover AND rh.status = 0 AND rh.to_staff_id = :staff_id
             ORDER BY rh.id DESC LIMIT 1) AS rehandover_id
      FROM job j
      JOIN project p ON p.id = j.project_id AND p.deleted = false
      LEFT JOIN job_detail_linguistic jdl ON jdl.job_id = j.id
      ${LATEST_HANDOVER}
      ${PROJECT_ACCEPTED}
      ${poLateral("tr", `po.po_work_code IS DISTINCT FROM '${WORK_CODE_REVIEW}'`)}
      ${poLateral("rv", `po.po_work_code = '${WORK_CODE_REVIEW}'`)}
      LEFT JOIN pm_sheet_row r ON r.staff_id = :staff_id AND r.job_id = j.id
     WHERE j.deleted = false
       AND COALESCE(r.hidden, false) = false
       AND (
             (hv.id IS NOT NULL AND hv.to_staff_id = :staff_id AND hv.status = 1)
          OR (hv.id IS NULL AND (j.job_pm_id = :staff_id OR :staff_id = ANY(j.job_pm_extra)) AND p.acceptance_status = 1)
       )
     ORDER BY r.ord_no NULLS LAST, COALESCE(hv.answered_at, hv.created_at, pacc.created_at), j.id
     LIMIT 2000
  `,
  parameters: [param("staff_id", staffId, "id")],
  mapper: (rows) => rows.map(toPmSheetRow),
});

/**
 * 영업 업무 워크시트 (팀장님 2026-12-03) — 시트 주인이 프로젝트의 영업담당자(prj_mgr_id)인 프로젝트의 작업.
 * 인계와 상관없이 등록하면 바로 들어온다. 행 꾸밈·순서·행 값은 PM 시트와 같은 pm_sheet_row 를 쓴다
 * (영업 칸 키는 PM 칸 키와 겹치지 않는다).
 */
export const SalesSheetRowsOps = (staffId: string): SqlOps<PmSheetRow[]> => ({
  sql: `
    SELECT j.id AS job_id, j.job_code, j.job_name, j.work_code, j.job_type, j.job_eday, j.job_eday_time,
           j.job_state, j.job_group, j.job_sday, j.coin_code AS job_coin, j.job_price_sum,
           jdl.job_slang, jdl.job_elang, jdl.job_volume, jdl.job_price, jdl.job_price_dis,
           p.id AS project_id, p.prj_code, p.prj_name, p.prj_state, p.customer_id, p.cus_code_name,
           p.cus_mgr_name, p.prj_mgr_name, p.prj_pm_name, p.prj_pay_method, p.prj_pay_day,
           cc.cus_mgr_email, COALESCE(NULLIF(cc.cus_mgr_hphone, ''), cc.cus_mgr_phone) AS cus_mgr_tel,
           p.created_at AS handover_at,
           ${poSelect("tr")},
           ${poSelect("rv")},
           r.pm_state, r.fields, r.row_style, r.ord_no, r.group_monthly, r.merged_into,
           NULL::bigint AS rehandover_id,
           ppx.prepays, p.prj_prepay_short, blx.billing, blx.settle_left,
           neotms_project_bill_state(p.id) AS bill_state, neotms_project_settle_state(p.id) AS settle_state,
           neotms_project_settle_day(p.id) AS settle_day
      FROM job j
      JOIN project p ON p.id = j.project_id AND p.deleted = false
      LEFT JOIN customer_contact cc ON cc.id = p.customer_contact_id
      -- 선결제 소진 (팀장님 2026-12-03): 이 프로젝트의 작업들이 쓰는 선결제 — 정산 칸에 코드로 보인다.
      LEFT JOIN LATERAL (
        SELECT COALESCE(json_agg(json_build_object('id', u.id::text, 'code', u.prepay_code) ORDER BY u.prepay_code), '[]'::json) AS prepays
          FROM (SELECT DISTINCT pp.id, pp.prepay_code
                  FROM job pj
                  JOIN prepayment pp ON pp.id = pj.prepay_id AND pp.deleted = false
                 WHERE pj.project_id = p.id AND pj.deleted = false) u
      ) ppx ON true
      -- 청구·정산 (db/026, 팀장님 2026-12-04): 정산 칸에 청구 줄·정산 줄, 아카이빙의 '정산 완료' 는 정산 잔액 0.
      LEFT JOIN LATERAL (
        SELECT COALESCE(json_agg(json_build_object('kind', b.kind, 'method', b.method, 'day', b.day, 'amount', b.amount)
                                 ORDER BY b.kind, b.sort, b.id), '[]'::json) AS billing,
               CASE WHEN bool_or(b.kind = 'settle') THEN neotms_project_billing_balance(p.id, 'settle') END AS settle_left
          FROM project_billing b
         WHERE b.project_id = p.id
      ) blx ON true
      LEFT JOIN job_detail_linguistic jdl ON jdl.job_id = j.id
      ${poLateral("tr", `po.po_work_code IS DISTINCT FROM '${WORK_CODE_REVIEW}'`)}
      ${poLateral("rv", `po.po_work_code = '${WORK_CODE_REVIEW}'`)}
      LEFT JOIN pm_sheet_row r ON r.staff_id = :staff_id AND r.job_id = j.id
     WHERE j.deleted = false
       AND COALESCE(r.hidden, false) = false
       -- job.sales_staff_id 가 있으면 그 사람 시트, 없으면 프로젝트 영업담당 (db/008, 팀장님 2026-12-21)
       AND COALESCE(j.sales_staff_id, p.prj_mgr_id) = :staff_id
     ORDER BY r.ord_no NULLS LAST, p.created_at, j.id
     LIMIT 2000
  `,
  parameters: [param("staff_id", staffId, "id")],
  mapper: (rows) => rows.map(toSalesSheetRow),
});

/** Whether a job is on a sheet - the gate for every write to that sheet's row and cells. */
/** 시트 주인의 그 작업 비고 칸 (없으면 null). 재인계 비고를 덧붙일 때 읽는다. */
export const SheetRemarkOps = (staffId: string, jobId: string): SqlOps<string | null> => ({
  sql: `SELECT fields->>'remark' AS remark FROM pm_sheet_row WHERE staff_id = :staff_id AND job_id = :job_id`,
  parameters: [param("staff_id", staffId, "id"), param("job_id", jobId, "id")],
  mapper: (rows) => {
    const v = rows[0]?.["remark"];
    return typeof v === "string" ? v : null;
  },
});

export const PmSheetHasJobOps = (staffId: string, jobId: string): SqlOps<boolean> => ({
  sql: `
    SELECT 1
      FROM job j
      JOIN project p ON p.id = j.project_id AND p.deleted = false
      ${LATEST_HANDOVER}
     WHERE j.id = :job_id AND j.deleted = false
       AND (
             (hv.id IS NOT NULL AND hv.to_staff_id = :staff_id AND hv.status = 1)
          OR (hv.id IS NULL AND (j.job_pm_id = :staff_id OR :staff_id = ANY(j.job_pm_extra)) AND p.acceptance_status = 1)
          -- 영업 업무 워크시트 (2026-12-03): 영업담당자인 프로젝트의 작업.
          OR COALESCE(j.sales_staff_id, p.prj_mgr_id) = :staff_id
       )
  `,
  parameters: [param("staff_id", staffId, "id"), param("job_id", jobId, "id")],
  mapper: (rows) => rows.length > 0,
});

export const PmSheetCellsOps = (staffId: string): SqlOps<PmSheetCell[]> => ({
  sql: `
    SELECT job_id, col_key, value, style, note
      FROM pm_sheet_cell
     WHERE staff_id = :staff_id
  `,
  parameters: [param("staff_id", staffId, "id")],
  mapper: (rows) =>
    rows.map((row) => ({
      jobId: readId(row, "job_id") ?? "",
      colKey: readText(row, "col_key") ?? "",
      value: readText(row, "value"),
      style: readJson<Record<string, unknown>>(row, "style", {}),
      note: readText(row, "note"),
    })),
});

export const PmSheetPrefsOps = (staffId: string): SqlOps<Record<string, unknown>> => ({
  sql: `SELECT kind, data FROM pm_sheet_pref WHERE staff_id = :staff_id`,
  parameters: [param("staff_id", staffId, "id")],
  mapper: (rows) => {
    const out: Record<string, unknown> = {};
    for (const row of rows) out[readText(row, "kind") ?? ""] = readJson<unknown>(row, "data", {});
    return out;
  },
});

export const PmSheetPrefWriteOps = (staffId: string, kind: string, data: unknown): SqlOps<number> => ({
  sql: `
    INSERT INTO pm_sheet_pref (staff_id, kind, data, updated_at)
    VALUES (:staff_id, :kind, :data, now())
    ON CONFLICT (staff_id, kind) DO UPDATE SET data = EXCLUDED.data, updated_at = now()
  `,
  parameters: [param("staff_id", staffId, "id"), param("kind", kind, "text"), param("data", data, "json")],
  mapper: (rows) => rows.length,
});

/**
 * Upsert one sheet row. Each field is written only when given (`has_*` flags), so a status change
 * never clears the row's style and a style change never clears its status.
 */
export const PmSheetRowWriteOps = (
  staffId: string,
  jobId: string,
  patch: {
    pmState?: string | null;
    fields?: Record<string, string>;
    rowStyle?: Record<string, unknown>;
    ordNo?: number | null;
    groupMonthly?: boolean;
    mergedInto?: string | null;
    hidden?: boolean;
  },
  actor: string,
): SqlOps<number> => ({
  sql: `
    INSERT INTO pm_sheet_row (staff_id, job_id, pm_state, fields, row_style, ord_no, group_monthly,
                              merged_into, hidden, updated_at, updated_by)
    VALUES (:staff_id, :job_id, :pm_state, COALESCE(:fields, '{}'::jsonb), COALESCE(:row_style, '{}'::jsonb),
            :ord_no, COALESCE(:group_monthly, false), :merged_into, COALESCE(:hidden, false), now(), :actor)
    ON CONFLICT (staff_id, job_id) DO UPDATE SET
      pm_state      = CASE WHEN :has_state THEN EXCLUDED.pm_state ELSE pm_sheet_row.pm_state END,
      fields        = CASE WHEN :has_fields THEN pm_sheet_row.fields || EXCLUDED.fields ELSE pm_sheet_row.fields END,
      row_style     = CASE WHEN :has_style THEN EXCLUDED.row_style ELSE pm_sheet_row.row_style END,
      ord_no        = CASE WHEN :has_ord THEN EXCLUDED.ord_no ELSE pm_sheet_row.ord_no END,
      group_monthly = CASE WHEN :has_monthly THEN EXCLUDED.group_monthly ELSE pm_sheet_row.group_monthly END,
      merged_into   = CASE WHEN :has_merge THEN EXCLUDED.merged_into ELSE pm_sheet_row.merged_into END,
      hidden        = CASE WHEN :has_hidden THEN EXCLUDED.hidden ELSE pm_sheet_row.hidden END,
      updated_at = now(), updated_by = :actor
  `,
  parameters: [
    param("staff_id", staffId, "id"),
    param("job_id", jobId, "id"),
    param("pm_state", patch.pmState ?? null, "text"),
    param("fields", patch.fields ?? null, "json"),
    param("row_style", patch.rowStyle ?? null, "json"),
    param("ord_no", patch.ordNo ?? null, "int"),
    param("group_monthly", patch.groupMonthly ?? null, "bool"),
    param("merged_into", patch.mergedInto ?? null, "id"),
    param("hidden", patch.hidden ?? null, "bool"),
    param("has_state", patch.pmState !== undefined, "bool"),
    param("has_fields", patch.fields !== undefined, "bool"),
    param("has_style", patch.rowStyle !== undefined, "bool"),
    param("has_ord", patch.ordNo !== undefined, "bool"),
    param("has_monthly", patch.groupMonthly !== undefined, "bool"),
    param("has_merge", patch.mergedInto !== undefined, "bool"),
    param("has_hidden", patch.hidden !== undefined, "bool"),
    param("actor", actor, "text"),
  ],
  mapper: (rows) => rows.length,
});

/** Upsert one cell; value/style/note each written only when given. */
export const PmSheetCellWriteOps = (
  staffId: string,
  cell: { jobId: string; colKey: string; value?: string | null; style?: Record<string, unknown>; note?: string | null },
  actor: string,
): SqlOps<number> => ({
  sql: `
    INSERT INTO pm_sheet_cell (staff_id, job_id, col_key, value, style, note, updated_at, updated_by)
    VALUES (:staff_id, :job_id, :col_key, :value, COALESCE(:style, '{}'::jsonb), :note, now(), :actor)
    ON CONFLICT (staff_id, job_id, col_key) DO UPDATE SET
      value = CASE WHEN :has_value THEN EXCLUDED.value ELSE pm_sheet_cell.value END,
      style = CASE WHEN :has_style THEN EXCLUDED.style ELSE pm_sheet_cell.style END,
      note  = CASE WHEN :has_note THEN EXCLUDED.note ELSE pm_sheet_cell.note END,
      updated_at = now(), updated_by = :actor
  `,
  parameters: [
    param("staff_id", staffId, "id"),
    param("job_id", cell.jobId, "id"),
    param("col_key", cell.colKey, "text"),
    param("value", cell.value ?? null, "text"),
    param("style", cell.style ?? null, "json"),
    param("note", cell.note ?? null, "text"),
    param("has_value", cell.value !== undefined, "bool"),
    param("has_style", cell.style !== undefined, "bool"),
    param("has_note", cell.note !== undefined, "bool"),
    param("actor", actor, "text"),
  ],
  mapper: (rows) => rows.length,
});

/** Every PM a sheet can be opened for (타PM 업무), with how many rows each sheet has. */
export const PmSheetStaffOps = (): SqlOps<PmStaffKind[]> => ({
  sql: `
    SELECT s.id, s.mgr_name, r.role_code,
           EXISTS (SELECT 1 FROM staff_attribute a
                    WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_SUPERUSER') AS admin_attr,
           (SELECT count(*) FROM job j
              JOIN project p ON p.id = j.project_id AND p.deleted = false
              ${LATEST_HANDOVER}
             WHERE j.deleted = false
               AND ((hv.id IS NOT NULL AND hv.to_staff_id = s.id AND hv.status = 1)
                 OR (hv.id IS NULL AND (j.job_pm_id = s.id OR s.id = ANY(j.job_pm_extra)) AND p.acceptance_status = 1))) AS rows,
           (SELECT count(*) FROM job j
              JOIN project p ON p.id = j.project_id AND p.deleted = false
             WHERE j.deleted = false AND COALESCE(j.sales_staff_id, p.prj_mgr_id) = s.id) AS sales_rows
      FROM staff s
      LEFT JOIN sys_role r ON r.id = s.role_id
     WHERE s.deleted = false AND s.active = true AND s.role_id IS NOT NULL
     ORDER BY s.mgr_name
  `,
  mapper: (rows) =>
    rows.map((row) => ({
      id: readId(row, "id") ?? "",
      name: readText(row, "mgr_name") ?? "",
      rows: readInt(row, "rows") ?? 0,
      salesRows: readInt(row, "sales_rows") ?? 0,
      roleCode: readText(row, "role_code"),
      admin: readText(row, "role_code") === "NEOTMS_SYSADMIN" || readBool(row, "admin_attr") === true,
    })),
});

export const PmStaffNameOps = (staffId: string): SqlOps<string | null> => ({
  sql: `SELECT mgr_name FROM staff WHERE id = :id AND deleted = false`,
  parameters: [param("id", staffId, "id")],
  mapper: (rows) => (rows[0] ? readText(rows[0], "mgr_name") : null),
});

/**
 * Re-derive a project's 진행상태 from the PM statuses of its jobs (기획서: 인계 수령~납품 대기 →
 * 진행, 납품 완료 → 납품(옛 '완료'), 홀딩/캔슬 → 보류). Any job in progress keeps the project 진행; otherwise
 * any 납품 makes it 납품; otherwise all on hold → 보류. The 별도 관리 markers carry no state.
 * Touches the project only when the derived value differs, so it never bumps updated_at for nothing.
 */
export const PmProjectStateSyncOps = (jobId: string, actor: string): SqlOps<string | null> => ({
  sql: `
    WITH states AS (
      SELECT CASE
               WHEN r.pm_state = '납품 완료' THEN :st_done
               WHEN r.pm_state = '홀딩/캔슬' THEN :st_hold
               WHEN r.pm_state LIKE '별도 관리%' THEN NULL
               WHEN r.pm_state IS NULL THEN NULL
               WHEN r.pm_state = ANY(:builtin) THEN :st_active
               -- a state the PM added: its own mapping (진행/완료/보류, or none) from their settings
               ELSE (SELECT CASE e->>'prj'
                              WHEN :st_active THEN :st_active
                              WHEN :st_done THEN :st_done
                              WHEN :st_done_legacy THEN :st_done
                              WHEN :st_hold THEN :st_hold
                            END
                       FROM pm_sheet_pref pf,
                            jsonb_array_elements(CASE WHEN jsonb_typeof(pf.data->'states') = 'array'
                                                      THEN pf.data->'states' ELSE '[]'::jsonb END) e
                      WHERE pf.staff_id = r.staff_id AND pf.kind = 'columns' AND e->>'name' = r.pm_state
                      LIMIT 1)
             END AS s
        FROM pm_sheet_row r
        JOIN job j ON j.id = r.job_id AND j.deleted = false
       WHERE j.project_id = (SELECT project_id FROM job WHERE id = :job_id)
         AND r.hidden = false
    ), derived AS (
      SELECT CASE
               WHEN bool_or(s = :st_active) THEN :st_active
               WHEN bool_or(s = :st_done) THEN :st_done
               WHEN bool_or(s = :st_hold) THEN :st_hold
             END AS s
        FROM states
    )
    UPDATE project p
       SET prj_state = CASE WHEN d.s = :st_done AND ${KIND_OF_PROJECT} IN ('IMC', 'MICE') THEN :st_imc_done ELSE d.s END,
           updated_at = now()
      FROM derived d
     WHERE p.id = (SELECT project_id FROM job WHERE id = :job_id)
       AND d.s IS NOT NULL
       -- IMC·MICE 는 납품 대신 imc_done, 아카이빙한 것(imc_ended)은 납품으로 되돌리지 않는다 (2026-12-31)
       AND NOT (d.s = :st_done AND COALESCE(p.prj_state, '') IN (:st_imc_done, :st_imc_ended))
       AND p.prj_state IS DISTINCT FROM d.s
    RETURNING p.prj_state
  `,
  parameters: [
    param("job_id", jobId, "id"),
    param("actor", actor, "text"),
    param("st_active", PROJECT_STATE_ACTIVE, "text"),
    param("st_done", PROJECT_STATE_DONE, "text"),
    param("st_done_legacy", PROJECT_STATE_DONE_LEGACY, "text"),
    param("st_hold", PROJECT_STATE_HOLD, "text"),
    param("st_imc_done", PROJECT_STATE_IMC_DONE, "text"),
    param("st_imc_ended", PROJECT_STATE_IMC_ENDED, "text"),
    param("builtin", [...PM_STATES], "textArray"),
  ],
  mapper: (rows) => (rows[0] ? readText(rows[0], "prj_state") : null),
});

/* -------------------------------------------------------------------------- */
/* Handover                                                                   */
/* -------------------------------------------------------------------------- */

const HANDOVER_COLUMNS = `
    h.id, h.job_id, h.status, h.message, h.reply, h.snapshot, to_jsonb(h.changed_keys) AS changed_keys,
    h.from_staff_id, fs.mgr_name AS from_name, h.to_staff_id, ts.mgr_name AS to_name,
    h.created_at, h.answered_at, h.rehandover, h.path`;

/**
 * The job's sheet-relevant values, as the handover sheet shows them and as the diff compares them.
 * Keys match the sheet's column keys so the frontend can paint the changed cells directly.
 */
export const JobSnapshotOps = (jobId: string): SqlOps<{ snapshot: Record<string, unknown>; pmId: string | null; prjCode: string } | null> => ({
  sql: `
    SELECT j.job_pm_id, p.prj_code,
           jsonb_build_object(
             'cusCodeName', p.cus_code_name,
             'cusMgrName', p.cus_mgr_name,
             'prjMgrName', p.prj_mgr_name,
             'prjCode', p.prj_code,
             'prjName', p.prj_name,
             'jobCode', j.job_code,
             'jobName', j.job_name,
             -- The handover sheet prints this snapshot verbatim, so it stores the NAMES, not the
             -- codes: 'WORK_000002' and 'LANG_000001→LANG_000002' are not words a PM can read, and
             -- the snapshot is frozen at handover time, so a later fix would not reach old rows.
             -- COALESCE keeps the code when the sys_code row is gone - unreadable beats empty.
             'workCode', COALESCE(NULLIF(btrim(sc_w.code_name), ''), j.work_code),
             'lang', concat_ws('→',
                       COALESCE(NULLIF(btrim(sc_s.code_name), ''), jdl.job_slang),
                       COALESCE(NULLIF(btrim(sc_e.code_name), ''), jdl.job_elang)),
             'jobVolume', jdl.job_volume,
             'jobEday', j.job_eday,
             'jobEdayTime', to_char(j.job_eday_time, 'HH24:MI'),
             'jobMemo', j.job_memo
           ) AS snapshot
      FROM job j
      JOIN project p ON p.id = j.project_id AND p.deleted = false
      LEFT JOIN job_detail_linguistic jdl ON jdl.job_id = j.id
      LEFT JOIN sys_code sc_w ON sc_w.code = j.work_code
      LEFT JOIN sys_code sc_s ON sc_s.code = jdl.job_slang
      LEFT JOIN sys_code sc_e ON sc_e.code = jdl.job_elang
     WHERE j.id = :job_id AND j.deleted = false
  `,
  parameters: [param("job_id", jobId, "id")],
  mapper: (rows) =>
    rows[0]
      ? {
          snapshot: readJson<Record<string, unknown>>(rows[0], "snapshot", {}),
          pmId: readId(rows[0], "job_pm_id"),
          prjCode: readText(rows[0], "prj_code") ?? "",
        }
      : null,
});

export const PreviousHandoverOps = (jobId: string): SqlOps<PmHandover | null> => ({
  sql: `
    SELECT ${HANDOVER_COLUMNS}
      FROM job_handover h
      LEFT JOIN staff fs ON fs.id = h.from_staff_id
      LEFT JOIN staff ts ON ts.id = h.to_staff_id
     WHERE h.job_id = :job_id
     ORDER BY h.id DESC
     LIMIT 1
  `,
  parameters: [param("job_id", jobId, "id")],
  mapper: (rows) => (rows[0] ? toHandover(rows[0]) : null),
});

export const HandoverInsertOps = (input: {
  jobId: string;
  fromStaffId: string;
  toStaffId: string;
  message: string | null;
  snapshot: Record<string, unknown>;
  changedKeys: string[];
  rehandover: boolean;
  path?: string | null;
  actor: string;
}): SqlOps<string | null> => ({
  sql: `
    INSERT INTO job_handover (job_id, from_staff_id, to_staff_id, status, message, snapshot, changed_keys, rehandover, path, created_by)
    VALUES (:job_id, :from_id, :to_id, 0, :message, :snapshot, :changed, :rehandover, :path, :actor)
    RETURNING id
  `,
  parameters: [
    param("job_id", input.jobId, "id"),
    param("from_id", input.fromStaffId, "id"),
    param("to_id", input.toStaffId, "id"),
    param("message", input.message, "text"),
    param("snapshot", input.snapshot, "json"),
    param("changed", input.changedKeys, "textArray"),
    param("rehandover", input.rehandover, "bool"),
    param("path", input.path ?? null, "text"),
    param("actor", input.actor, "text"),
  ],
  mapper: (rows) => (rows[0] ? readId(rows[0], "id") : null),
});

export const HandoverGetOps = (id: string): SqlOps<PmHandover | null> => ({
  sql: `
    SELECT ${HANDOVER_COLUMNS}
      FROM job_handover h
      LEFT JOIN staff fs ON fs.id = h.from_staff_id
      LEFT JOIN staff ts ON ts.id = h.to_staff_id
     WHERE h.id = :id
  `,
  parameters: [param("id", id, "id")],
  mapper: (rows) => (rows[0] ? toHandover(rows[0]) : null),
});

/** Answer a WAITING handover. The status predicate makes a double click a no-op, not a second answer. */
export const HandoverAnswerOps = (id: string, status: number, reply: string | null, actor: string): SqlOps<number> => ({
  sql: `
    UPDATE job_handover
       SET status = :status, reply = :reply, answered_at = now(), answered_by = :actor
     WHERE id = :id AND status = 0
       AND id = (SELECT max(h2.id) FROM job_handover h2 WHERE h2.job_id = job_handover.job_id)
    RETURNING id
  `,
  parameters: [
    param("id", id, "id"),
    param("status", status, "int"),
    param("reply", reply, "text"),
    param("actor", actor, "text"),
  ],
  mapper: (rows) => rows.length,
});

/** The handover sheet: every job whose latest handover is to this PM and still waiting. */
export const PendingHandoversOps = (staffId: string): SqlOps<(PmHandover & { row: PmSheetRow })[]> => ({
  sql: `
    SELECT ${HANDOVER_COLUMNS},
           j.id AS job_id, j.job_code, j.job_name, j.work_code, j.job_type, j.job_eday, j.job_eday_time,
           j.job_state, j.job_group, jdl.job_slang, jdl.job_elang, jdl.job_volume,
           p.id AS project_id, p.prj_code, p.prj_name, p.prj_state, p.customer_id, p.cus_code_name,
           p.cus_mgr_name, p.prj_mgr_name, h.created_at AS handover_at,
           ${poSelect("tr")},
           ${poSelect("rv")},
           NULL::text AS pm_state, '{}'::jsonb AS fields, '{}'::jsonb AS row_style, NULL::int AS ord_no,
           false AS group_monthly, NULL::bigint AS merged_into
      FROM job_handover h
      JOIN job j ON j.id = h.job_id AND j.deleted = false
      JOIN project p ON p.id = j.project_id AND p.deleted = false
      LEFT JOIN job_detail_linguistic jdl ON jdl.job_id = j.id
      LEFT JOIN staff fs ON fs.id = h.from_staff_id
      LEFT JOIN staff ts ON ts.id = h.to_staff_id
      ${poLateral("tr", `po.po_work_code IS DISTINCT FROM '${WORK_CODE_REVIEW}'`)}
      ${poLateral("rv", `po.po_work_code = '${WORK_CODE_REVIEW}'`)}
     WHERE h.to_staff_id = :staff_id
       AND h.status = 0
       AND h.id = (SELECT max(h2.id) FROM job_handover h2 WHERE h2.job_id = h.job_id)
     ORDER BY h.id
     LIMIT 500
  `,
  parameters: [param("staff_id", staffId, "id")],
  mapper: (rows) => rows.map((row) => ({ ...toHandover(row), row: toPmSheetRow(row) })),
});

export const PendingHandoverCountOps = (staffId: string): SqlOps<number> => ({
  sql: `
    SELECT count(*) AS n
      FROM job_handover h
      JOIN job j ON j.id = h.job_id AND j.deleted = false
     WHERE h.to_staff_id = :staff_id AND h.status = 0
       AND h.id = (SELECT max(h2.id) FROM job_handover h2 WHERE h2.job_id = h.job_id)
  `,
  parameters: [param("staff_id", staffId, "id")],
  mapper: (rows) => (rows[0] ? (readInt(rows[0], "n") ?? 0) : 0),
});

/** The latest handover of each job of one project - what the project screen shows next to each job. */
export const ProjectHandoversOps = (projectId: string): SqlOps<PmHandover[]> => ({
  sql: `
    SELECT ${HANDOVER_COLUMNS}
      FROM job_handover h
      JOIN job j ON j.id = h.job_id AND j.deleted = false AND j.project_id = :project_id
      LEFT JOIN staff fs ON fs.id = h.from_staff_id
      LEFT JOIN staff ts ON ts.id = h.to_staff_id
     WHERE h.id = (SELECT max(h2.id) FROM job_handover h2 WHERE h2.job_id = h.job_id)
  `,
  parameters: [param("project_id", projectId, "id")],
  mapper: (rows) => rows.map(toHandover),
});

/* -------------------------------------------------------------------------- */
/* Notices                                                                    */
/* -------------------------------------------------------------------------- */

export const NoticeInsertOps = (input: {
  staffId: string;
  kind: string;
  jobId: string | null;
  handoverId: string | null;
  message: string | null;
  fromName: string | null;
}): SqlOps<number> => ({
  sql: `
    INSERT INTO staff_notice (staff_id, kind, job_id, handover_id, message, from_name)
    VALUES (:staff_id, :kind, :job_id, :handover_id, :message, :from_name)
    RETURNING id
  `,
  parameters: [
    param("staff_id", input.staffId, "id"),
    param("kind", input.kind, "text"),
    param("job_id", input.jobId, "id"),
    param("handover_id", input.handoverId, "id"),
    param("message", input.message, "text"),
    param("from_name", input.fromName, "text"),
  ],
  mapper: (rows) => rows.length,
});

/** 인계 반려 알림을 함께 받을 사람 — 역할이 PM 이고 직위가 팀장 (팀장님 2026-12-16). */
export const PmLeaderStaffOps = (): SqlOps<string[]> => ({
  sql: `
    SELECT s.id FROM staff s
      JOIN sys_role r ON r.id = s.role_id AND r.role_code = 'PRJ_MGR'
     WHERE s.deleted = false AND s.active IS DISTINCT FROM false AND btrim(s.mgr_position) = '팀장'
  `,
  parameters: [],
  mapper: (rows) => rows.map((r) => readId(r, "id") ?? "").filter(Boolean),
});

export const NoticesOps = (staffId: string): SqlOps<PmNotice[]> => ({
  sql: `
    SELECT n.id, n.kind, n.job_id, n.handover_id, n.message, n.from_name, n.created_at,
           n.read_at IS NOT NULL AS is_read, j.job_code, j.job_name, p.prj_code, p.id AS project_id
      FROM staff_notice n
      LEFT JOIN job j ON j.id = n.job_id
      LEFT JOIN project p ON p.id = COALESCE(n.project_id, j.project_id)
     WHERE n.staff_id = :staff_id
       AND (n.read_at IS NULL OR n.created_at > now() - interval '14 days')
     ORDER BY n.id DESC
     LIMIT 50
  `,
  parameters: [param("staff_id", staffId, "id")],
  mapper: (rows) =>
    rows.map((row) => ({
      id: readId(row, "id") ?? "",
      kind: readText(row, "kind") ?? "",
      jobId: readId(row, "job_id"),
      handoverId: readId(row, "handover_id"),
      message: readText(row, "message"),
      fromName: readText(row, "from_name"),
      createdAt: readTs(row, "created_at") ?? "",
      read: readBool(row, "is_read") ?? false,
      jobCode: readText(row, "job_code"),
      jobName: readText(row, "job_name"),
      prjCode: readText(row, "prj_code"),
      projectId: readId(row, "project_id"),
    })),
});

export const NoticesReadOps = (staffId: string, ids: string[] | null): SqlOps<number> => ({
  sql: `
    UPDATE staff_notice SET read_at = now()
     WHERE staff_id = :staff_id AND read_at IS NULL
       AND (:all OR id = ANY(:ids))
    RETURNING id
  `,
  parameters: [
    param("staff_id", staffId, "id"),
    param("all", ids === null, "bool"),
    param("ids", ids ?? [], "idArray"),
  ],
  mapper: (rows) => rows.length,
});

/* -------------------------------------------------------------------------- */
/* Translator suggestions                                                     */
/* -------------------------------------------------------------------------- */

export type PmTranslatorSuggestion = {
  translatorId: string;
  name: string;
  lastHandoverAt: string | null;
  prjCode: string | null;
  times: number;
};

/**
 * Translators who worked for the same customer on the same language pair before (기획서: 번역가
 * 추천). Ranked by how recently, then how often. The job itself is excluded so the current
 * translator is not "recommended" to the person who just picked them.
 */
export const TranslatorSuggestionsOps = (jobId: string): SqlOps<PmTranslatorSuggestion[]> => ({
  sql: `
    WITH me AS (
      SELECT p.customer_id, jdl.job_slang, jdl.job_elang
        FROM job j
        JOIN project p ON p.id = j.project_id
        LEFT JOIN job_detail_linguistic jdl ON jdl.job_id = j.id
       WHERE j.id = :job_id
    )
    SELECT po.translator_id,
           max(t.tran_name) AS name,
           count(DISTINCT po.id) AS times,
           (array_agg(p.prj_code ORDER BY COALESCE(pa.created_at, p.created_at) DESC))[1] AS prj_code,
           max(COALESCE(pa.created_at, p.created_at)) AS last_at
      FROM purchase_order po
      JOIN job j ON j.id = po.job_id AND j.deleted = false
      JOIN project p ON p.id = j.project_id AND p.deleted = false
      JOIN translator t ON t.id = po.translator_id AND t.deleted = false
      LEFT JOIN job_detail_linguistic jdl ON jdl.job_id = j.id
      LEFT JOIN LATERAL (
        SELECT x.created_at FROM project_acceptance x
         WHERE x.project_id = p.id AND x.acceptance_status = 1 ORDER BY x.id DESC LIMIT 1
      ) pa ON true
      CROSS JOIN me
     WHERE po.deleted = false
       AND po.translator_id IS NOT NULL
       AND j.id <> :job_id
       AND p.customer_id IS NOT DISTINCT FROM me.customer_id
       AND jdl.job_slang IS NOT DISTINCT FROM me.job_slang
       AND jdl.job_elang IS NOT DISTINCT FROM me.job_elang
     GROUP BY po.translator_id
     ORDER BY last_at DESC, times DESC
     LIMIT 8
  `,
  parameters: [param("job_id", jobId, "id")],
  mapper: (rows) =>
    rows.map((row) => ({
      translatorId: readId(row, "translator_id") ?? "",
      name: readText(row, "name") ?? "",
      lastHandoverAt: readTs(row, "last_at"),
      prjCode: readText(row, "prj_code"),
      times: readInt(row, "times") ?? 0,
    })),
});

/* -------------------------------------------------------------------------- */
/* Seen values (db/012)                                                       */
/* -------------------------------------------------------------------------- */

/** The linked values of the given jobs, whoever's sheet they are on (for `sheetSnapshot`). */
export const SheetSnapshotRowsOps = (jobIds: readonly string[]): SqlOps<PmSheetRow[]> => ({
  sql: `
    SELECT j.id AS job_id, j.job_code, j.job_name, j.work_code, j.job_type, j.job_eday, j.job_eday_time,
           j.job_state, j.job_group, jdl.job_slang, jdl.job_elang, jdl.job_volume,
           p.id AS project_id, p.prj_code, p.prj_name, p.prj_state, p.customer_id, p.cus_code_name,
           p.cus_mgr_name, p.prj_mgr_name,
           ${poSelect("tr")},
           ${poSelect("rv")}
      FROM job j
      JOIN project p ON p.id = j.project_id
      LEFT JOIN job_detail_linguistic jdl ON jdl.job_id = j.id
      ${poLateral("tr", `po.po_work_code IS DISTINCT FROM '${WORK_CODE_REVIEW}'`)}
      ${poLateral("rv", `po.po_work_code = '${WORK_CODE_REVIEW}'`)}
     WHERE j.id = ANY(:job_ids)
  `,
  parameters: [param("job_ids", [...jobIds], "idArray")],
  mapper: (rows) => rows.map(toPmSheetRow),
});

export const SeenReadOps = (staffId: string): SqlOps<Map<string, Record<string, unknown>>> => ({
  sql: `SELECT job_id, snapshot FROM pm_sheet_seen WHERE staff_id = :staff_id`,
  parameters: [param("staff_id", staffId, "id")],
  mapper: (rows) => new Map(rows.map((row) => [readId(row, "job_id") ?? "", readJson<Record<string, unknown>>(row, "snapshot", {})])),
});

/**
 * Merge values into an owner's seen snapshots. `create` = also start a row for a job that has none
 * (a first sight or an explicit confirm); otherwise only jobs already tracked are touched (an edit
 * the owner made elsewhere must not start tracking a job that is not on their sheet).
 */
export const SeenMergeOps = (
  staffId: string,
  items: readonly { jobId: string; values: Record<string, string> }[],
  create: boolean,
): SqlOps<number> => ({
  sql: create
    ? `
    INSERT INTO pm_sheet_seen (staff_id, job_id, snapshot)
    SELECT :staff_id, (e->>'jobId')::bigint, e->'values'
      FROM jsonb_array_elements(:items) e
    ON CONFLICT (staff_id, job_id)
    DO UPDATE SET snapshot = pm_sheet_seen.snapshot || EXCLUDED.snapshot, updated_at = now()`
    : `
    UPDATE pm_sheet_seen s
       SET snapshot = s.snapshot || e->'values', updated_at = now()
      FROM jsonb_array_elements(:items) e
     WHERE s.staff_id = :staff_id AND s.job_id = (e->>'jobId')::bigint`,
  parameters: [param("staff_id", staffId, "id"), param("items", items, "json")],
  mapper: (rows) => rows.length,
});

/** Start tracking jobs seen for the first time - never overwrites what is already there. */
export const SeenBaselineOps = (staffId: string, items: readonly { jobId: string; values: Record<string, string> }[]): SqlOps<number> => ({
  sql: `
    INSERT INTO pm_sheet_seen (staff_id, job_id, snapshot)
    SELECT :staff_id, (e->>'jobId')::bigint, e->'values'
      FROM jsonb_array_elements(:items) e
    ON CONFLICT (staff_id, job_id) DO NOTHING`,
  parameters: [param("staff_id", staffId, "id"), param("items", items, "json")],
  mapper: (rows) => rows.length,
});

/** Jobs a write may change on a sheet, limited to the ones `staffId` tracks. */
export const SeenJobsOfOps = (staffId: string, target: { jobId?: string; projectId?: string; poId?: string }): SqlOps<string[]> => ({
  sql: `
    SELECT s.job_id
      FROM pm_sheet_seen s
      JOIN job j ON j.id = s.job_id
     WHERE s.staff_id = :staff_id
       AND (   (:job_id IS NOT NULL AND j.id = :job_id)
            OR (:project_id IS NOT NULL AND j.project_id = :project_id)
            OR (:po_id IS NOT NULL AND j.id = (SELECT po.job_id FROM purchase_order po WHERE po.id = :po_id)))
  `,
  parameters: [
    param("staff_id", staffId, "id"),
    param("job_id", target.jobId ?? null, "id"),
    param("project_id", target.projectId ?? null, "id"),
    param("po_id", target.poId ?? null, "id"),
  ],
  mapper: (rows) => rows.map((row) => readId(row, "job_id") ?? "").filter(Boolean),
});

/** The waiting re-handover of a job to `staffId`, if any. */
export const PendingRehandoverOps = (staffId: string, jobId: string): SqlOps<string | null> => ({
  sql: `
    SELECT id FROM job_handover
     WHERE job_id = :job_id AND to_staff_id = :staff_id AND rehandover AND status = 0
     ORDER BY id DESC LIMIT 1`,
  parameters: [param("staff_id", staffId, "id"), param("job_id", jobId, "id")],
  mapper: (rows) => (rows[0] ? readId(rows[0], "id") : null),
});

/* -------------------------------------------------------------------------- */
/* 완료 업무 (db/016)                                                          */
/* -------------------------------------------------------------------------- */

export type PmArchiveRow = {
  id: string;
  jobId: string | null;
  handoverAt: string | null;
  cells: Record<string, { t: string; s?: Record<string, unknown> }>;
  rowStyle: Record<string, unknown>;
  archivedAt: string;
};

export const PmArchiveRowsOps = (staffId: string, sheet: "pm" | "sales" = "pm"): SqlOps<PmArchiveRow[]> => ({
  sql: `
    SELECT id, job_id, handover_at, cells, row_style, archived_at
      FROM pm_sheet_archive
     WHERE staff_id = :staff_id AND sheet = :sheet
     ORDER BY COALESCE(handover_at, archived_at), id
     LIMIT 20000
  `,
  parameters: [param("staff_id", staffId, "id"), param("sheet", sheet, "text")],
  mapper: (rows) =>
    rows.map((row) => ({
      id: readId(row, "id") ?? "",
      jobId: readId(row, "job_id"),
      handoverAt: readTs(row, "handover_at"),
      cells: readJson<PmArchiveRow["cells"]>(row, "cells", {}),
      rowStyle: readJson<Record<string, unknown>>(row, "row_style", {}),
      archivedAt: readTs(row, "archived_at") ?? "",
    })),
});

/** Insert archived rows (one statement, a JSON array of rows). */
export const PmArchiveInsertOps = (
  staffId: string,
  items: readonly { jobId: string | null; handoverAt: string | null; cells: unknown; rowStyle: unknown }[],
  actor: string,
  sheet: "pm" | "sales" = "pm",
): SqlOps<string[]> => ({
  sql: `
    INSERT INTO pm_sheet_archive (staff_id, job_id, handover_at, cells, row_style, archived_by, sheet)
    SELECT :staff_id, NULLIF(x->>'jobId', '')::bigint, NULLIF(x->>'handoverAt', '')::timestamptz,
           COALESCE(x->'cells', '{}'::jsonb), COALESCE(x->'rowStyle', '{}'::jsonb), :actor, :sheet
      FROM jsonb_array_elements(:items) AS x
    RETURNING id
  `,
  parameters: [
    param("staff_id", staffId, "id"),
    param("items", items, "json"),
    param("actor", actor, "text"),
    param("sheet", sheet, "text"),
  ],
  mapper: (rows) => rows.map((row) => readId(row, "id") ?? ""),
});

/** Undo an archive (2026-11-26): drop those archived rows (only this sheet's own). */
export const PmArchiveDeleteOps = (staffId: string, ids: readonly string[]): SqlOps<number> => ({
  sql: `
    DELETE FROM pm_sheet_archive
     WHERE staff_id = :staff_id AND id IN (SELECT x::bigint FROM jsonb_array_elements_text(:ids) AS x)
    RETURNING id
  `,
  parameters: [param("staff_id", staffId, "id"), param("ids", ids, "json")],
  mapper: (rows) => rows.length,
});

/** Undo an archive: put those jobs back on the live sheet. */
export const PmRowsUnhideOps = (staffId: string, jobIds: readonly string[], actor: string): SqlOps<number> => ({
  sql: `
    UPDATE pm_sheet_row SET hidden = false, updated_at = now(), updated_by = :actor
     WHERE staff_id = :staff_id AND job_id IN (SELECT x::bigint FROM jsonb_array_elements_text(:ids) AS x)
    RETURNING job_id
  `,
  parameters: [param("staff_id", staffId, "id"), param("ids", jobIds, "json"), param("actor", actor, "text")],
  mapper: (rows) => rows.length,
});

/** Take archived jobs off the live sheet (the same flag as "remove from sheet"). */
export const PmRowsHideOps = (staffId: string, jobIds: readonly string[], actor: string): SqlOps<number> => ({
  sql: `
    INSERT INTO pm_sheet_row (staff_id, job_id, hidden, updated_at, updated_by)
    SELECT :staff_id, x::bigint, true, now(), :actor FROM jsonb_array_elements_text(:ids) AS x
    ON CONFLICT (staff_id, job_id) DO UPDATE SET hidden = true, updated_at = now(), updated_by = :actor
  `,
  parameters: [param("staff_id", staffId, "id"), param("ids", jobIds, "json"), param("actor", actor, "text")],
  mapper: (rows) => rows.length,
});

/**
 * The latest unit price this translator was paid for the same language pair and work (2026-11-26) -
 * what the sheet's [발행] fills into a new PO when there is one. Null when nothing matches.
 */
export const LastPoPriceOps = (
  translatorId: string,
  slang: string | null,
  elang: string | null,
  workCode: string | null,
): SqlOps<{ price: string; unit: string | null; coin: string | null } | null> => ({
  sql: `
    SELECT pdl.po_price, pdl.po_unit_code, po.po_coin_code
      FROM purchase_order po
      JOIN po_detail_linguistic pdl ON pdl.po_id = po.id
     WHERE po.deleted = false
       AND po.translator_id = :translator_id
       AND pdl.po_price IS NOT NULL
       AND pdl.po_slang IS NOT DISTINCT FROM :slang
       AND pdl.po_elang IS NOT DISTINCT FROM :elang
       AND (CAST(:work_code AS text) IS NULL OR po.po_work_code IS NOT DISTINCT FROM :work_code)
     ORDER BY po.id DESC
     LIMIT 1
  `,
  parameters: [
    param("translator_id", translatorId, "id"),
    param("slang", slang, "text"),
    param("elang", elang, "text"),
    param("work_code", workCode, "text"),
  ],
  mapper: (rows) => {
    const row = rows[0];
    if (!row) return null;
    const price = readNum(row, "po_price");
    return price === null ? null : { price, unit: readText(row, "po_unit_code"), coin: readText(row, "po_coin_code") };
  },
});
