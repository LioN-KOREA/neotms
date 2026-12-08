// IMC 업무 워크시트 엑셀 모양 (팀장님 2026-12-08) — 칸 배치·자동완성·서식 고치기 나누기.
import * as fs from "fs";
import * as path from "path";
import { buildGrid, fmtKey, formatThousands, spendFmtRow } from "../frontend/src/features/imcsheet/imcGridModel";
import { poLocked } from "../frontend/src/features/imcsheet/imcSheetCalc";
import { imcPoInput } from "../frontend/src/features/imc/imcPoInput";
import { ghostOf } from "../frontend/src/features/pmsheet/sheetFormat";
import type { ImcSheetJob } from "../frontend/src/apis/imcSheet.types";
import type { SpendRow } from "../frontend/src/features/imcsheet/imcSheetCalc";
import { splitPatch } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcSheet";
import { PROJECT_STATES_CLOSED, PROJECT_STATES_KNOWN } from "../lambdas/neotms/nodejs/neotms/NeotmsProjectStates";

const job = (id: string, subs: [string, string, string | null][]): ImcSheetJob => ({
  id,
  jobCode: `J${id}`,
  jobName: `작업${id}`,
  subtasks: subs.map(([major, minor, face]) => ({ major, minor, face, faceVatIncl: false, real: null, realVatIncl: false })),
});
const spend = (key: string, amount: string, extra: Partial<SpendRow> = {}): SpendRow => ({
  key,
  jobId: "1",
  subtask: "케이터링",
  day: "12월 01일",
  iso: "2026-12-01",
  memo: "점심",
  amount,
  kind: "none",
  ...extra,
});
const read = (t: string) => (/^[\d,.]+$/.test(t) ? t.replace(/,/g, "") : null);
const day = (t: string) => (t ? "2026-12-01" : null);

describe("IMC 시트 칸 배치", () => {
  const grid = buildGrid({
    title: "행사",
    jobs: [job("1", [["식음", "케이터링", "1000000"], ["식음", "음료", "200000"]])],
    spend: [spend("line:5", "300000", { lineId: "5" }), spend("new:1", "", { subtask: "", day: "", memo: "" })],
    viewIncl: false,
    mayEdit: true,
    readAmount: read,
    readDay: day,
  });
  test("엑셀과 같은 줄 순서", () => {
    expect(grid.map((r) => r.kind)).toEqual(["title", "band1", "head1", "top", "top", "topNew", "tsum", "gap", "band2", "head2", "spend", "spend", "ssum"]);
  });
  test("요약 — 총 예산·누적 사용·잔여 (늘 부·포)", () => {
    expect(grid[1]!.cells.G.text).toBe("1,320,000");
    expect(grid[2]!.cells.G.text).toBe("300,000");
    expect(grid[3]!.cells.F.text).toBe("잔여 금액");
    expect(grid[3]!.cells.G.text).toBe("1,020,000");
  });
  test("같은 대분류는 가운데 줄에만 이름, 묶음 처음·끝 표시", () => {
    expect([grid[3]!.cells.A.text, grid[4]!.cells.A.text]).toEqual(["식음", ""]);
    expect([grid[3]!.groupFirst, grid[3]!.groupLast, grid[4]!.groupLast]).toEqual([true, false, true]);
    expect(grid[4]!.cells.A.raw).toBe("식음");
  });
  test("빈 사용내역 줄은 순번·공제 분류·등록 단추 없음, 지출일자는 가운데", () => {
    const blank = grid[11]!;
    expect(blank.cells.A.text).toBe("");
    expect(blank.cells.F.text).toBe("");
    expect(grid[10]!.cells.A.text).toBe("1");
    expect(grid[10]!.cells.C.base.align).toBe("center");
  });
  test("서식 열쇠 — 저장된 줄은 줄 id, PO 는 PO id", () => {
    expect(fmtKey(grid[10]!, "B")).toBe("line:5:B");
    expect(spendFmtRow(spend("po:9", "1", { po: { id: "9" } as SpendRow["po"] }))).toBe("po:9");
  });
  test("보기 전용이면 빈 세부작업 줄이 없다", () => {
    const ro = buildGrid({ title: "", jobs: [job("1", [])], spend: [], viewIncl: true, mayEdit: false, readAmount: read, readDay: day });
    expect(ro.some((r) => r.kind === "topNew")).toBe(false);
  });
  test("세 자리 쉼표, 소수는 0 이 아닐 때만", () => {
    expect(formatThousands("1234567.50")).toBe("1,234,567.5");
    expect(formatThousands("1500.00")).toBe("1,500");
  });
});

