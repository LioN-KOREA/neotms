/**
 * 업무 워크시트 종류와 접근 (팀장님 2026-12-03): PM 업무 워크시트는 PM 역할과 시스템관리자(역할 또는 속성)만,
 * 타PM 시트는 같은 종류(PM)끼리만 — 관리자는 모두. 관리자에게만 시트 종류 손잡이.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  canUsePmSheet,
  canUseSalesSheet,
  isSheetAdmin as serverAdmin,
  mayOpenSheetOf,
  pmSheetAccess,
} from "../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsSheetAccess";
import { toSalesSheetRow } from "../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops";
import { parseSettle, prepayUse, salesArchiveKind, settleText } from "../frontend/src/features/pmsheet/settle";
import { parseSheetDate } from "../frontend/src/features/pmsheet/sheetFormat";
import { isSheetAdmin, SHEET_KINDS, sheetKindAt, sheetKindsFor } from "../frontend/src/shared/sheetKinds";

const SUPER = "NEOTMS_USER_ATTRIBUTE_SUPERUSER";
const who = (roleCode: string | null, attrs: string[] = [], isSuperuser = false) => ({
  roleCode,
  attributes: new Set(attrs),
  isSuperuser,
});
const profile = (roleCode: string | null, attrs: string[] = []) => ({ roleCode, attributes: attrs, bootstrapAdmin: false });

describe("server: who may use the PM sheet", () => {
  test("PM role and administrators (role or attribute) only", () => {
    expect(canUsePmSheet(who("PRJ_MGR"))).toBe(true);
    expect(canUsePmSheet(who("NEOTMS_SYSADMIN"))).toBe(true);
    expect(canUsePmSheet(who("SALES_MGR", [SUPER]))).toBe(true);
    expect(canUsePmSheet(who("SALES_MGR"))).toBe(false);
    expect(canUsePmSheet(who(null))).toBe(false);
    expect(serverAdmin(who("SALES_MGR", [], true))).toBe(true);
  });
  test("another person's sheet: PM sees PMs only, admin sees all", () => {
    const pm = who("PRJ_MGR");
    expect(mayOpenSheetOf(pm, { roleCode: "PRJ_MGR", admin: false })).toBe(true);
    expect(mayOpenSheetOf(pm, { roleCode: "NEOTMS_SYSADMIN", admin: true })).toBe(false);
    expect(mayOpenSheetOf(pm, { roleCode: "SALES_MGR", admin: false })).toBe(false);
    expect(mayOpenSheetOf(who("NEOTMS_SYSADMIN"), { roleCode: "SALES_MGR", admin: false })).toBe(true);
  });
  test("sheet routes are wrapped; handover sending and prefs are not", () => {
    const h = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/neotms.handler.ts"), "utf8");
    expect(h).toContain('{ path: "/api/v0/pm-sheet", method: "GET", handler: pmSheetOnly(handleGetPmSheet)');
    expect(h).toContain('{ path: "/api/v0/pm-sheet/staff", method: "GET", handler: pmSheetOnly(handleListPmStaff)');
    expect(h).toContain('{ path: "/api/v0/pm-sheet/handovers", method: "POST", handler: handleCreateHandovers,');
    expect(h).toContain('{ path: "/api/v0/pm-sheet/prefs", method: "GET", handler: handleReadMyPmPrefs,');
  });
});

describe("screen: sheet kinds", () => {
  test("only built kinds; PM sheet at /workspace, 영업 sheet at /workspace/sales", () => {
    expect(SHEET_KINDS.map((k) => k.kind)).toEqual(["pm", "sales"]);
    expect(sheetKindAt("/workspace")?.kind).toBe("pm");
    expect(sheetKindAt("/workspace/sales")?.kind).toBe("sales");
  });
  test("PM gets the PM sheet, admin gets every kind, others none", () => {
    expect(sheetKindsFor(profile("PRJ_MGR")).map((k) => k.kind)).toEqual(["pm"]);
    expect(sheetKindsFor(profile("NEOTMS_SYSADMIN"))).toEqual(SHEET_KINDS);
    expect(sheetKindsFor(profile("SALES_MGR", [SUPER]))).toEqual(SHEET_KINDS);
    expect(sheetKindsFor(profile("SALES_MGR")).map((k) => k.kind)).toEqual(["sales"]);
    expect(sheetKindsFor(profile("ROLE_IMC"))).toEqual([]);
    expect(sheetKindsFor(undefined)).toEqual([]);
    expect(isSheetAdmin(profile("ROLE_X", [SUPER]))).toBe(true);
  });
  test("menu hidden without a kind; switcher only for admins", () => {
    const src = (p: string) => readFileSync(path.join(__dirname, "../frontend/src", p), "utf8");
    expect(src("shared/permissions.ts")).toContain("(!item.workSheet || sheetKindsFor(profile).length > 0)");
    expect(src("NeotmsApp.tsx")).toContain("{full && isSheetAdmin(profile) ? <SheetKindSwitcher /> : null}");
    expect(src("routes.tsx")).toContain("<RequireSheetKind>");
  });
});

describe("영업 업무 워크시트 (2026-12-03)", () => {
  test("server: sales role and administrators", async () => {
    expect(canUseSalesSheet(who("SALES_MGR"))).toBe(true);
    expect(canUseSalesSheet(who("NEOTMS_SYSADMIN"))).toBe(true);
    expect(canUseSalesSheet(who("PRJ_MGR"))).toBe(false);
    const caller = (roleCode: string) => ({ ...who(roleCode), staffId: "5" }) as unknown as Parameters<typeof pmSheetAccess>[0];
    expect(await pmSheetAccess(caller("SALES_MGR"), undefined, "sales")).toBeNull();
    expect((await pmSheetAccess(caller("PRJ_MGR"), undefined, "sales"))?.status).toBe(403);
    expect((await pmSheetAccess(caller("SALES_MGR"), undefined, "pm"))?.status).toBe(403);
    // 시트 공통 경로(종류 없음)는 영업담당자도 쓴다 — 행 값·칸·설정 쓰기
    expect(await pmSheetAccess(caller("SALES_MGR"), undefined, undefined)).toBeNull();
    expect((await pmSheetAccess(caller("ROLE_IMC"), undefined, undefined))?.status).toBe(403);
    expect((await pmSheetAccess(caller("SALES_MGR"), undefined, "x"))?.status).toBe(400);
  });
  test("columns in the order of the request", () => {
    const src = readFileSync(path.join(__dirname, "../frontend/src/features/pmsheet/sheetColumns.ts"), "utf8");
    const part = src.slice(src.indexOf("export const SALES_COLUMNS"), src.indexOf("export const fixedColumnsOf"));
    const labels = [...part.matchAll(/label: '([^']+)'/g)].map((m) => m[1]);
    expect(labels).toEqual([
      "행ID", "Proj. No", "Proj Code.", "착수일", "납품일", "운영PM", "업체명", "프로젝트명", "담당자",
      "Email", "연락처", "물량", "단가", "할인액", "금액", "정산", "비고",
    ]);
  });
  test("정산: MM/DD + 발행 / 카드결제 / 나라빌 청구", () => {
    const pd = (t: string) => parseSheetDate(t, false, new Date(2026, 11, 3));
    expect(settleText("세금계산서", "2026-12-03")).toBe("12/03 발행");
    expect(settleText("카드결제", "2026-11-30")).toBe("11/30 카드결제");
    expect(settleText("나라빌", null)).toBe("나라빌 청구");
    expect(settleText(null, null)).toBe("");
    expect(parseSettle("12/3 발행", pd)).toEqual({ ok: true, method: "세금계산서", day: "2026-12-03" });
    expect(parseSettle("12.03 카드", pd)).toEqual({ ok: true, method: "카드결제", day: "2026-12-03" });
    expect(parseSettle("나라빌 청구", pd)).toEqual({ ok: true, method: "나라빌", day: null });
    expect(parseSettle("", pd)).toEqual({ ok: true, method: null, day: null });
    expect(parseSettle("12/03 현금", pd).ok).toBe(false);
  });
  test("rows: projects whose 영업담당자 is the owner; writes allowed on them", () => {
    const d = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops.ts"), "utf8");
    expect(d).toContain("export const SalesSheetRowsOps");
    expect(d).toContain("AND p.prj_mgr_id = :staff_id");
    expect(d).toContain("OR p.prj_mgr_id = :staff_id");
    const sql = readFileSync(path.join(__dirname, "../db/024_project_pay_and_sales_sheet.sql"), "utf8");
    expect(sql).toContain("prj_pay_method IN ('세금계산서', '카드결제', '나라빌')");
    expect(sql).toContain("'sales_columns', 'sales_cf', 'sales_filters', 'sales_view'");
  });
});

describe("영업 시트 탭·완료 업무 (2026-12-03, db/025)", () => {
  const src = (p: string) => readFileSync(path.join(__dirname, "..", p), "utf8");
  test("tabs: 내 업무 · 완료 업무 · 타 영업 업무 (no 인계)", () => {
    const v = src("frontend/src/features/pmsheet/PmSheetView.tsx");
    expect(v).toContain("const kinds = sales ? KINDS.filter(([id]) => id !== 'handover') : KINDS");
    expect(v).toContain("{props.sales ? '타 영업 업무' : '타PM 업무'}");
    expect(src("frontend/src/routes.tsx")).toContain('<PmSheetView key="sales" mode="sales" />');
  });
  test("archive: 정산된 행 + 고른 행, kept apart by sheet kind", () => {
    expect(src("frontend/src/features/pmsheet/PmSheet.tsx")).toContain("!inLabel.has(r.jobId) && (inScope(r, scope) || picked.includes(r.jobId))");
    expect(src("db/025_archive_sheet_kind.sql")).toContain("ADD COLUMN IF NOT EXISTS sheet text NOT NULL DEFAULT 'pm'");
    const d = src("lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops.ts");
    expect(d).toContain("WHERE staff_id = :staff_id AND sheet = :sheet");
  });
  test("other sales sheets: sales role with sales role only", () => {
    const sales = who("SALES_MGR");
    expect(mayOpenSheetOf(sales, { roleCode: "SALES_MGR", admin: false }, "sales")).toBe(true);
    expect(mayOpenSheetOf(sales, { roleCode: "PRJ_MGR", admin: false }, "sales")).toBe(false);
    expect(mayOpenSheetOf(sales, { roleCode: "SALES_MGR", admin: false })).toBe(false);
  });
});

describe("날짜 칸 서식 (2026-12-03)", () => {
  test("toYmd reads whatever was typed", async () => {
    const { toYmd, formatSheetDate } = await import("../frontend/src/features/pmsheet/sheetFormat");
    const y = new Date().getFullYear();
    expect(toYmd("2026-12-03")).toBe("2026-12-03");
    expect(toYmd("12월3일")).toBe(`${y}-12-03`.replace(/^\d{4}/, toYmd("12월3일")!.slice(0, 4)));
    expect(toYmd("25.12.3")).toBe("2025-12-03");
    expect(toYmd("hello")).toBeNull();
    expect(toYmd("1203", false)).toBeNull();
    expect(formatSheetDate("2025-12-03", new Date(2026, 0, 5))).toBe("25/12/03(수)");
    expect(formatSheetDate("2026-12-03", new Date(2026, 0, 5))).toBe("12/03(목)");
  });
  test("custom column 서식: 날짜, free rows formatted, labels' free rows get month heads", () => {
    const src = (p: string) => readFileSync(path.join(__dirname, "..", p), "utf8");
    expect(src("frontend/src/features/pmsheet/sheetColumns.ts")).toContain("c.format === 'date'");
    const s = src("frontend/src/features/pmsheet/PmSheet.tsx");
    expect(s).toContain("📅 서식: 날짜");
    expect(s).toContain("text: freeRead(c.key).shown,");
    expect(s).toContain("if (column.spec.kind === 'date') return { ...c, text: toYmd(c.text) ?? c.text }");
    expect(src("frontend/src/features/pmsheet/sheetModel.ts")).toContain("const raw = (freeByPos.get(nextPos)?.handoverAt ?? '').trim()");
  });
});

describe("영업 정산 칸 선결제 소진 (2026-12-03)", () => {
  const src = (p: string) => readFileSync(path.join(__dirname, "..", p), "utf8");
  test("sales rows carry the project's prepayments", () => {
    const row = toSalesSheetRow({ job_id: "1", project_id: "2", prepays: [{ id: "5", code: "PRE_000001" }] });
    expect(row.prepays).toEqual([{ id: "5", code: "PRE_000001" }]);
    expect(toSalesSheetRow({ job_id: "1", project_id: "2", prepays: null }).prepays).toEqual([]);
    expect(src("lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops.ts")).toContain("JOIN prepayment pp ON pp.id = pj.prepay_id AND pp.deleted = false");
  });
  test("settle cell shows '선결제 소진·코드' and the code opens the ledger", () => {
    const sheet = src("frontend/src/features/pmsheet/PmSheet.tsx");
    expect(sheet).toContain("{ codes: row.prepays, onOpen: setLedgerOf, partial: prepayUse(row) === 'partial' }");
    expect(sheet).toContain("<LedgerModal id={ledgerOf} onClose={() => setLedgerOf(null)} />");
    expect(src("frontend/src/features/pmsheet/sheetCells.tsx")).toContain("선결제 소진·");
  });
});

describe("영업 아카이빙 범위·선결제 일부 소진 (2026-12-03)", () => {
  const pp = [{ id: "5", code: "PRE_000001" }];
  test("prepayUse: full / partial / none", () => {
    expect(prepayUse({ prepays: pp, prjPrepayShort: "0" })).toBe("full");
    expect(prepayUse({ prepays: pp, prjPrepayShort: "120000" })).toBe("partial");
    expect(prepayUse({ prepays: [], prjPrepayShort: null })).toBeNull();
  });
  test("salesArchiveKind: 계산서·카드·나라빌 + 날짜 = settled, 선결제 다 소진 = prepay, 미정산 = none", () => {
    expect(salesArchiveKind({ prjPayMethod: "세금계산서", prjPayDay: "2026-12-03" })).toBe("settled");
    expect(salesArchiveKind({ prjPayMethod: "카드결제", prjPayDay: "2026-12-03" })).toBe("settled");
    expect(salesArchiveKind({ prjPayMethod: "나라빌", prjPayDay: "2026-12-03" })).toBe("settled");
    expect(salesArchiveKind({ prjPayMethod: "세금계산서", prjPayDay: null })).toBeNull();
    expect(salesArchiveKind({ prepays: pp, prjPrepayShort: "0" })).toBe("prepay");
    expect(salesArchiveKind({ prepays: pp, prjPrepayShort: "5000" })).toBeNull();
    expect(salesArchiveKind({ prepays: pp, prjPrepayShort: "5000", prjPayMethod: "카드결제", prjPayDay: "2026-12-03" })).toBe("settled");
  });
  test("sales rows carry the shortfall", () => {
    expect(toSalesSheetRow({ job_id: "1", project_id: "2", prj_prepay_short: "1500.00" }).prjPrepayShort).toBe("1500.00");
  });
});
