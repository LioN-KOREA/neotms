// SPDX-License-Identifier: MIT
//
// IMC 시트 SQL (db/012_imc_sheet.sql).

import type { ImcCellHistoryEntry, ImcEstimate, ImcSheetFormatPatch, ImcSheetLineInput } from "./NeotmsImcSheet.js";
import { type SqlOps, type SqlRow, param, readBool, readId, readMoney, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET, NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET } from "../../auth/NeotmsAuthorities.js";

export type ImcSheetSubtask = { major: string; minor: string; face: string | null; faceVatIncl: boolean; real: string | null; realVatIncl: boolean };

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

export const DEDUCTS = ["vat", "wht", "none", "etc"] as const;

/** 시트 종류 (팀장님 2026-12-10) — 프로젝트 분야 이름(PRJCAT code_name)과 같다. */
export type SheetKind = "IMC" | "MICE";

/** 시트 종류별 세부 권한 (팀장님 2026-12-17, db/051 — 예전: IMC·MICE 속성). 시트 주인 목록·고칠 자격도 이 권한을 가진 '역할'로 본다. */
export const SHEET_KIND_PERMISSION: Record<SheetKind, string> = {
  IMC: NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET,
  MICE: NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET,
};

/** 프로젝트 분야가 그 종류인가 — 분야 코드(PRJCAT)를 이름으로 찾는다 (dev 는 F4). 화면의 imc.ts 와 같은 기준. :kind 매개변수. */
export const IS_KIND_PROJECT = `p.prj_field IN (SELECT c.code FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code_name = :kind)`;

/** 시트가 있는 프로젝트 (IMC·MICE) — 한 장 읽기·쓰기는 프로젝트 분야로 종류를 정한다. */
export const IS_SHEET_PROJECT = `p.prj_field IN (SELECT c.code FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code_name IN ('IMC', 'MICE'))`;

/** 분야 코드의 PRJCAT 이름 ('IMC'·'MICE'·'번역'). */
export const FieldKindOps = (field: string): SqlOps<string | null> => ({
  sql: `SELECT code_name FROM sys_code WHERE code_parent = 'PRJCAT' AND code = :field LIMIT 1`,
  parameters: [param("field", field, "text")],
  mapper: (rows) => (rows[0] ? readText(rows[0], "code_name") : null),
});

export const KIND_OF_PROJECT = `(SELECT c.code_name FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code = p.prj_field LIMIT 1)`;

/** :sid 가 이 프로젝트의 PM 인가 — 총괄PM·추가 총괄PM·작업 담당PM·추가 담당PM. */
export const INVOLVED = (sid: string) => `(
  p.prj_pm_id = :${sid}
  OR :${sid} = ANY (p.prj_pm_extra)
  OR EXISTS (SELECT 1 FROM job j
              WHERE j.project_id = p.id AND j.deleted = false
                AND (j.job_pm_id = :${sid} OR :${sid} = ANY (j.job_pm_extra)))
)`;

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