describe("IMC 시트 1·2행 (2026-12-08)", () => {
  test("1행 오른쪽 매출액 합계, 2행 회색 코드·기간·총괄PM + 오른쪽 진행 상태", () => {
    const g = buildGrid({
      title: "행사",
      meta: { code: "WPJ_000001", rest: "2026-12-08 ~ 2026-12-29    총괄PM 김재윤", state: "진행" },
      salesText: "1,100,000",
      jobs: [],
      spend: [],
      viewIncl: true,
      mayEdit: false,
      readAmount: read,
      readDay: day,
    });
    expect(g.slice(0, 3).map((r) => r.kind)).toEqual(["title", "meta", "band1"]);
    expect(g[0]!.cells.A.colspan).toBe(6);
    expect(g[0]!.cells.G.text).toContain("1,100,000");
    expect(g[0]!.cells.G.base.align).toBe("right");
    expect(g[1]!.cells.A).toMatchObject({ text: "WPJ_000001", role: "code" });
    expect(g[1]!.cells.A.base.fg).toBe("#7F7F7F");
    expect(g[1]!.cells.H.text).toBe("진행 상태");
    expect(g[1]!.cells.I).toMatchObject({ role: "state", text: "진행" });
    expect(g[2]!.cells.I.role).toBe("archive");
  });
});

describe("소분류 회색 자동완성", () => {
  test("친 글로 시작하는 첫 항목 (대소문자 무시), 같은 글이면 없음", () => {
    expect(ghostOf("케", ["케이터링", "음료"])).toBe("케이터링");
    expect(ghostOf("ab", ["ABC"])).toBe("ABC");
    expect(ghostOf("음료", ["음료"])).toBeNull();
    expect(ghostOf("", ["음료"])).toBeNull();
  });
});

describe("서식 고치기 (db/034)", () => {
  test("null 은 지우기, 나머지는 덮어쓰기", () => {
    expect(splitPatch({ "a:B": { s: { bold: true } }, "b:C": null })).toEqual({ set: { "a:B": { s: { bold: true } } }, del: ["b:C"] });
    expect(splitPatch(undefined)).toEqual({ set: {}, del: [] });
  });
  test("PATCH 경로가 등록되어 있다", () => {
    const handler = fs.readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/neotms.handler.ts"), "utf8");
    expect(handler).toMatch(/projects\/:id\/format/);
  });
});

describe("IMC 진행 상태", () => {
  test("완료·종료는 닫힌 상태이고 대시보드가 안다", () => {
    expect(PROJECT_STATES_CLOSED).toEqual(expect.arrayContaining(["완료", "종료"]));
    expect(PROJECT_STATES_KNOWN).toEqual(expect.arrayContaining(["완료", "종료", "납품"]));
  });
});

describe("PO 줄 바로 고치기 (2026-12-08)", () => {
  const po = (approved: boolean, moneyState: string | null) =>
    ({ id: "9", poCode: "LPO_9", jobId: "1", subtask: "케이터링", day: "2026-12-01", memo: "", amount: "1000", after: "1000", rate: "0", approved, moneyState }) as NonNullable<SpendRow["po"]>;
  test("미승인·미정산만 고칠 수 있다", () => {
    expect(poLocked(po(false, null))).toBe(false);
    expect(poLocked(po(false, "미정산"))).toBe(false);
    expect(poLocked(po(true, null))).toBe(true);
    expect(poLocked(po(false, "정산완료"))).toBe(true);
  });
  test("미승인 PO 줄 칸은 고칠 수 있고, 승인된 것은 잠김", () => {
    const g = (p: NonNullable<SpendRow["po"]>) =>
      buildGrid({ title: "", jobs: [], spend: [spend("po:9", "1000", { po: p })], viewIncl: true, mayEdit: true, readAmount: read, readDay: day }).find((r) => r.kind === "spend")!;
    expect(["B", "C", "D", "E", "F"].map((c) => g(po(false, null)).cells[c as "B"].editable)).toEqual([true, true, true, true, true]);
    expect(g(po(true, null)).cells.E.editable).toBe(false);
  });
  test("PO 저장 내용 — 부가세 공제 11,000원", () => {
    const i = imcPoInput({ memo: " 점심 ", subtask: "케이터링", kind: "vat", day: "2025-12-08", amount: 1100000n }, { moneyState: null, content: null });
    expect(i).toMatchObject({ poName: "점심", poSubtask: "케이터링", poSday: "2025-12-08", poTax: "10", poTaxSum: "11000", poPriceSum: "10000" });
  });
});
