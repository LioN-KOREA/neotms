// MICE 작업 창 — 과업 일자·세부작업 시트·입력 시트 실행취소 (팀장님 2026-12-10).
import { readFileSync } from "node:fs";
import path from "node:path";
import { periodSpan, periodsFromJob, periodsToSave } from "../frontend/src/features/mice/jobPeriods";
import {
  autoFillBlanks,
  blankMiceRow,
  cleanMiceRows,
  computeMiceAmount,
  miceKeys,
  pasteMice,
  setMiceCell,
  toggleQty2,
} from "../frontend/src/features/mice/miceSubtasks";

const row = (p: Record<string, unknown>) => ({ ...blankMiceRow(), ...p });
const src = (f: string) => readFileSync(path.join(__dirname, "../frontend/src", f), "utf8");

describe("과업 일자", () => {
  it("하루 일정 = 완료일은 시작일, 빈 시작일 줄은 버림", () => {
    expect(periodsToSave([{ start: "2026-03-04", end: "2026-03-09", oneDay: true }, { start: "", end: "", oneDay: false }])).toEqual([
      { start: "2026-03-04", end: "2026-03-04", oneDay: true },
    ]);
  });
  it("작업 기간 = 가장 이른 시작일 · 가장 늦은 완료일", () => {
    expect(
      periodSpan([
        { start: "2026-03-10", end: "2026-03-12", oneDay: false },
        { start: "2026-03-04", end: "", oneDay: true },
        { start: "2026-04-02", end: "", oneDay: false },
      ]),
    ).toEqual({ start: "2026-03-04", end: "2026-04-02" });
    expect(periodSpan([{ start: "", end: "", oneDay: false }])).toBeNull();
  });
  it("저장된 줄이 없으면 작업 시작일·완료일 한 줄", () => {
    expect(periodsFromJob([], "2026-01-01", "2026-01-03")).toEqual([{ start: "2026-01-01", end: "2026-01-03", oneDay: false }]);
    expect(periodsFromJob([{ start: "2026-01-05", end: "2026-01-05", oneDay: true }], "", "")).toEqual([{ start: "2026-01-05", end: "", oneDay: true }]);
  });
});

