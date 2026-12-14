// MICE 원가보고서 (팀장님 2026-12-14) — 줄 순서·임시 내용·합치기·풀기·합계·결재란, 고른 칸 정보, 산출내역서 수식·라벨.
import {
  buildMiceCostGrid,
  contentOptions,
  costContents,
  costGroupCell,
  dropCostContent,
  mergeCost,
  readCostGroups,
  TEMP_BG,
  unmergeCost,
  type CostGroup,
} from "../frontend/src/features/imcsheet/costGridModel";
import { buildMiceEstGrid, readMiceSubtasks } from "../frontend/src/features/imcsheet/miceGridModel";
import { fmtKey } from "../frontend/src/features/imcsheet/imcGridModel";
import { selectedTexts, selectionStatText } from "../frontend/src/shared/selectionStat";
import { evalArithmetic, wantsOperand } from "../frontend/src/shared/sheetArithmetic";
import type { ImcSheetJob } from "../frontend/src/apis/imcSheet.types";
import type { SpendRow } from "../frontend/src/features/imcsheet/imcSheetCalc";

const body = (major: string, minor: string, content: string, amount: string) => ({ major, minor, content, amount, amountVatIncl: false });
const job = (id: string, rows: unknown[]): ImcSheetJob => ({ id, jobCode: `J${id}`, jobName: `작업${id}`, subtasks: [], miceSubtasks: rows, salesIncl: null });
const spend = (id: string, minor: string, amount: string, extra: Partial<SpendRow> = {}): SpendRow => ({
  key: `line:${id}`,
  lineId: id,
  jobId: "1",
  subtask: minor,
  day: "12월 01일",
  iso: "2026-12-01",
  memo: `지출${id}`,
  amount,
  kind: "none",
  ext: { major: "행사장", vendor: `업체${id}`, pay: "카드", spender: "", approval: "" },
  ...extra,
});
const J1 = job("1", [
  body("행사장", "대관료", "호텔 대관료", "1000000"),
  body("행사장", "장비", "음향", "300000"),
  body("행사장", "장비", "조명", "200000"),
  body("인건비", "통역", "동시통역", "400000"),
]);
const subs = { "1": readMiceSubtasks(J1.miceSubtasks) };
const signers = { staff: "-", lead: "김팀장", director: "김준희", ceo: "이경민" };
const cost = (spends: SpendRow[], groups: CostGroup[] = []) =>
  buildMiceCostGrid({ projectName: "컨퍼런스", sday: null, eday: null, today: "2026-12-14", jobs: [J1], subs, spend: spends, groups, signers, mayEdit: true });

describe("MICE 원가보고서 — 처음 모양", () => {
  const spends = [spend("2", "장비", "150000", { iso: "2026-12-03" }), spend("1", "장비", "100000", { iso: "2026-12-02" }), spend("3", "대관료", "900000")];
  const g = cost(spends);
  const body = g.rows.filter((r) => r.kind === "cost");
  it("산출내역서 대항목·소항목 순서, 같은 소항목 안은 내용 줄 다음 지출일자 순", () => {
    expect(body.map((r) => r.cells.C.text)).toEqual(["호텔 대관료", "지출3", "음향", "조명", "지출1", "지출2", "동시통역"]);
  });
  it("지출 줄은 임시 내용(지출내역) 주황, 실행가 = 원가, 견적 비고 이익 = −실행가", () => {
    const s1 = body.find((r) => r.cells.C.text === "지출1")!;
    expect(s1.cells.C.base.bg).toBe(TEMP_BG);
    expect(s1.cells.E.text).toBe("");
    expect(s1.cells.F.text).toBe("100,000");
    expect(s1.cells.G.text).toBe("-100,000");
    expect(s1.costInfo).toMatchObject({ kind: "spend", spendKey: "line:1" });
  });
  it("지출 없는 산출내역서 내용은 실행가 0 줄", () => {
    const c = body.find((r) => r.cells.C.text === "동시통역")!;
    expect([c.cells.E.text, c.cells.F.text, c.cells.G.text]).toEqual(["400,000", "0", "400,000"]);
    expect(c.cells.C.base.bg).toBeUndefined();
  });
  it("머리·합계·결재란", () => {
    expect(g.rows[0]!.cells.A.text).toBe("[완료보고서] 컨퍼런스");
    const head = g.rows.find((r) => r.id === "mr:head")!;
    expect(["A", "B", "C", "D", "E", "F", "G", "H", "I"].map((c) => head.cells[c]!.text)).toEqual(["대항목", "소항목", "내용", "협력업체", "최종 견적 금액", "실행가", "이익(손실)", "결제방식", "비고"]);
    const sub = g.rows.find((r) => r.id === "mr:sum:sub")!;
    // 견적 1,900,000 + 관리비 5% 95,000 + 이윤 10% 199,500 = 2,194,500 · 실행가 1,150,000
    expect([sub.cells.E.text, sub.cells.F.text, sub.cells.G.text]).toEqual(["2,194,500", "1,150,000", "1,044,500"]);
    const sign = g.rows.find((r) => r.id === "mr:sign2")!;
    expect(["E", "F", "G", "H"].map((c) => sign.cells[c]!.text)).toEqual(["-", "김팀장", "김준희", "이경민"]);
    expect(sign.cells.E.free).toBe(true);
    // 결재 칸 D 두 줄 합친 모양·가운데, 이름 줄은 3배 높이 (팀장님 2026-12-14)
    const sign1 = g.rows.find((r) => r.id === "mr:sign1")!;
    expect(sign1.cells.D).toMatchObject({ text: "결재", down: 2, joinBottom: true });
    expect(sign1.cells.D.base.align).toBe("center");
    expect(sign.cells.D).toMatchObject({ text: "", joinTop: true });
    expect(sign.lines).toBe(3);
  });
  it("대항목·소항목 띄어쓰기가 달라도 같은 자리 ('행사장조성' = '행사장 조성')", () => {
    const g2 = cost([spend("9", "장 비", "1000", { ext: { major: "행사장", vendor: "", pay: "", spender: "", approval: "" } })]);
    const names = g2.rows.filter((r) => r.kind === "cost").map((r) => r.cells.C.text);
    expect(names.indexOf("지출9")).toBe(names.indexOf("조명") + 1);
    expect(contentOptions(costContents([J1], subs), [{ jobId: "1", major: "행 사장", minor: "장비" }]).map((c) => c.content)).toEqual(["음향", "조명"]);
  });
  it("작업이 하나면 작업 라벨 줄 없음", () => {
    expect(g.rows.some((r) => r.kind === "job")).toBe(false);
  });
});

