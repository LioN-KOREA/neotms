// IMC 업무 워크시트 엑셀 모양 (팀장님 2026-12-08) — 칸 배치·자동완성·서식 고치기 나누기.
import * as fs from "fs";
import * as path from "path";
import { buildGrid, fmtKey, formatThousands, normalizeColOrder, spendFmtRow } from "../frontend/src/features/imcsheet/imcGridModel";
import { colIndexToLetter, evaluateImcFormula, letterToColIndex, remapFormulaColumns } from "../frontend/src/features/imcsheet/imcFormula";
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
  test("엑셀과 같은 줄 순서 (세부작업 자동 빈 줄 없음 — 팀장님 가)", () => {
    expect(grid.map((r) => r.kind)).toEqual(["title", "band1", "head1", "top", "top", "tsum", "gap", "band2", "head2", "spend", "spend", "ssum"]);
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
    const blank = grid[10]!;
    expect(blank.cells.A.text).toBe("");
    expect(blank.cells.F.text).toBe("");
    expect(grid[9]!.cells.A.text).toBe("1");
    expect(grid[9]!.cells.C.base.align).toBe("center");
  });
  test("서식 열쇠 — 저장된 줄은 줄 id, PO 는 PO id", () => {
    expect(fmtKey(grid[9]!, "B")).toBe("line:5:B");
    expect(spendFmtRow(spend("po:9", "1", { po: { id: "9" } as SpendRow["po"] }))).toBe("po:9");
  });
  test("보기 전용이면 빈 셀도 편집 불가", () => {
    const ro = buildGrid({ title: "", jobs: [job("1", [])], spend: [], viewIncl: true, mayEdit: false, readAmount: read, readDay: day });
    expect(ro.every((r) => Object.values(r.cells).every((c) => !c.editable))).toBe(true);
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
    expect(g[0]!.cells.A.colspan).toBe(5);
    expect(g[0]!.cells.F.role).toBe("estimate");
    expect(g[0]!.cells.G).toMatchObject({ text: "매출액 합계 (부가세 포함)", colspan: 2 });
    expect(g[0]!.cells.G.base.align).toBe("right");
    expect(g[0]!.cells.I.text).toBe("1,100,000");
    expect(g[0]!.cells.I.base.align).toBe("right");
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
  test("I열 품의 (팀장님 2026-12-14) — PO 줄은 품의 단추 칸, 완료면 '완료', 시트 줄은 빈칸", () => {
    const build = (spendRows: SpendRow[]) =>
      buildGrid({ title: "", jobs: [], spend: spendRows, viewIncl: true, mayEdit: true, readAmount: read, readDay: day }).filter((r) => r.kind === "spend");
    const head = buildGrid({ title: "", jobs: [], spend: [], viewIncl: true, mayEdit: true, readAmount: read, readDay: day }).find((r) => r.cells.H?.text === "TMS 등록")!;
    expect(head.cells.I.text).toBe("품의");
    const [open, done] = build([
      spend("po:9", "1000", { po: po(true, null) }),
      spend("po:10", "1000", { po: { ...po(true, null), id: "10" }, ext: { major: "", vendor: "", pay: "", spender: "", approval: "완료" } }),
    ]);
    expect(open!.cells.I).toMatchObject({ text: "", role: "approval", editable: false });
    expect(done!.cells.I).toMatchObject({ text: "완료", role: "approval" });
    const [plain] = build([spend("k1", "1000")]);
    expect(plain!.cells.I.role).toBeUndefined();
  });
  test("PO 저장 내용 — 부가세 공제 11,000원", () => {
    const i = imcPoInput({ memo: " 점심 ", subtask: "케이터링", kind: "vat", day: "2025-12-08", amount: 1100000n }, { moneyState: null, content: null });
    expect(i).toMatchObject({ poName: "점심", poSubtask: "케이터링", poSday: "2025-12-08", poTax: "10", poTaxSum: "11000", poPriceSum: "10000" });
  });
});