describe("MICE 세부작업 시트", () => {
  it("열 차례 — 둘째 수량·단위는 넣고 뺄 수 있다", () => {
    expect(miceKeys(false)).toEqual(["major", "minor", "content", "unitPrice", "qty1", "unit1", "amount", "note"]);
    expect(miceKeys(true)).toHaveLength(10);
  });
  it("금액 = 단가 × 수량 [× 수량], 원 미만 반올림", () => {
    expect(computeMiceAmount(row({ unitPrice: "15000", qty1: "3" }), false)).toBe("45000");
    expect(computeMiceAmount(row({ unitPrice: "15000", qty1: "3", qty2: "2" }), true)).toBe("90000");
    expect(computeMiceAmount(row({ unitPrice: "15000", qty1: "3", qty2: "2" }), false)).toBe("45000");
    expect(computeMiceAmount(row({ unitPrice: "333", qty1: "1.5" }), false)).toBe("500"); // 499.5 → 500
    expect(computeMiceAmount(row({ unitPrice: "1000" }), false)).toBeNull();
  });
  it("단가·수량을 바꾸면 금액이 다시 계산되고, 금액은 직접 고칠 수 있다", () => {
    let rows = setMiceCell([row({ unitPrice: "1,000", unit1: "명" })], 0, "qty1", "2", false, false);
    expect(rows[0]!.amount).toBe("2000");
    rows = setMiceCell(rows, 0, "amount", "1,900", false, false);
    expect(rows[0]!.amount).toBe("1900");
    expect(rows[0]!.unitPrice).toBe("950"); // 금액을 고치면 단가가 따라감 (2026-12-14)
    expect(setMiceCell(rows, 0, "qty1", "abc", false, false)[0]!.qty1).toBe("2"); // 숫자 아닌 글은 거절
  });
  it("단가 ⇄ 금액 — 수량·단위가 다 차야 자동 (팀장님 2026-12-14)", () => {
    // 단위가 없으면 아무것도 자동으로 바꾸지 않는다.
    let rows = setMiceCell([row({ unitPrice: "1,000" })], 0, "qty1", "3", false, false);
    expect(rows[0]!.amount).toBeNull();
    // 단위까지 넣으면 금액 = 단가 × 수량
    rows = setMiceCell(rows, 0, "unit1", "명", false, false);
    expect(rows[0]!.amount).toBe("3000");
    // 금액을 넣으면 단가 = 금액 ÷ 수량 (원 단위 반올림)
    rows = setMiceCell(rows, 0, "amount", "1,000,000", false, false);
    expect(rows[0]!.unitPrice).toBe("333333");
    expect(rows[0]!.amount).toBe("1000000");
    // 단가를 넣으면 다시 금액
    rows = setMiceCell(rows, 0, "unitPrice", "500", false, false);
    expect(rows[0]!.amount).toBe("1500");
    // 단가가 비어 있으면 수량·단위를 넣는 순간 금액에서 단가
    let r2 = setMiceCell([row({ amount: "90000" })], 0, "qty1", "3", false, false);
    expect(r2[0]!.unitPrice).toBeNull();
    r2 = setMiceCell(r2, 0, "unit1", "개", false, false);
    expect(r2[0]!.unitPrice).toBe("30000");
  });
  it("둘째 수량·단위 — 쓰면 둘 다 차야 자동, 계산에 곱함", () => {
    let rows = setMiceCell([row({ unitPrice: "10000", qty1: "2", unit1: "명", amount: "20000" })], 0, "qty2", "3", true, false);
    expect(rows[0]!.amount).toBe("20000"); // 둘째 단위가 비어 있으면 아직 그대로
    rows = setMiceCell(rows, 0, "unit2", "일", true, false);
    expect(rows[0]!.amount).toBe("60000");
    rows = setMiceCell(rows, 0, "amount", "600000", true, false);
    expect(rows[0]!.unitPrice).toBe("100000");
  });
  it("붙여넣기 — 단가·금액이 함께 오면 단가 기준", () => {
    const out = pasteMice([row({})], 0, 3, [["2,000", "5", "개", "999"]], false, false);
    expect(out[0]).toMatchObject({ unitPrice: "2000", qty1: "5", unit1: "개", amount: "10000" });
  });
  it("대분류 빈칸 자동 채우기 — 5행에 새 대분류를 넣으면 2~4행이 1행 값", () => {
    const rows = [row({ major: "숙박", content: "a" }), row({ content: "b" }), row({ content: "c" }), row({ content: "d" }), row({ content: "e" })];
    const out = setMiceCell(rows, 4, "major", "식음", false, false);
    expect(out.map((r) => r.major)).toEqual(["숙박", "숙박", "숙박", "숙박", "식음"]);
  });
  it("아무것도 없는 빈 줄은 채우지 않는다", () => {
    const out = setMiceCell([row({ major: "숙박", content: "a" }), row({}), row({ content: "c" })], 2, "major", "식음", false, false);
    expect(out.map((r) => r.major)).toEqual(["숙박", "", "식음"]);
  });
  it("소분류는 같은 대분류 안에서만 채운다", () => {
    const rows = [
      row({ major: "A", minor: "a1", content: "x" }),
      row({ major: "B", content: "y" }),
      row({ major: "B", content: "z" }),
    ];
    const out = autoFillBlanks(
      rows.map((r, i) => (i === 2 ? { ...r, minor: "b1" } : r)),
      [{ r: 2, key: "minor" }],
    );
    expect(out[1]!.minor).toBe("");
  });
  it("붙여넣기도 빈칸 채우기·금액 계산을 한다", () => {
    const out = pasteMice([blankMiceRow()], 0, 0, [["숙박", "호텔", "객실", "100000", "2", "박"], ["", "", "조식", "20000", "4", "인"], ["식음", "", "만찬", "50000", "10", "인"]], false, false);
    expect(out.map((r) => r.major)).toEqual(["숙박", "숙박", "식음"]);
    expect(out.map((r) => r.amount)).toEqual(["200000", "80000", "500000"]);
  });
  it("둘째 수량·단위를 빼면 값이 지워지고 금액이 다시 계산된다", () => {
    const out = toggleQty2([row({ unitPrice: "100", qty1: "2", unit1: "명", qty2: "3", unit2: "일", amount: "600" })], false);
    expect(out[0]).toMatchObject({ qty2: null, unit2: "", amount: "200" });
  });
  it("저장 전 정리 — 빈 줄 빼기, 끝의 '.' 정리", () => {
    expect(cleanMiceRows([row({}), row({ content: " 객실 ", qty1: "2.", unitPrice: "-" })])).toEqual([
      expect.objectContaining({ content: "객실", qty1: "2", unitPrice: null }),
    ]);
  });
});