export type ImcSheetJob = {
  id: string;
  jobCode: string | null;
  jobName: string | null;
  subtasks: ImcSheetSubtask[];
  /** MICE 시트 (2026-12-10) — 세부작업 원본(내용·단가·수량·금액·맞춤 줄·계산 설정 포함). IMC 시트에는 없다. */
  miceSubtasks?: unknown[];
  /**
   * Revenue for this job, VAT INCLUSIVE, as the MICE estimate sheet's adjust row and final total read it.
   * job_price_ksum + neotms_job_vat_effective(...), so a KRW job whose job_price_vat is NULL -- which is every
   * job the ETL loads, because the legacy system stored supply amounts only -- is charged 10% of the supply,
   * the same basis settlements and billing use (neotms_project_sales_vat). Zero-rated: the supply unchanged.
   */
  salesIncl?: string | null;
  /**
   * Revenue for this job, SUPPLY amount: job_price_ksum verbatim. Supplied so no caller recovers the supply by
   * dividing salesIncl by 1.1 -- on a zero-rated job the VAT is 0, so that division would shrink the supply to
   * a 1.1th of itself, and on a KRW job it only reintroduces rounding this column already settles.
   */
  salesSupply?: string | null;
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
  kind: "vat" | "wht" | "none" | "etc";
  /** 이어진 PO — 지워진 PO 면 null(다시 PO 없는 줄). */
  poId: string | null;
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

export const toProject = (row: SqlRow): ImcSheetProject => ({
  id: readId(row, "prj_id") ?? "",
  prjCode: readText(row, "prj_code") ?? "",
  prjName: readText(row, "prj_name"),
  prjState: readText(row, "prj_state"),
  sday: readText(row, "prj_sday"),
  eday: readText(row, "prj_eday"),
  year: Number(readText(row, "prj_year") ?? "0") || 0,
});

export const PROJECT_COLUMNS = `
  p.id AS prj_id, p.prj_code, p.prj_name, p.prj_state, p.prj_sday, p.prj_eday,
  EXTRACT(YEAR FROM COALESCE(p.prj_eday, p.prj_sday, (p.created_at AT TIME ZONE 'Asia/Seoul')::date))::int::text AS prj_year
`;

export function readSubtasks(raw: unknown): ImcSheetSubtask[] {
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

export const toLine = (row: SqlRow): ImcSheetLine => {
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

export const LINE_COLUMNS = `
  l.id AS line_id, l.job_id, l.line_subtask, l.line_day, l.line_memo, l.line_amount, l.line_deduct,
  (SELECT po.id FROM purchase_order po WHERE po.id = l.po_id AND po.deleted = false) AS live_po_id
`;

export type ProjectFacts = ImcSheetProject & { pmNames: string[]; involved: boolean; kind: SheetKind; mice: ImcSheetMiceInfo };

export const names = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((n): n is string => typeof n === "string") : []);

export const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** 저장된 산출내역서를 읽는다 — 모양이 어긋난 값은 빈 값으로. */
export function readEstimate(raw: unknown): ImcEstimate {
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

export const PeopleOps = (kind: SheetKind): SqlOps<ImcSheetPerson[]> => ({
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

export const StaffFactsOps = (staffId: string): SqlOps<{ position: string | null; imc: boolean; mice: boolean } | null> => ({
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

export const ProjectsOfOps = (staffId: string, kind: SheetKind): SqlOps<ImcSheetProject[]> => ({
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

/** 프로젝트 한 건 + 부르는 사람이 PM 인가. IMC·MICE 프로젝트가 아니면 null. */
export const ProjectOps = (projectId: string, callerId: string): SqlOps<ProjectFacts | null> => ({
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

export const JobsOps = (projectId: string, kind: SheetKind): SqlOps<ImcSheetJob[]> => ({
  sql: `
    SELECT j.id, j.job_code, j.job_name, j.job_subtasks,
           COALESCE(j.job_price_ksum, 0) AS sales_supply,
           (COALESCE(j.job_price_ksum, 0)
              + neotms_job_vat_effective(j.job_price_vat, j.job_price_ksum, j.coin_code)) AS sales_incl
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
      // Both sheets get the money. The MICE estimate sheet solves its adjust row against it; the IMC
      // sheet falls back to it for 총 예산 when nobody has typed a 액면 예산 yet, which is every job the
      // ETL loads and every job converted out of LINGUISTICS -- job_subtasks is written only by an
      // explicit job edit, so a converted job carries the column default and summing it gives 0. A
      // project with no budget breakdown still has revenue, and a 총 예산 of 0 reported it as spent.
      salesIncl: readMoney(r, "sales_incl"),
      salesSupply: readMoney(r, "sales_supply"),
      // The raw jsonb, which only the MICE estimate sheet reads. `subtasks` above is the same column
      // parsed into the IMC shape, so handing this to the IMC sheet as well would be a second reading
      // of one column under two meanings.
      ...(kind === "MICE"
        ? { miceSubtasks: Array.isArray(r["job_subtasks"]) ? (r["job_subtasks"] as unknown[]) : [] }
        : {}),
    })),
});

export const PosOps = (projectId: string, kind: SheetKind): SqlOps<ImcSheetPo[]> => ({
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

export const SalesOps = (projectId: string): SqlOps<string | null> => ({
  sql: `
    SELECT SUM(COALESCE(j.job_price_ksum, 0)
                 + neotms_job_vat_effective(j.job_price_vat, j.job_price_ksum, j.coin_code)) AS sales
      FROM job j
     WHERE j.project_id = :pid AND j.deleted = false
  `,
  parameters: [param("pid", projectId, "id")],
  mapper: (rows) => (rows[0] ? readMoney(rows[0], "sales") : null),
});

export const FormatOps = (projectId: string): SqlOps<ImcSheetFormat> => ({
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

export const LinesOps = (projectId: string): SqlOps<ImcSheetLine[]> => ({
  sql: `
    SELECT ${LINE_COLUMNS}
      FROM imc_sheet_line l
     WHERE l.project_id = :pid
     ORDER BY l.line_day NULLS LAST, l.id
  `,
  parameters: [param("pid", projectId, "id")],
  mapper: (rows) => rows.map(toLine),
});

export const LineProjectOps = (lineId: string): SqlOps<string | null> => ({
  sql: `SELECT project_id FROM imc_sheet_line WHERE id = :id`,
  parameters: [param("id", lineId, "id")],
  mapper: (rows) => (rows[0] ? readId(rows[0], "project_id") : null),
});

/** 줄에 쓸 열 — 들어온 것만. */
export function lineAssignments(input: ImcSheetLineInput) {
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

/** 들어온 열만 쓰는 INSERT/UPDATE 의 한 조각 — `lineAssignments` 가 만든 것. */
export type LineAssignment = ReturnType<typeof lineAssignments>[number];

/**
 * 시트 서식 저장 — 칸·열너비·행높이는 병합하고(지운 키는 빼고), 나머지는 통째로 바꾼다.
 *
 * 대시보드(ImcDashFormatSaveOps)와 같은 모양이지만 표가 다르고 'estimate'·'blankTail' 이 더 있다.
 * 보낸 적 없는 항목(`has*` 가 거짓)은 기존 값을 그대로 둔다 — 화면이 일부만 보내도 안전하게.
 */
export const ImcSheetFormatSaveOps = (
  projectId: string,
  patch: ImcSheetFormatPatch,
  cells: { set: Record<string, unknown>; del: string[] },
  cols: { set: Record<string, unknown>; del: string[] },
  rowH: { set: Record<string, unknown>; del: string[] },
  actor: string,
): SqlOps<null> => ({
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
    param("rowset", rowH.set, "json"),
    param("rowdel", rowH.del, "textArray"),
    param("hasOrder", patch.colOrder !== undefined),
    param("colOrder", patch.colOrder ?? null, "json"),
    param("hasExtra", patch.extraRows !== undefined),
    param("extraRows", patch.extraRows ?? null, "json"),
    param("hasEstimate", patch.estimate !== undefined),
    param("estimate", patch.estimate ?? null, "json"),
    param("hasHidden", patch.hiddenRows !== undefined),
    param("hiddenRows", patch.hiddenRows ?? null, "json"),
    param("hasTail", patch.blankTail !== undefined),
    param("blankTail", patch.blankTail ?? null, "json"),
    param("hasCf", patch.cf !== undefined),
    param("cf", patch.cf ?? null, "json"),
    param("by", actor),
  ],
  mapper: () => null,
});

/** 그 작업이 이 프로젝트의 (살아 있는) 작업인가. */
export const LineJobBelongsOps = (jobId: string, projectId: string): SqlOps<boolean> => ({
  sql: `SELECT 1 FROM job WHERE id = :jid AND project_id = :pid AND deleted = false`,
  parameters: [param("jid", jobId, "id"), param("pid", projectId, "id")],
  mapper: (rows) => rows.length > 0,
});

/** 그 PO 가 이 프로젝트의, 이 시트 종류(IMC·MICE)의 PO 인가. */
export const LinePoBelongsOps = (poId: string, projectId: string, kind: SheetKind): SqlOps<boolean> => ({
  sql: `SELECT 1 FROM purchase_order WHERE id = :po AND project_id = :pid AND deleted = false AND po_type = :kind`,
  parameters: [param("po", poId, "id"), param("pid", projectId, "id"), param("kind", kind, "text")],
  mapper: (rows) => rows.length > 0,
});

/**
 * 줄 하나 만들기. 들어온 열만 쓴다.
 *
 * `WITH ins AS (INSERT ... RETURNING *) SELECT <열> FROM ins l` — RETURNING 만으로는 LINE_COLUMNS
 * 가 쓰는 별칭(l.)과 계산 칸을 낼 수 없어서, 넣은 줄을 그대로 한 번 더 고른다.
 */
export const ImcSheetLineInsertOps = (
  projectId: string,
  cols: readonly LineAssignment[],
  actor: string,
): SqlOps<ImcSheetLine | null> => ({
  sql: `
    WITH ins AS (
      INSERT INTO imc_sheet_line (project_id, created_by${cols.map((c) => `, ${c.column}`).join("")})
      VALUES (:pid, :actor${cols.map((c) => `, :${c.column}`).join("")})
      RETURNING *
    )
    SELECT ${LINE_COLUMNS} FROM ins l
  `,
  parameters: [param("pid", projectId, "id"), param("actor", actor, "text"), ...cols.map((c) => param(c.column, c.value, c.kind))],
  mapper: (rows) => (rows[0] ? toLine(rows[0]) : null),
});

/** 줄 하나 고치기 — 들어온 열만. 고친 줄, 없으면 null. */
export const ImcSheetLineUpdateOps = (
  lineId: string,
  cols: readonly LineAssignment[],
  actor: string,
): SqlOps<ImcSheetLine | null> => ({
  sql: `
    WITH up AS (
      UPDATE imc_sheet_line
         SET ${cols.map((c) => `${c.column} = :${c.column}`).join(", ")}, updated_at = now(), updated_by = :actor
       WHERE id = :id
      RETURNING *
    )
    SELECT ${LINE_COLUMNS} FROM up l
  `,
  parameters: [param("id", lineId, "id"), param("actor", actor, "text"), ...cols.map((c) => param(c.column, c.value, c.kind))],
  mapper: (rows) => (rows[0] ? toLine(rows[0]) : null),
});

/** 줄 하나 지우기 (진짜로 — 시트 줄은 표시만 지우지 않는다). */
export const ImcSheetLineDeleteOps = (lineId: string): SqlOps<null> => ({
  sql: `DELETE FROM imc_sheet_line WHERE id = :id`,
  parameters: [param("id", lineId, "id")],
  mapper: () => null,
});

/** 바뀐 칸을 기록에 남긴다 — 값이 같은 줄은 WHERE 가 걸러서 아무것도 남기지 않는다. */
export const ImcCellHistoryInsertOps = (projectId: string, entries: unknown, actor: string): SqlOps<null> => ({
  sql: `
    INSERT INTO imc_cell_history (project_id, sheet, cell_key, cell_addr, old_value, new_value, changed_by)
    SELECT :pid, x.sheet, x.key, x.addr, NULLIF(x.old, ''), NULLIF(x.new, ''), :actor
      FROM jsonb_to_recordset(:entries) AS x(sheet text, key text, addr text, old text, new text)
     WHERE NULLIF(x.old, '') IS DISTINCT FROM NULLIF(x.new, '')
  `,
  parameters: [param("pid", projectId, "id"), param("entries", entries, "json"), param("actor", actor, "text")],
  mapper: () => null,
});

/** 한 칸의 수정 기록, 최근 것부터. */
export const ImcCellHistoryListOps = (
  projectId: string,
  sheet: string,
  cellKey: string,
): SqlOps<ImcCellHistoryEntry[]> => ({
  sql: `
    SELECT to_char(h.changed_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') AS changed_at,
           h.changed_by, s.mgr_name AS changed_by_name, h.cell_addr, h.old_value, h.new_value
      FROM imc_cell_history h
      LEFT JOIN staff s ON s.mgr_id = h.changed_by AND s.deleted = false
     WHERE h.project_id = :pid AND h.sheet = :sheet AND h.cell_key = :key
     ORDER BY h.changed_at DESC, h.id DESC
     LIMIT 200
  `,
  parameters: [param("pid", projectId, "id"), param("sheet", sheet, "text"), param("key", cellKey, "text")],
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