describe("MICE 원가보고서 — 합치기", () => {
  const contents = costContents([J1], subs);
  const key = (content: string) => contents.find((c) => c.content === content)!.key;
  const spends = [spend("1", "장비", "100000"), spend("2", "장비", "150000", { ext: { major: "행사장", vendor: "업체1", pay: "계좌", spender: "", approval: "" } })];

  it("고른 지출 줄 + 내용 여러 개 → 내용마다 한 줄, 실행가·협력업체는 묶음 하나", () => {
    const groups = mergeCost([], { spends: ["line:1", "line:2"], contents: [], groups: [] }, [key("음향"), key("조명")], "g1")!;
    expect(groups).toEqual([{ id: "g1", members: ["line:1", "line:2"], contents: [key("음향"), key("조명")] }]);
    const g = cost(spends, groups);
    const rows = g.rows.filter((r) => r.costInfo?.groupId === "g1");
    expect(rows.map((r) => [r.cells.C.text, r.cells.E.text])).toEqual([
      ["음향", "300,000"],
      ["조명", "200,000"],
    ]);
    // 두 줄 묶음 — 가운데(첫 줄)에 실행가 250,000 · 이익 250,000, 같은 업체는 한 번
    expect(rows[0]!.cells.F.text).toBe("250,000");
    expect(rows[0]!.cells.G.text).toBe("250,000");
    expect(rows[0]!.cells.D.text).toBe("업체1");
    expect(rows[0]!.cells.F.joinBottom).toBe(true);
    expect(rows[1]!.cells.F.joinTop).toBe(true);
    expect(rows[0]!.cells.H.text).toBe("카드 / 계좌");
    // 임시 줄은 사라지고 그 내용 줄도 다시 나오지 않는다
    expect(g.rows.some((r) => r.costInfo?.kind === "spend")).toBe(false);
    expect(g.rows.filter((r) => r.cells.C.text === "음향")).toHaveLength(1);
  });
  it("다른 업체는 줄마다 하나씩", () => {
    const groups = mergeCost([], { spends: ["line:1", "line:3"], contents: [], groups: [] }, [key("음향"), key("조명")], "g1")!;
    const g = cost([...spends, spend("3", "장비", "1000")], groups);
    const rows = g.rows.filter((r) => r.costInfo?.groupId === "g1");
    expect(rows.map((r) => r.cells.D.text)).toEqual(["업체1", "업체3"]);
  });
  it("이미 쓴 내용은 이쪽으로 옮기고, 내용이 다 빠진 묶음은 풀린다", () => {
    const a = mergeCost([], { spends: ["line:1"], contents: [], groups: [] }, [key("음향")], "a")!;
    const b = mergeCost(a, { spends: ["line:2"], contents: [], groups: [] }, [key("음향")], "b")!;
    expect(b).toEqual([{ id: "b", members: ["line:2"], contents: [key("음향")] }]);
  });
  it("묶음에 내용 더하기·빼기·풀기, 내용 없이는 합치지 않음", () => {
    const a = mergeCost([], { spends: ["line:1"], contents: [], groups: [] }, [key("음향")], "a")!;
    const more = mergeCost(a, { spends: [], contents: [], groups: ["a"] }, [key("조명")], "x")!;
    expect(more[0]!.contents).toEqual([key("음향"), key("조명")]);
    expect(dropCostContent(more, "a", key("조명"))[0]!.contents).toEqual([key("음향")]);
    expect(dropCostContent(a, "a", key("음향"))).toEqual([]);
    expect(unmergeCost(more, ["a"])).toEqual([]);
    expect(mergeCost([], { spends: ["line:1"], contents: [], groups: [] }, [], "z")).toBeNull();
    // 지출 없는 내용 줄을 함께 골라 합치기
    expect(mergeCost([], { spends: ["line:1"], contents: [key("동시통역")], groups: [] }, [], "z")).toEqual([{ id: "z", members: ["line:1"], contents: [key("동시통역")] }]);
  });
  it("서식 칸 저장 모양 → 다시 읽기, 없어진 지출·내용은 뺀다", () => {
    const g: CostGroup = { id: "a", members: ["line:1", "line:9"], contents: [key("음향"), "없는 내용"] };
    const cells = { "mrg:a": { v: costGroupCell(g) }, "mrg:bad": { v: "{" }, "other:A": { v: "x" } };
    expect(readCostGroups(cells)).toEqual([g]);
    const built = cost(spends, readCostGroups(cells));
    expect(built.groups).toEqual([{ id: "a", members: ["line:1"], contents: [key("음향")] }]);
  });
  it("내용 단추 목록 — 같은 소항목, 없으면 같은 대항목", () => {
    expect(contentOptions(contents, [{ jobId: "1", major: "행사장", minor: "장비" }]).map((c) => c.content)).toEqual(["음향", "조명"]);
    expect(contentOptions(contents, [{ jobId: "1", major: "행사장", minor: "없음" }]).map((c) => c.content)).toEqual(["호텔 대관료", "음향", "조명"]);
    expect(contentOptions(contents, [{ jobId: "1", major: "", minor: "" }])).toHaveLength(4);
  });
});