describe("모든 입력 시트 실행취소", () => {
  it("손으로 만든 시트들이 useSheetUndo 를 쓴다", () => {
    for (const f of ["features/imc/SubtaskEditor.tsx", "features/imc/ImcPoModal.tsx", "features/payment/SettlementBulkModal.tsx", "features/mice/MiceSubtaskSheet.tsx"]) {
      expect(src(f)).toContain("onKeyDownCapture={undoer.onKeyDownCapture}");
    }
    expect(src("shared/ui/InputSheet.tsx")).toContain("else undo()");
  });
  it("MICE 작업 창은 과업 일자 상자와 MICE 세부작업 시트를 쓴다", () => {
    const job = src("features/jobs/JobFormModal.tsx");
    expect(job).toContain("<JobPeriodsBox");
    expect(job).toContain("<MiceSubtaskSheet");
    expect(job).toContain("jobPeriods: periodsToSave(periods)");
  });
});

describe("맞춤 줄에 대분류를 넣어도 위 빈칸 채우기", () => {
  it("맞춤 줄(맨 끝)을 바꾼 칸으로 autoFillBlanks 를 돌린다", () => {
    const rows = [row({ major: "숙박", minor: "호텔" }), row({ minor: "조식" })];
    const out = autoFillBlanks([...rows, row({ kind: "adjust", major: "기타" })], [{ r: 2, key: "major" }]);
    expect(out[1]!.major).toBe("숙박");
    expect(src("features/mice/MiceSubtaskSheet.tsx")).toContain("setShown(autoFillBlanks(next, [{ r: autoAt, key: k }])");
  });
});

describe("모든 등록창 시트 — 쓰는 칸 보이기·행 우클릭 (팀장님 2026-12-10)", () => {
  it("손으로 만든 시트는 칸에 들어갈 때 revealCell, InputSheet 는 시트 상자를 보이게", () => {
    for (const f of ["features/imc/SubtaskEditor.tsx", "features/imc/ImcPoModal.tsx", "features/payment/SettlementBulkModal.tsx", "features/mice/MiceSubtaskSheet.tsx"]) {
      expect(src(f)).toContain("revealCell(e.target)");
      expect(src(f)).toContain("sheetScrollPad(");
    }
    expect(src("shared/ui/InputSheet.tsx")).toContain("revealCell(box.current)");
  });
  it("MICE 세부작업·정산 일괄 등록도 행 우클릭 메뉴 (IMC 세부작업·IMC PO·InputSheet 는 원래 있음)", () => {
    expect(src("features/mice/MiceSubtaskSheet.tsx")).toContain("useSheetRowMenu(");
    expect(src("features/payment/SettlementBulkModal.tsx")).toContain("useSheetRowMenu(");
    expect(src("features/imc/SubtaskEditor.tsx")).toContain("위에 행 {picked.length}개 삽입");
    expect(src("features/imc/ImcPoModal.tsx")).toContain("onContextMenu");
  });
});