describe("IMC 시트 — 중간 열 추가·자유 행·빈 셀 입력·수식 (2026-12-08)", () => {
  test("열 문자 변환 (A~Z, AA)", () => {
    expect(colIndexToLetter(0)).toBe("A");
    expect(colIndexToLetter(8)).toBe("I");
    expect(colIndexToLetter(25)).toBe("Z");
    expect(colIndexToLetter(26)).toBe("AA");
    expect(letterToColIndex("AA")).toBe(26);
  });
  test("중간 열 추가 시 병합 칸이 자연스럽게 늘어나고 추가 열은 미연동 자유 셀", () => {
    const colOrder = normalizeColOrder(["A", "B", "x1", "C", "D", "E", "F", "G", "H", "I"]);
    const g = buildGrid({
      title: "행사",
      jobs: [job("1", [["식음", "케이터링", "1000000"]])],
      spend: [spend("line:5", "300000", { lineId: "5" })],
      viewIncl: false,
      mayEdit: true,
      readAmount: read,
      readDay: day,
      colOrder,
      freeValues: {
        "head2:x1": "담당자",
        "line:5:x1": "김재윤",
        "t:1:0:H": "메모값",
        "gap:B": "빈 줄 입력",
      },
    });
    expect(g[1]!.cells.A.colspan).toBe(6); // A~E 사이에 x1 이 끼어들어 5 → 6
    expect(g[7]!.cells.x1).toMatchObject({ text: "담당자", editable: true, free: true });
    expect(g[8]!.cells.x1).toMatchObject({ text: "김재윤", editable: true, free: true });
    // 3~13행 빈 셀(H열·gap 행)도 편집·표시 가능
    expect(g[3]!.cells.H).toMatchObject({ text: "메모값", editable: true, free: true });
    expect(g[5]!.cells.B).toMatchObject({ text: "빈 줄 입력", editable: true, free: true });
  });
  test("자유 행 끼워 넣기 및 수식 계산 (셀 주소·범위·[열 이름]·순환 참조 오류)", () => {
    const g = buildGrid({
      title: "행사",
      jobs: [job("1", [["식음", "케이터링", "1000000"], ["식음", "음료", "200000"]])],
      spend: [spend("line:5", "300000", { lineId: "5" })],
      viewIncl: false,
      mayEdit: true,
      readAmount: read,
      readDay: day,
      extraRows: [{ id: "ex:1", after: "gap" }],
      freeValues: {
        "t:1:0:H": "=C4+C5",
        "t:1:1:H": "=SUM(C4:C5)",
        "t:1:1:I": "=[액면 예산]*0.1",
        "ex:1:A": "=IF(H4>1000000,\"초과\",\"정상\")",
        "ex:1:B": "=B7", // 자기 자신 순환 참조 (ex:1 은 7번째 행)
      },
    });
    // 0:title(1행), 1:band1(2행), 2:head1(3행), 3:top0(4행), 4:top1(5행), 5:tsum(6행), 6:gap(7행), 7:ex:1(8행)
    expect(g[3]!.cells.H.text).toBe("1,200,000");
    expect(g[3]!.cells.H.raw).toBe("=C4+C5");
    expect(g[4]!.cells.H.text).toBe("1,200,000");
    expect(g[4]!.cells.I.text).toBe("20,000");
    expect(g[7]!.kind).toBe("extra");
    expect(g[7]!.cells.A.text).toBe("초과");
  });
  test("수식 엔진 — 범위 안 빈 칸 무시, IFERROR·COUNT·ROUND", () => {
    const grid = [
      [100, "", "글자"],
      [200, 300, 0],
    ];
    const r = { cell: (c: number, row: number) => grid[row]?.[c] ?? "" };
    expect(evaluateImcFormula("=SUM(A1:C2)", r)).toEqual({ ok: true, value: 600 });
    expect(evaluateImcFormula("=AVERAGE(A1:B2)", r)).toEqual({ ok: true, value: 200 });
    expect(evaluateImcFormula("=COUNT(A1:C2)", r)).toEqual({ ok: true, value: 4 });
    expect(evaluateImcFormula("=IFERROR(1/0, \"대체\")", r)).toEqual({ ok: true, value: "대체" });
    expect(evaluateImcFormula("=ROUND(10/3, 2)", r)).toEqual({ ok: true, value: 3.33 });
  });
});

