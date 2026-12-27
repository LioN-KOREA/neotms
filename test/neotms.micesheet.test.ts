// MICE 업무 워크시트 (팀장님 2026-12-10) — 산출내역서·지출상세내역 칸 배치, 시트 종류·권한, 덧붙은 칸.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildMiceEstGrid,
  buildMiceSpendGrid,
  contactPhoneText,
  dotDate,
  miceManagerText,
  miceSpendSummary,
  periodText,
  readMiceSubtasks,
} from "../frontend/src/features/imcsheet/miceGridModel";
import { isBlankExt, isBlankSpend, poRow, readExt, type SpendRow } from "../frontend/src/features/imcsheet/imcSheetCalc";
import type { ImcSheetJob, ImcSheetMiceInfo, ImcSheetPo } from "../frontend/src/apis/imcSheet.types";
import { canUseSheetKind, readSheetKind } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcSheet";
import { canUseImcSheet, canUseMiceSheet } from "../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsSheetAccess";
import { NEOTMS_USER_ATTRIBUTE_IMC, NEOTMS_USER_ATTRIBUTE_MICE } from "../lambdas/common/layers/nodejs/auth/NeotmsAuthorities";
import { SHEET_KINDS } from "../frontend/src/shared/sheetKinds";

const info: ImcSheetMiceInfo = {
  leadName: "김팀장",
  extraNames: [],
  customer: "경제인문사회연구회",
  contactName: "김주희",
  contactPosition: "과장",
  contactDept: "연구지원2부",
  contactPhone: "02-123-4567",
  contactMobile: "010-2364-6041",
  contactEmail: "a@b.kr",
};
const job = (id: string, rows: unknown[], salesIncl: string | null = null): ImcSheetJob => ({
  id,
  jobCode: `J${id}`,
  jobName: `작업${id}`,
  subtasks: [],
  miceSubtasks: rows,
  salesIncl,
});
const body = (major: string, minor: string, content: string, amount: string) => ({ major, minor, content, amount, amountVatIncl: false });
const spend = (key: string, amount: string, extra: Partial<SpendRow> = {}): SpendRow => ({
  key,
  jobId: "1",
  subtask: "대관료",
  day: "12월 01일",
  iso: "2026-12-01",
  memo: "호텔",
  amount,
  kind: "vat",
  ...extra,
});
const est = (jobs: ImcSheetJob[], extra: Partial<Parameters<typeof buildMiceEstGrid>[0]> = {}) =>
  buildMiceEstGrid({
    projectName: "한-베 국제 컨퍼런스",
    info,
    sday: "2026-05-14",
    eday: "2026-07-31",
    today: "2026-12-10",
    jobs,
    subs: Object.fromEntries(jobs.map((j) => [j.id, readMiceSubtasks(j.miceSubtasks)])),
    mayEdit: true,
    ...extra,
  });

describe("MICE 시트 머리 정보 기본값", () => {
  it("담당 PM 은 담당PM, 없으면 총괄PM", () => {
    expect(miceManagerText(info)).toBe("김팀장");
    expect(miceManagerText({ ...info, extraNames: ["박담당", "이담당"] })).toBe("박담당, 이담당");
  });
  it("전화번호·기간 모양", () => {
    expect(contactPhoneText(info)).toBe("02-123-4567 / 010-2364-6041");
    expect(dotDate("2026-05-04")).toBe("2026. 5. 4.");
    expect(periodText("2026-05-14", "2026-07-31")).toBe("2026. 5. 14. ~ 2026. 7. 31.");
    expect(periodText(null, null)).toBe("");
  });
});

describe("MICE 산출내역서", () => {
  it("세부작업 줄 · 계산 칸 · 머리 합계", () => {
    const g = est([job("1", [body("행사장", "대관료", "호텔 대관료", "1000000"), body("행사장", "제작물", "현수막", "500000")])]);
    const tops = g.rows.filter((r) => r.kind === "mtop");
    expect(tops.map((r) => r.cells.C.text)).toEqual(["호텔 대관료", "현수막"]);
    expect(tops[0]!.index).toBe(0);
    // 같은 대분류 두 줄 — 이름은 한 번, 안쪽 선은 지운다
    expect(tops.filter((r) => r.cells.A.text === "행사장")).toHaveLength(1);
    expect(tops[0]!.cells.A.joinBottom).toBe(true);
    // ① 1,500,000 · ② 5% 75,000 · ③ 10% 157,500 · 합계 1,732,500 · 부가세 173,250 · 총계 1,905,750
    const calc = g.rows.filter((r) => r.kind === "mcalc").map((r) => r.cells.I.text);
    expect(calc).toEqual(["1,500,000", "75,000", "157,500", "1,732,500", "173,250", "1,905,750", "1,905,750"]);
    expect(g.finalSum).toBe(190575000n);
    const info7 = g.rows.find((r) => r.id === "me:info7")!;
    expect(info7.cells.B.text).toBe("1,905,750");
    const info1 = g.rows.find((r) => r.id === "me:info1")!;
    expect(info1.cells.B.text).toBe("김팀장");
    expect(info1.cells.B.free).toBe(true);
  });
  it("자유 칸 값이 있으면 기본값 대신", () => {
    const g = est([job("1", [])], { freeValues: { "me:info1:B": "정혜민" } });
    expect(g.rows.find((r) => r.id === "me:info1")!.cells.B.text).toBe("정혜민");
  });
  it("매출액이 있으면 맞춤 줄 금액이 자동 · 최종 총계 = 매출액", () => {
    const g = est([job("1", [body("A", "B", "내용", "1000000"), { major: "", minor: "", content: "", kind: "adjust", amountVatIncl: false }], "2200000")]);
    const adj = g.rows.find((r) => r.kind === "mtop" && r.index === 1)!;
    expect(adj.cells.I.editable).toBe(false);
    expect(g.finalSum).toBe(220000000n);
  });
  it("작업이 둘이면 작업 제목 줄과 프로젝트 최종 총계", () => {
    const g = est([job("1", [body("A", "B", "x", "100")]), job("2", [body("A", "B", "y", "200")])]);
    expect(g.rows.filter((r) => r.kind === "job")).toHaveLength(2);
    expect(g.rows.some((r) => r.id === "me:grand")).toBe(true);
  });
  it("계산 설정 줄은 보이지 않는다", () => {
    expect(readMiceSubtasks([{ kind: "calc", mgmtRate: "3" }, body("a", "b", "c", "1")]).map((r) => r.kind ?? "")).toEqual(["calc", ""]);
    const g = est([job("1", [{ kind: "calc", mgmtRate: "3", profitRate: "10", mgmtOn: true, profitOn: true }, body("a", "b", "c", "100")])]);
    expect(g.rows.filter((r) => r.kind === "mtop")).toHaveLength(1);
  });
});

