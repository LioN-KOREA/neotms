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
import { billingLineText, prepayUse, salesArchiveKind, settleCellText } from "../frontend/src/features/pmsheet/settle";
import { addLine, canAddLine, draftFromLines, dueOf, lineMax, linesFromDraft, partTotals, removeLine, setAmount, setMethod } from "../frontend/src/features/projects/billingDraft";
import { sheetMoneyPatch } from "../frontend/src/features/jobs/sheetMoney";
import { isSheetAdmin, SHEET_KINDS, sheetKindAt, sheetKindsFor } from "../frontend/src/shared/sheetKinds";

const SUPER = "NEOTMS_USER_ATTRIBUTE_SUPERUSER";
// db/050 이 역할에 처음 넣어 주는 시트 권한 — 예전 "PM 역할 → PM 시트" 규칙을 그대로 재현한다.
const SHEET_GRANTS: Record<string, string[]> = {
  PRJ_MGR: ["NEOTMS_PERMISSION_WORKSPACE_PM_SHEET"],
  ROLE_IMC: ["NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET"],
  SALES_MGR: ["NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET"],
};
const who = (roleCode: string | null, attrs: string[] = [], isSuperuser = false) => ({
  roleCode,
  attributes: new Set(attrs),
  isSuperuser,
  permissions: new Set(SHEET_GRANTS[roleCode ?? ""] ?? []),
});
const profile = (roleCode: string | null, attrs: string[] = []) => ({
  roleCode,
  attributes: attrs,
  bootstrapAdmin: false,
  permissions: SHEET_GRANTS[roleCode ?? ""] ?? [],
});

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
    expect(SHEET_KINDS.map((k) => k.kind)).toEqual(["pm", "sales", "imc", "mice"]);
    expect(sheetKindAt("/workspace")?.kind).toBe("pm");
    expect(sheetKindAt("/workspace/sales")?.kind).toBe("sales");
  });
  test("PM gets the PM sheet, admin gets every kind, others none", () => {
    expect(sheetKindsFor(profile("PRJ_MGR")).map((k) => k.kind)).toEqual(["pm"]);
    expect(sheetKindsFor(profile("NEOTMS_SYSADMIN"))).toEqual(SHEET_KINDS);
    expect(sheetKindsFor(profile("SALES_MGR", [SUPER]))).toEqual(SHEET_KINDS);
    expect(sheetKindsFor(profile("SALES_MGR")).map((k) => k.kind)).toEqual(["sales"]);
    expect(sheetKindsFor(profile("ROLE_OTHER"))).toEqual([]);
    // IMC 업무 워크시트도 세부 권한으로 (db/051) — IMC 속성만으로는 안 보인다.
    expect(sheetKindsFor(profile("ROLE_IMC")).map((k) => k.kind)).toEqual(["imc"]);
    expect(sheetKindsFor(profile("ROLE_OTHER", ["NEOTMS_USER_ATTRIBUTE_IMC"]))).toEqual([]);
    expect(sheetKindsFor({ ...profile("PRJ_MGR"), permissions: ["NEOTMS_PERMISSION_WORKSPACE_PM_SHEET", "NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET"] }).map((k) => k.kind)).toEqual(["pm", "imc"]);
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
      "행ID", "작업 그룹", "PRCODE", "진행 상태", "착수일", "납품일", "운영PM", "업체명", "프로젝트명", "담당자",
      "Email", "연락처", "물량", "단가", "할인액", "금액", "청구", "정산", "비고",
    ]);
  });
  test("정산 칸: 청구 줄 / 정산 줄 (2026-12-04)", () => {
    expect(billingLineText({ kind: "bill", method: "세금계산서", day: "2026-12-03", amount: null })).toBe("12/03 발행");
    expect(billingLineText({ kind: "bill", method: "나라빌", day: null, amount: null })).toBe("나라빌 청구");
    expect(billingLineText({ kind: "settle", method: "계좌송금", day: "2026-12-10", amount: "1500000.00" })).toBe("12/10 계좌송금 1,500,000");
    expect(
      settleCellText([
        { kind: "bill", method: "세금계산서", day: "2026-12-03", amount: "300000" },
        { kind: "bill", method: "현금영수증", day: "2026-12-04", amount: "200000" },
        { kind: "settle", method: "카드결제", day: "2026-12-05", amount: null },
      ]),
    ).toBe("12/03 발행 300,000 · 12/04 현금영수증 200,000\n12/05 카드결제");
    expect(settleCellText([])).toBe("");
    expect(settleCellText(undefined)).toBe("");
  });
  test("rows: projects whose 영업담당자 is the owner; writes allowed on them", () => {
    const d = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops.ts"), "utf8");
    expect(d).toContain("export const SalesSheetRowsOps");
    expect(d).toContain("AND COALESCE(j.sales_staff_id, p.prj_mgr_id) = :staff_id");
    expect(d).toContain("OR COALESCE(j.sales_staff_id, p.prj_mgr_id) = :staff_id");
    const sql = readFileSync(path.join(__dirname, "../db/001_schemas.sql"), "utf8");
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
  test("archive: 완료 + 전체 청구 요청 이상 (2026-12-15), 우클릭 선택 행, kept apart by sheet kind", () => {
    const sheet = src("frontend/src/features/pmsheet/PmSheet.tsx");
    expect(sheet).toContain("(jobState ?? '').trim() === '완료' && SALES_ARCHIVE_BILL.has(billState ?? '')");
    expect(sheet).toContain("new Set(['전체 청구 요청', '일부 발행', '전체 발행'])");
    expect(sheet).toContain("topJobs.filter((r) => !inLabel.has(r.jobId) && archivePicked.includes(r.jobId))");
    expect(sheet).toContain("salesReady(r.jobState, r.billState)");
    // DEFAULT 'pm' is the part worth keeping: every row that predates the 영업 sheet reads as a PM
    // row through it, rather than as a row belonging to no sheet at all.
    expect(src("db/001_schemas.sql")).toMatch(/sheet\s+text NOT NULL DEFAULT 'pm'::text/);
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
    expect(s).toContain("if (column.spec.kind === 'date') return toYmd(text) ?? text");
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
  test("salesArchiveKind: 전체 정산 = settled, 선결제 다 소진 = prepay, 그 밖 = none (2026-12-04 2차)", () => {
    expect(salesArchiveKind({ settleState: "전체 정산" })).toBe("settled");
    expect(salesArchiveKind({ settleState: "일부 정산" })).toBeNull();
    expect(salesArchiveKind({ settleState: null })).toBeNull();
    expect(salesArchiveKind({})).toBeNull();
    expect(salesArchiveKind({ prepays: pp, prjPrepayShort: "0" })).toBe("prepay");
    expect(salesArchiveKind({ prepays: pp, prjPrepayShort: "5000" })).toBeNull();
    expect(salesArchiveKind({ prepays: pp, prjPrepayShort: "5000", settleState: "전체 정산" })).toBe("settled");
  });
  test("sales rows carry the shortfall", () => {
    expect(toSalesSheetRow({ job_id: "1", project_id: "2", prj_prepay_short: "1500.00" }).prjPrepayShort).toBe("1500.00");
  });
});

describe("프로젝트 청구·정산 탭 (2026-12-04)", () => {
  test("저장된 줄 → 입력: 옛 '전액' 줄은 청구·정산할 금액으로, 저장은 금액을 늘 적는다", () => {
    const d = draftFromLines([{ kind: "bill", method: "세금계산서", day: "2026-12-03", amount: null }], 700000);
    expect(d.bill.lines).toEqual([{ method: "세금계산서", day: "2026-12-03", amount: "700000" }]);
    expect(d.settle.lines).toEqual([{ method: "", day: "", amount: "" }]);
    expect(linesFromDraft(d, 700000)).toEqual([{ kind: "bill", method: "세금계산서", day: "2026-12-03", amount: "700000" }]);
    expect(linesFromDraft(draftFromLines([], 100), 100)).toEqual([]);
  });
  test("유형을 고르면 남은 잔액 전부, 금액은 잔액 안에서만, 잔액 0 이면 줄 추가 막음", () => {
    const due = 700000;
    let p = draftFromLines([], due).bill;
    p = setMethod(p, 0, "세금계산서", due);
    expect(p.lines[0]!.amount).toBe("700000");
    expect(canAddLine(p, due)).toBe(false);
    p = setAmount(p, 0, "400000", due);
    expect(partTotals(p, due)).toEqual({ amount: 400000, left: 300000 });
    expect(canAddLine(p, due)).toBe(true);
    p = addLine(p);
    expect(lineMax(p, 1, due)).toBe(300000);
    p = setMethod(p, 1, "나라빌", due);
    expect(p.lines[1]!.amount).toBe("300000");
    p = setAmount(p, 1, "999999", due);
    expect(p.lines[1]!.amount).toBe("300000");
    p = setMethod(p, 1, "현금영수증", due);
    expect(p.lines[1]!.amount).toBe("300000");
    p = removeLine(p, 1);
    expect(p.lines.length).toBe(1);
    expect(setMethod(p, 0, "", due).lines[0]).toEqual({ method: "", day: "", amount: "" });
  });
  test("검사: 숫자가 아니거나 합이 넘치면 오류, dueOf", () => {
    const bad = { bill: { lines: [{ method: "나라빌", day: "", amount: "abc" }] }, settle: { lines: [] } };
    expect("error" in (linesFromDraft(bad, 100) as object)).toBe(true);
    const over = { bill: { lines: [{ method: "나라빌", day: "", amount: "150" }] }, settle: { lines: [] } };
    expect("error" in (linesFromDraft(over, 100) as object)).toBe(true);
    expect(dueOf("1000000", "300000")).toBe(700000);
    expect(dueOf("100", "300")).toBe(0);
  });
});

describe("영업 시트 금액 고치기 (2026-12-04)", () => {
  const job = { coinCode: "KRW", jobVolume: "1000", jobRawVolume: "1000", jobBasis: "1", jobPrice: "100", jobPriceMode: "unit", jobPriceDis: null, jobPriceVat: "10000.00", jobPriceKsum: "100000.00" };
  test("물량·단가·할인 → 합계·원화·세액 (원 미만 반올림)", () => {
    expect(sheetMoneyPatch(job, true, "salesVolume", "1500")).toEqual({
      jobVolume: "1500", jobRawVolume: "1500", jobPriceSum: "150000.00", jobPriceKsum: "150000.00", jobPriceVat: "15000.00",
    });
    expect(sheetMoneyPatch(job, true, "salesPrice", "95")).toMatchObject({ jobPrice: "95", jobPriceSum: "95000.00", jobPriceVat: "9500.00" });
    expect(sheetMoneyPatch(job, true, "salesDis", "5")).toMatchObject({ jobPriceDis: "5", jobPriceSum: "99995.00", jobPriceVat: "10000.00" });
    expect(sheetMoneyPatch(job, true, "salesDis", "")).toMatchObject({ jobPriceDis: null, jobPriceSum: "100000.00" });
  });
  test("기준이 1 이 아니면 액면 물량만", () => {
    expect(sheetMoneyPatch({ ...job, jobBasis: "250" }, true, "salesVolume", "10")).not.toHaveProperty("jobRawVolume");
  });
  test("영세율 원화는 세액 0 유지, 외화·부가세 포함·비언어·음수·초과 할인은 거절", () => {
    expect(sheetMoneyPatch({ ...job, jobPriceVat: "0.00" }, true, "salesPrice", "200")).toMatchObject({ jobPriceVat: "0.00" });
    expect(sheetMoneyPatch({ ...job, coinCode: "USD" }, true, "salesPrice", "1")).toHaveProperty("error");
    expect(sheetMoneyPatch({ ...job, jobPriceVatIncl: true }, true, "salesPrice", "1")).toHaveProperty("error");
    expect(sheetMoneyPatch(job, false, "salesPrice", "1")).toHaveProperty("error");
    expect(sheetMoneyPatch(job, true, "salesPrice", "-1")).toHaveProperty("error");
    expect(sheetMoneyPatch(job, true, "salesDis", "200000")).toHaveProperty("error");
  });
});

describe("작업 진행상태 청구 단계 빼기", () => {
  test("동기화 함수는 작업 진행상태를 건드리지 않는다", () => {
    /*
     * db/046 이 한 일은 둘이었다 — 동기화 함수에서 작업 진행상태를 쓰는 부분을 빼고, 이미
     * '일부청구'·'전체청구' 로 적혀 있던 행을 '완료' 로 되돌리는 것. 뒤쪽은 되돌릴 행이 없는
     * 새 데이터베이스에서 할 일이 없으므로 스쿼시가 지웠다. 남는 것은 함수가 작업 진행상태를
     * 쓰지 않는다는 쪽이고, 그게 애초에 결함이었던 쪽이다.
     */
    const sql = readFileSync(path.join(__dirname, "../db/001_schemas.sql"), "utf8");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION neotms_billing_sync_project(pid bigint, actor text DEFAULT NULL)");
    const fn = /CREATE OR REPLACE FUNCTION neotms_billing_sync_project[\s\S]*?\n\$\w*\$;/.exec(sql)?.[0] ?? "";
    expect(fn).toBeTruthy();
    expect(fn).not.toMatch(/UPDATE job SET job_state/);
    /*
     * 그리고 빠진 두 상태는 고를 수도 없다. 주석을 지우고 본다 — 목록의 주석이 뺀 이유를 적으면서
     * 두 값을 그대로 쓰고, 그 문장이 빠진 것을 "잊은 것"이 아니라 "결정"으로 읽히게 한다.
     */
    const codes = readFileSync(path.join(__dirname, "../frontend/src/apis/neotms.codes.ts"), "utf8");
    const states = /export const JOB_STATES: readonly CodeOption\[\] = \[([\s\S]*?)\]/.exec(codes);
    expect(states).not.toBeNull();
    const picked = states![1]!.replace(/\/\/[^\n]*/g, " ");
    for (const w of ["일부청구", "전체청구"]) expect(picked).not.toContain(w);
  });
});

describe("청구·정산 서버·DB (db/026)", () => {
  const sql = readFileSync(path.join(__dirname, "../db/001_schemas.sql"), "utf8");
  test("상태 동기화 규칙과 '완료' → '납품'", () => {
    expect(sql).toContain("CREATE TABLE project_billing");
    expect(sql).toContain("neotms_billing_sync_project");
    /*
     * db/026 의 백필(`UPDATE project SET prj_state = '납품' WHERE prj_state = '완료'`)은 고칠 행이
     * 없으므로 스쿼시가 지웠다. 남는 것은 함수가 네 상태를 모두 다룬다는 쪽 — 옛 데이터에는
     * 아직 들어 있고, prj_state 는 CHECK 가 없는 자유 텍스트라서 함수가 유일한 처리 지점이다.
     */
    for (const w of ["'청구·정산'", "'종료'", "'일부청구'", "'전체청구'"]) expect(sql).toContain(w);
  });
  test("시트 상태 연동: 옛 '완료' 는 납품으로 (청구·정산·종료는 db/027 에서 진행 상태에서 빠짐)", () => {
    const d = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops.ts"), "utf8");
    expect(d).not.toContain("st_billing");
    expect(d).toContain("st_done_legacy");
  });
  test("routes", () => {
    const h = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/neotms.handler.ts"), "utf8");
    expect(h).toContain('path: `${PROJECTS}/:id/billing`, method: "GET"');
    expect(h).toContain('path: `${PROJECTS}/:id/billing`, method: "PUT"');
  });
});

describe("날짜 칸 ‹ › 와 +2 +4 +7 (2026-12-04)", () => {
  const field = readFileSync(path.join(__dirname, "../frontend/src/shared/ui/DateField.tsx"), "utf8");
  test("모든 날짜 글자칸(DateTextInput) 안 양쪽에 하루 앞·뒤 단추, 포커스를 빼앗지 않는다", () => {
    const body = field.slice(field.indexOf("export function DateTextInput"), field.indexOf("function CalendarPopup"));
    expect(body).toContain("shift(side === 'l' ? -1 : 1)");
    expect(body).toContain("onMouseDown={(e) => e.preventDefault()}");
    expect(body).toContain("{arrow('l')}");
    expect(body).toContain("{arrow('r')}");
    expect(field).toContain("iconSpace />");
  });
  test("보조 단추는 오늘 +2 +4 +7", () => {
    expect(field).toContain("const DAY_STEPS = [2, 4, 7] as const");
  });
});

describe("오류 보고 (db/047, 2026-12-15)", () => {
  test("행동 기록: 최근 것만, 저장 요청·실패 구분, 보낼 몫 30/20", async () => {
    const log = await import("../frontend/src/shared/errorReport/actionLog");
    log.clearLog();
    for (let i = 0; i < 50; i++) log.logAction("단추", `b${String(i)}`);
    log.logApi("GET", "/api/v0/projects?q=1", 200);
    log.logApi("PATCH", "/api/v0/jobs/1", 200);
    log.logApi("POST", "/api/v0/x", 500, "boom");
    const snap = log.snapshotLog();
    expect(snap.actions).toHaveLength(30);
    expect(snap.actions[snap.actions.length - 1]?.text).toBe("PATCH /api/v0/jobs/1 → 200");
    expect(snap.errors.map((e) => e.text)).toEqual(["POST /api/v0/x → 500 boom"]);
  });
  test("권한·알림 종류·표", () => {
    const sql = readFileSync(path.join(__dirname, "../db/001_schemas.sql"), "utf8");
    expect(sql).toContain("CREATE TABLE error_report");
    expect(sql).toContain("'NEOTMS_PERMISSION_ERROR_REPORT_READ'");
    expect(sql).toContain("'error_report'");
  });
});