describe("작업별 라벨링 (2026-12-09)", () => {
  const base = {
    title: "행사",
    jobs: [job("1", [["식음", "케이터링", "1000"]]), job("2", [["홍보", "SNS", "500"]])],
    spend: [spend("a", "100", { jobId: "2" }), spend("b", "200", { jobId: "1" }), spend("c", "300", { jobId: "9" })],
    viewIncl: false,
    mayEdit: true,
    readAmount: read,
    readDay: day,
  };
  test("켜면 위·아래 모두 작업 제목 줄 아래로 묶고, 없는 작업 줄은 '작업 미지정'", () => {
    const g = buildGrid({ ...base, jobLabels: true });
    const tail = g.slice(g.findIndex((r) => r.kind === "head2") + 1).filter((r) => r.kind === "spendJob" || r.kind === "spend");
    expect(tail.map((r) => (r.kind === "spendJob" ? r.cells.A.text : r.spend!.key))).toEqual(["작업1", "b", "작업2", "a", "작업 미지정", "c"]);
    expect(tail.filter((r) => r.kind === "spend").map((r) => r.cells.A.text)).toEqual(["1", "2", "3"]);
    expect(g.filter((r) => r.kind === "job")).toHaveLength(2);
  });
  test("끄면 제목 줄 없이 섞어서", () => {
    const g = buildGrid({ ...base, jobLabels: false });
    expect(g.some((r) => r.kind === "job" || r.kind === "spendJob")).toBe(false);
    expect(g.filter((r) => r.kind === "spend").map((r) => r.spend!.key)).toEqual(["a", "b", "c"]);
  });
  test("주지 않으면 작업이 둘 이상일 때만 켬", () => {
    expect(buildGrid(base).some((r) => r.kind === "spendJob")).toBe(true);
    expect(buildGrid({ ...base, jobs: [base.jobs[0]!] }).some((r) => r.kind === "spendJob" || r.kind === "job")).toBe(false);
  });
});

describe("빈 줄 지우기 (팀장님 2026-12-09)", () => {
  const base = { title: "행사", jobs: [job("1", [["식음", "케이터링", "1000000"]])], spend: [], viewIncl: false, mayEdit: true, readAmount: read, readDay: day };
  test("지운 빈 줄(표 사이 'gap')은 그리지 않고, 그 아래 자유 행은 그대로", () => {
    const g = buildGrid({ ...base, hiddenRows: ["gap"], extraRows: [{ id: "ex:1", after: "gap" }] });
    expect(g.map((r) => r.id)).not.toContain("gap");
    expect(g.map((r) => r.kind)).toContain("extra");
  });
});

describe("열 옮기기 — 수식 주소 따라가기 (2026-12-09)", () => {
  test("옮긴 열 글자만 바꾸고 함수 이름·따옴표는 그대로", () => {
    const map = { C: "D", D: "C" };
    expect(remapFormulaColumns("=SUM(C5:C10)+D2", map)).toBe("=SUM(D5:D10)+C2");
    expect(remapFormulaColumns("=$C$5*2", map)).toBe("=$D$5*2");
    expect(remapFormulaColumns('=IF(A1="C5", C5, 0)', map)).toBe('=IF(A1="C5", D5, 0)');
    expect(remapFormulaColumns("C5", map)).toBe("C5");
  });
});

describe("3.3% 소액부징수 표시 (팀장님 2026-12-09)", () => {
  const rows = buildGrid({
    title: "행사",
    jobs: [job("1", [["식음", "케이터링", "1000000"]])],
    spend: [spend("line:1", "30000", { lineId: "1", kind: "wht" }), spend("line:2", "40000", { lineId: "2", kind: "wht" })],
    viewIncl: false,
    mayEdit: true,
    readAmount: read,
    readDay: day,
  }).filter((r) => r.kind === "spend");
  test("소득세 1,000원 미만이면 '3.3%' 뒤에 '소액부징수' 꼬리표 + 설명, 고칠 때는 '3.3% 공제'", () => {
    expect(rows[0]!.cells.F.text).toBe("3.3%");
    expect(rows[0]!.cells.F.raw).toBe("3.3% 공제");
    expect(rows[0]!.cells.F.tag?.text).toBe("소액부징수");
    expect(rows[0]!.cells.F.tag?.title).toContain("1,000원 미만");
    expect(rows[0]!.cells.G.text).toBe("30,000");
  });
  test("떼는 줄은 그대로 '3.3% 공제'", () => {
    expect(rows[1]!.cells.F.text).toBe("3.3% 공제");
    expect(rows[1]!.cells.F.tag).toBeUndefined();
  });
});