describe("MICE 지출상세내역", () => {
  const po: ImcSheetPo = {
    id: "9",
    poCode: "PO-9",
    jobId: "1",
    subtask: "대관료",
    day: "2026-12-02",
    memo: "호텔 대관",
    amount: "1100000",
    after: "1000000",
    rate: "10",
    approved: false,
    moneyState: null,
    major: "행사장",
    vendor: "신라호텔",
    payMethod: "세금계산서",
    spender: "정혜민",
  } as ImcSheetPo;
  it("PO 줄은 PO 칸에서 대항목·업체명·결제방식·지출자명", () => {
    const r = poRow(po);
    expect(r.ext).toEqual({ major: "행사장", vendor: "신라호텔", pay: "세금계산서", spender: "정혜민", approval: "" });
  });
  it("칸 배치 · 연번 · 합계 · 지출 현황(공급가/부·포)", () => {
    const rows = [poRow(po), spend("new:1", "", { subtask: "", day: "", memo: "" })];
    const g = buildMiceSpendGrid({
      projectName: "행사",
      info,
      sday: null,
      eday: null,
      jobs: [job("1", [])],
      spend: rows,
      budgetIncl: 330000000n,
      viewIncl: false,
      mayEdit: true,
      readAmount: (t) => t.replace(/,/g, ""),
      readDay: () => "2026-12-02",
    });
    const sp = g.filter((r) => r.kind === "spend");
    expect(sp[0]!.cells.A.text).toBe("1");
    expect(sp[0]!.cells.E.text).toBe("신라호텔");
    expect(sp[0]!.cells.I.text).toBe("1,000,000");
    expect(sp[1]!.cells.A.text).toBe("");
    expect(g.find((r) => r.id === "ms:sum")!.cells.G.text).toBe("1,100,000");
    // 공급가 기준: 총 예산 3,000,000 · 사용 1,000,000 · 잔여 2,000,000
    expect(g.find((r) => r.id === "ms:info2")!.cells.I.text).toBe("3,000,000");
    expect(g.find((r) => r.id === "ms:info3")!.cells.I.text).toBe("1,000,000");
    expect(g.find((r) => r.id === "ms:info4")!.cells.I.text).toBe("2,000,000");
    expect(miceSpendSummary(rows, 330000000n, true)).toEqual({ budget: 330000000n, used: 110000000n, left: 220000000n });
  });
  it("덧붙은 칸 — 저장 글 읽기 · 빈 줄 판단", () => {
    expect(readExt('{"major":"A","vendor":"B"}')).toEqual({ major: "A", vendor: "B", pay: "", spender: "", approval: "" });
    expect(readExt("깨진 글")).toEqual({ major: "", vendor: "", pay: "", spender: "", approval: "" });
    expect(isBlankExt(undefined)).toBe(true);
    const blank = spend("new:2", "", { subtask: "", day: "", memo: "" });
    expect(isBlankSpend(blank)).toBe(true);
    expect(isBlankSpend({ ...blank, ext: { major: "", vendor: "업체", pay: "", spender: "", approval: "" } })).toBe(false);
  });
});

describe("MICE 시트 종류·권한", () => {
  const who = (perms: string[]) => ({ attributes: new Set<string>(), roles: new Set<string>(), permissions: new Set(perms) }) as unknown as Parameters<typeof canUseImcSheet>[0];
  const IMC_P = "NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET";
  const MICE_P = "NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET";
  it("?kind= 읽기", () => {
    expect(readSheetKind("mice")).toBe("MICE");
    expect(readSheetKind(undefined)).toBe("IMC");
    expect(readSheetKind("x")).toBe("IMC");
  });
  it("MICE 권한만 MICE 시트, IMC 권한만 IMC 시트 (db/051)", () => {
    expect(canUseMiceSheet(who([MICE_P]))).toBe(true);
    expect(canUseMiceSheet(who([IMC_P]))).toBe(false);
    expect(canUseSheetKind(who([IMC_P]), "MICE")).toBe(false);
    expect(canUseSheetKind(who([IMC_P]), "IMC")).toBe(true);
  });
  it("시트 종류 목록에 MICE 업무 워크시트", () => {
    expect(SHEET_KINDS.find((k) => k.kind === "mice")?.path).toBe("/workspace/mice");
  });
  it("화면 길이 연결 — 라우트·MICE PO 여러 건 수정", () => {
    const root = join(__dirname, "..", "frontend", "src");
    expect(readFileSync(join(root, "routes.tsx"), "utf8")).toContain("path: 'workspace/mice'");
    const detail = readFileSync(join(root, "features", "projects", "ProjectDetailView.tsx"), "utf8");
    expect(detail).toContain("bulkPos={bulkMicePos}");
  });
});
