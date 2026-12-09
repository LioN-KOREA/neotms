// IMC 산출내역서 계산 (팀장님 2026-12-09).
import { editLine, estimateGroups, estimateTotals, generateEstimate, sameMidAsAbove } from "../frontend/src/features/imcsheet/estimateModel";
import type { ImcSheetJob } from "../frontend/src/apis/imcSheet.types";

const job = (id: string, subs: [string, string, string, boolean?][]): ImcSheetJob => ({
  id,
  jobCode: `J${id}`,
  jobName: `작업${id}`,
  subtasks: subs.map(([major, minor, face, incl]) => ({ major, minor, face, faceVatIncl: !!incl, real: null, realVatIncl: false })),
});

describe("산출내역서 만들기", () => {
  const jobs = [job("1", [["쿠킹클래스", "강사진 섭외비", "4200000"], ["쿠킹클래스", "레시피북", "2000000"], ["", "", ""]]), job("2", [["기타", "섭외비", "11000000", true]])];
  test("세부작업 한 줄 = 한 줄, 금액은 액면 예산 공급가, 기본 단가=금액·수량 1·회·식", () => {
    const e = generateEstimate(jobs, null, "2026-12-09");
    expect(e.lines.map((l) => [l.major, l.minor, l.amount])).toEqual([
      ["쿠킹클래스", "강사진 섭외비", "4200000"],
      ["쿠킹클래스", "레시피북", "2000000"],
      ["기타", "섭외비", "10000000"],
    ]);
    expect(e.lines[0]).toMatchObject({ price: "4200000", qty: "1", unit: "회", qty2: "1", unit2: "식", mid: "" });
    expect(e).toMatchObject({ issued: "2026-12-09", showMid: true, showQty2: true, adminRate: "5", profitRate: "10", roundUnit: "100000" });
  });
  test("다시 만들면 사람 입력은 그대로, 금액이 바뀐 줄은 수량을 두고 단가를 다시", () => {
    const first = generateEstimate(jobs, null, "2026-12-09");
    first.lines[0] = { ...first.lines[0]!, mid: "운영", price: "600000", qty: "7", note: "메모" };
    first.issued = "2026-09-11";
    const changed = [job("1", [["쿠킹클래스", "강사진 섭외비", "4900000"], ["쿠킹클래스", "레시피북", "2000000"]])];
    const again = generateEstimate(changed, first, "2026-12-10");
    expect(again.issued).toBe("2026-09-11");
    expect(again.lines[0]).toMatchObject({ mid: "운영", qty: "7", price: "700000", note: "메모", amount: "4900000" });
    expect(again.lines).toHaveLength(2);
  });
});

describe("단가·수량 자동 계산 (금액 = 단가 × 수량 × 2차 수량)", () => {
  const base = { key: "k", jobId: "1", major: "m", minor: "s", mid: "", amount: "4200000", price: "4200000", qty: "1", unit: "회", qty2: "1", unit2: "식", note: "" };
  test("단가 → 수량", () => expect(editLine(base, "price", "600000", true).qty).toBe("7"));
  test("수량 → 단가", () => expect(editLine(base, "qty", "7", true).price).toBe("600000"));
  test("2차 수량 → 수량 (단가 그대로)", () => {
    const a = editLine(base, "price", "600000", true);
    expect(editLine(a, "qty2", "7", true)).toMatchObject({ qty: "1", price: "600000" });
  });
  test("2차 수량 열을 숨기면 H=1", () => expect(editLine({ ...base, qty2: "3" }, "price", "600000", false).qty).toBe("7"));
  test("나눠떨어지지 않으면 수량 소수 둘째, 단가 원 단위", () => {
    expect(editLine({ ...base, amount: "1000000" }, "price", "300000", true).qty).toBe("3.33");
    expect(editLine({ ...base, amount: "1000000" }, "qty", "3", true).price).toBe("333333");
  });
});

describe("묶음·합계", () => {
  test("대분류 처음 나온 순서로 번호·소계", () => {
    const e = generateEstimate([job("1", [["A", "a1", "100"], ["B", "b1", "50"], ["A", "a2", "30"]])], null, "2026-12-09");
    const g = estimateGroups(e.lines);
    expect(g.map((x) => [x.label, x.subtotal, x.lines.length])).toEqual([["1. A", 130, 2], ["2. B", 50, 1]]);
  });
  test("예시 엑셀과 같은 아래 합계", () => {
    const t = estimateTotals({ lines: [{ amount: "78034128" } as never], adminRate: "5", profitRate: "10", roundUnit: "100000" });
    expect(t).toMatchObject({ sub: 78034128, admin: 3901706, profit: 8193583, total: 90129417, vat: 9012942, grand: 99142359, final: 99100000 });
  });
  test("중분류 합쳐 보이기 — 위 줄과 같은 값일 때만", () => {
    const e = generateEstimate([job("1", [["A", "a1", "1"], ["A", "a2", "1"], ["A", "a3", "1"]])], null, "x");
    e.lines[0]!.mid = "운영";
    e.lines[1]!.mid = "운영";
    const g = estimateGroups(e.lines)[0]!;
    expect([0, 1, 2].map((k) => sameMidAsAbove(g, k))).toEqual([false, true, false]);
  });
});