describe("고른 칸 정보 (팀장님 2026-12-14)", () => {
  it("숫자가 있으면 합계, 없으면 값 있는 칸 개수, 한 칸이면 없음", () => {
    expect(selectionStatText(["1,000", "2,500", "메모"])).toBe("합계: 3,500");
    expect(selectionStatText(["가", "나", "", "다", "라"])).toBe("개수: 4");
    expect(selectionStatText(["1.25", "1.25"])).toBe("합계: 2.5");
    expect(selectionStatText(["5"])).toBeNull();
    expect(selectionStatText(["", ""])).toBeNull();
  });
  it("ReactGrid 범위에서 머리 칸·겹친 범위는 빼고 읽는다", () => {
    const rows = [
      { rowId: "h", cells: [{ type: "sheetHeader", text: "A" }, { type: "sheetHeader", text: "B" }] },
      { rowId: "r1", cells: [{ type: "sheet", text: "10" }, { type: "sheet", text: "20" }] },
    ];
    const ranges = [
      { rows: [{ rowId: "h" }, { rowId: "r1" }], columns: [{ columnId: "A" }, { columnId: "B" }] },
      { rows: [{ rowId: "r1" }], columns: [{ columnId: "A" }] },
    ];
    expect(selectedTexts(rows, ["A", "B"], ranges)).toEqual(["10", "20"]);
  });
});

describe("MICE 산출내역서 — 수식 칸·라벨 줄 (팀장님 2026-12-14)", () => {
  const J = job("1", [{ ...body("초청", "수당", "발표 수당", "2150000"), qty1: "5", unit1: "명", qty2: "1", unit2: "일" }]);
  const input = { projectName: "P", sday: null, eday: null, today: "2026-12-14", jobs: [J], subs: { "1": readMiceSubtasks(J.miceSubtasks) }, mayEdit: true };
  it("세부작업 칸에 둔 '=' 수식은 계산해서 보인다 (=I/E → 단가)", () => {
    const plain = buildMiceEstGrid(input);
    const top = plain.rows.find((r) => r.kind === "mtop")!;
    const rowNo = plain.rows.indexOf(top) + 1;
    const g = buildMiceEstGrid({ ...input, freeValues: { [fmtKey(top, "D")]: `=I${rowNo}/E${rowNo}` } });
    const cell = g.rows.find((r) => r.kind === "mtop")!.cells.D;
    expect(cell.fx).toBe(true);
    expect(cell.raw).toBe(`=I${rowNo}/E${rowNo}`);
    expect(cell.text).toBe("430,000");
  });
  it("A6:A7·B6:B7 (행사명) 세로로 합친 모양", () => {
    const g = buildMiceEstGrid(input);
    const r6 = g.rows.find((r) => r.id === "me:info3")!;
    const r7 = g.rows.find((r) => r.id === "me:info4")!;
    expect(r6.cells.A.text).toBe("행사명");
    expect([r6.cells.A.down, r6.cells.B.down, r6.cells.A.joinBottom]).toEqual([2, 2, true]);
    expect([r7.cells.A.joinTop, r7.cells.B.joinTop, r7.cells.A.text]).toEqual([true, true, ""]);
  });
  it("작업이 하나면 라벨 줄 없음, 둘이면 '작업' 글자 없이 칸을 합치지 않고 가운데", () => {
    expect(buildMiceEstGrid({ ...input, jobLabels: true }).rows.some((r) => r.kind === "job")).toBe(false);
    const J2 = job("2", [body("a", "b", "c", "1")]);
    const two = buildMiceEstGrid({ ...input, jobs: [J, J2], subs: { ...input.subs, "2": readMiceSubtasks(J2.miceSubtasks) } });
    const label = two.rows.find((r) => r.kind === "job")!;
    expect(label.cells.A.text).toBe("작업1");
    expect(label.cells.A.colspan).toBeUndefined();
    expect(label.cells.A.across).toBe(10);
    expect(label.cells.A.base.bg).toBe("#A6C9EB");
    expect(label.cells.B.editable).toBe(false);
  });
});

describe("등록창 시트 산술 수식 (팀장님 2026-12-14)", () => {
  it("사칙연산·괄호·함수, 쉼표 없는 숫자로", () => {
    expect(evalArithmetic("=1500*3")).toEqual({ ok: true, value: "4500" });
    expect(evalArithmetic("=(120000+30000)/2")).toEqual({ ok: true, value: "75000" });
    expect(evalArithmetic("=100/3")).toEqual({ ok: true, value: "33.33" });
    expect(evalArithmetic("=ROUND(100/3, 0)")).toEqual({ ok: true, value: "33" });
    expect(evalArithmetic("=SUM(1,2,3)")).toEqual({ ok: true, value: "6" });
    expect(evalArithmetic("=-5+2")).toEqual({ ok: true, value: "-3" });
  });
  it("'=' 아니면 null, 칸 주소·잘못된 식은 이유", () => {
    expect(evalArithmetic("1500")).toBeNull();
    expect(evalArithmetic("=A1*2")).toMatchObject({ ok: false });
    expect(evalArithmetic("=A1*2", null)).toMatchObject({ ok: false });
    expect(evalArithmetic("=1+")).toMatchObject({ ok: false });
    expect(evalArithmetic('="가"')).toMatchObject({ ok: false });
  });
});

describe("등록창 시트 칸 주소 (팀장님 2026-12-14 '가' — 값만)", () => {
  // E1 = 1,000 · E2 = 2,500 · E3 = 빈칸 · C1 = 글자
  const cells: Record<string, string> = { "4:0": "1,000", "4:1": "2,500", "4:2": "", "2:0": "호텔" };
  const read = (col: number, row: number) => cells[`${String(col)}:${String(row)}`] ?? "";
  it("칸 값(쉼표 숫자)·범위·빈칸", () => {
    expect(evalArithmetic("=E1*3", read)).toEqual({ ok: true, value: "3000" });
    expect(evalArithmetic("=SUM(E1:E3)", read)).toEqual({ ok: true, value: "3500" });
    expect(evalArithmetic("=E2/E1", read)).toEqual({ ok: true, value: "2.5" });
    expect(evalArithmetic("=E1+E3", read)).toEqual({ ok: true, value: "1000" });
    expect(evalArithmetic("=C1", read)).toMatchObject({ ok: false });
  });
  it("누른 칸 주소는 연산자·괄호·쉼표 뒤에서만 넣는다", () => {
    expect(wantsOperand("=", 1)).toBe(true);
    expect(wantsOperand("=E1*", 4)).toBe(true);
    expect(wantsOperand("=SUM(", 5)).toBe(true);
    expect(wantsOperand("=SUM(E1, ", 9)).toBe(true);
    expect(wantsOperand("=E1", 3)).toBe(false);
    expect(wantsOperand("=10", 3)).toBe(false);
  });
});
