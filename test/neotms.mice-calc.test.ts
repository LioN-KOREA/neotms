// MICE 세부작업 시트 아래 계산 칸 (팀장님 2026-12-10).
import { blankMiceRow } from "../frontend/src/features/mice/miceSubtasks";
import {
  autoUnitPrice,
  computeMiceTotals,
  miceCalcLabels,
  cutDown,
  DEFAULT_CALC,
  finalizeMiceRows,
  joinMiceRows,
  percentOf,
  readCalc,
  splitMiceRows,
  totalsFromBase,
} from "../frontend/src/features/mice/miceCalc";
import { centsToText, toCents } from "../frontend/src/features/imc/imc";

const W = (won: number) => BigInt(won) * 100n;
const row = (amount: string, incl = false) => ({ ...blankMiceRow(incl), content: "x", amount });

describe("계산 칸", () => {
  it("① → ② 5% → ③ 10% → 합계 → ④ 부가세 → 총계", () => {
    const t = totalsFromBase(W(1_000_000), DEFAULT_CALC);
    expect(t.mgmt).toBe(W(50_000));
    expect(t.profit).toBe(W(105_000));
    expect(t.subtotal).toBe(W(1_155_000));
    expect(t.vat).toBe(W(115_500));
    expect(t.total).toBe(W(1_270_500));
    expect(t.final).toBe(W(1_270_500));
  });
  it("% 고치기·일반관리비/이윤 빼기", () => {
    const t = totalsFromBase(W(1_000_000), { ...DEFAULT_CALC, mgmtOn: false, profitRate: "7.5" });
    expect(t.mgmt).toBe(0n);
    expect(t.profit).toBe(W(75_000));
    expect(totalsFromBase(W(1_000_000), { ...DEFAULT_CALC, mgmtOn: false, profitOn: false }).total).toBe(W(1_100_000));
  });
  it("원 미만 반올림", () => {
    expect(percentOf(W(333), "5")).toBe(W(17)); // 16.65 → 17
  });
  it("절사 — 천·만·십만 이하", () => {
    expect(cutDown(W(1_270_500), 1000)).toBe(W(1_270_000));
    expect(cutDown(W(1_276_500), 10000)).toBe(W(1_270_000));
    expect(cutDown(W(1_276_500), 100000)).toBe(W(1_200_000));
    expect(totalsFromBase(W(1_000_000), { ...DEFAULT_CALC, cut: 10000 }).final).toBe(W(1_270_000));
  });
  it("① 합계는 부·포로 넣은 금액도 공급가로 더한다", () => {
    expect(computeMiceTotals([row("110000", true)], null).base).toBe(W(100_000));
  });
});

describe("매출액이 있으면 맞춤 줄로 최종 총계 = 매출액", () => {
  it("일반관리비·이윤을 빼면 맞춤 줄 계산도 그 계산법으로 (2026-12-14)", () => {
    const calcRow = (on: { mgmtOn: boolean; profitOn: boolean }) => ({ ...blankMiceRow(), kind: "calc" as const, mgmtRate: "5", profitRate: "10", ...on, cut: 0 as const });
    for (const on of [{ mgmtOn: false, profitOn: true }, { mgmtOn: true, profitOn: false }, { mgmtOn: false, profitOn: false }]) {
      const res = computeMiceTotals([row("500000"), calcRow(on)], W(2_200_000));
      expect(res.total).toBe(W(2_200_000));
      expect(res.mgmt).toBe(on.mgmtOn ? res.mgmt : W(0));
      expect(res.profit).toBe(on.profitOn ? res.profit : W(0));
      expect(res.subtotal).toBe(res.base + res.mgmt + res.profit);
      expect(res.subtotal).toBe(W(2_000_000)); // 공급가 2,000,000 에 맞춰짐
    }
    // 둘 다 빼면 맞춤 금액 = 2,000,000 − 500,000 (① 이 곧 합계)
    const both = computeMiceTotals([row("500000"), calcRow({ mgmtOn: false, profitOn: false })], W(2_200_000));
    expect(both.adjustAmount).toBe(W(1_500_000));
  });
  it("총계 = 매출액 딱 — 합계는 매출액 공급가(÷1.1 반올림)에 가장 가깝게, 부가세가 끝전을 맞춘다 (2026-12-14)", () => {
    for (const sales of [2_000_000, 60_000_000, 12_345_678, 999_999]) {
      const res = computeMiceTotals([row("500000")], W(sales));
      expect(res.matched).toBe(true);
      expect(res.total).toBe(W(sales));
      expect(res.final).toBe(W(sales));
      expect(res.subtotal + res.vat).toBe(W(sales));
      const supply = W(Math.round(sales / 1.1));
      const gap = res.subtotal > supply ? res.subtotal - supply : supply - res.subtotal;
      expect(gap <= W(1)).toBe(true);
      // 맞춤 금액을 1원 바꾸면 공급가에서 더 멀어지거나 같다
      for (const d of [-100n, 100n]) {
        const other = computeMiceTotals(joinMiceRows([row("500000")], { ...blankMiceRow(), kind: "adjust", amount: centsToText(res.adjustAmount! + d) }, DEFAULT_CALC), null);
        const g2 = other.subtotal > supply ? other.subtotal - supply : supply - other.subtotal;
        expect(g2 >= gap).toBe(true);
      }
    }
  });
  it("다른 줄이 이미 넘치면 맞춤 금액은 마이너스", () => {
    expect(computeMiceTotals([row("5000000")], W(1_000_000)).adjustAmount! < 0n).toBe(true);
  });
  it("저장 때 맞춤 줄을 만들고 금액을 채운다, 설정 줄은 기본값이 아닐 때만", () => {
    const out = finalizeMiceRows([row("500000")], W(2_000_000), centsToText);
    const adj = out.find((r) => r.kind === "adjust");
    expect(adj?.amount).toBeTruthy();
    expect(out.some((r) => r.kind === "calc")).toBe(false);
    const withCalc = finalizeMiceRows(joinMiceRows([row("1")], null, { ...DEFAULT_CALC, cut: 1000 }), null, centsToText);
    expect(readCalc(withCalc).cut).toBe(1000);
    expect(splitMiceRows(withCalc).body).toHaveLength(1);
  });
  it("매출액이 없으면 빈 맞춤 줄은 버리고, 글이 있으면 보통 줄로", () => {
    expect(finalizeMiceRows([row("1"), { ...blankMiceRow(), kind: "adjust" }], null, centsToText)).toHaveLength(1);
    const kept = finalizeMiceRows([row("1"), { ...blankMiceRow(), kind: "adjust", major: "기타" }], null, centsToText);
    expect(kept).toHaveLength(2);
    expect(kept[1]!.kind).toBeUndefined();
  });
});

describe("작업 목록 세부작업 — MICE 열", () => {
  it("MICE 줄이면 MICE 표", () => {
    const { readFileSync } = require("node:fs");
    const src = readFileSync(require("node:path").join(__dirname, "../frontend/src/features/imc/SubtaskTableRow.tsx"), "utf8") + readFileSync(require("node:path").join(__dirname, "../frontend/src/features/mice/MiceSubtaskTable.tsx"), "utf8");
    expect(src).toContain("if (isMiceSubtaskList(rows)) return <MiceSubtaskTable");
    expect(src).toContain("<th>산출내용</th>");
  });
  it("매출액 없이 볼 때는 저장된 맞춤 줄 금액도 더한다", () => {
    const rows = [row("100000"), { ...blankMiceRow(), kind: "adjust" as const, amount: "50000" }];
    expect(computeMiceTotals(rows, null).base).toBe(W(150_000));
  });
});

describe("맞춤 줄 여러 개 (팀장님 2026-12-10)", () => {
  const adj = (amount?: string) => ({ ...blankMiceRow(), kind: "adjust" as const, ...(amount ? { amount } : {}) });
  it("마지막 맞춤 줄만 자동 — 위 맞춤 줄 금액만큼 줄어들고 총계는 매출액", () => {
    const one = computeMiceTotals(joinMiceRows([row("500000")], [adj()], DEFAULT_CALC), W(2_200_000));
    const two = computeMiceTotals(joinMiceRows([row("500000")], [adj("300000"), adj()], DEFAULT_CALC), W(2_200_000));
    expect(two.adjustAmount).toBe(one.adjustAmount! - W(300_000));
    expect(two.final).toBe(W(2_200_000));
    expect(two.total).toBe(one.total);
  });
  it("저장하면 마지막 맞춤 줄만 금액을 채우고 위 맞춤 줄 금액은 그대로", () => {
    const out = finalizeMiceRows(joinMiceRows([row("500000")], [adj("300000"), adj()], DEFAULT_CALC), W(2_200_000), centsToText);
    const adjs = out.filter((r) => r.kind === "adjust");
    expect(adjs).toHaveLength(2);
    expect(adjs[0]!.amount).toBe("300000");
    expect(splitMiceRows(out).adjusts).toHaveLength(2);
  });
});

describe("금액 자동 맞춤 줄의 단가 (팀장님 2026-12-10)", () => {
  it("수량을 넣으면 단가 = 금액 ÷ 수량, 둘째 수량도 곱해 나눔", () => {
    expect(autoUnitPrice(W(300_000), "3", "")).toBe(W(100_000));
    expect(autoUnitPrice(W(300_000), "3", "2")).toBe(W(50_000));
    expect(autoUnitPrice(W(100_000), "3", undefined)).toBe(3_333_300n); // 33,333.33 → 33,333 (원 단위 반올림, 2026-12-14)
    expect(autoUnitPrice(W(200_000), "3", undefined)).toBe(W(66_667)); // 66,666.67 → 66,667
    expect(autoUnitPrice(W(100_000), "", "")).toBeNull();
    expect(autoUnitPrice(null, "3", "")).toBeNull();
  });
  it("저장하면 마지막 맞춤 줄에 단가도 채운다", () => {
    const out = finalizeMiceRows([row("500000"), { ...blankMiceRow(), kind: "adjust" as const, qty1: "2" }], W(2_200_000), centsToText);
    const last = out.filter((r) => r.kind === "adjust")[0]!;
    expect(toCents(last.unitPrice!)! * 2n).toBe(toCents(last.amount!)!);
  });
});

describe("작업 목록 MICE 표의 최종 총계 (팀장님 2026-12-10)", () => {
  it("맞춤 줄이 있는 시트는 매출액(공급가액+세액)을 최종 총계로", () => {
    const rows = finalizeMiceRows([row("40000000")], W(60_000_000), centsToText);
    const t = computeMiceTotals(rows, W(60_000_000));
    expect(t.final).toBe(W(60_000_000));
    const src = require("fs").readFileSync(require("path").join(__dirname, "../frontend/src/features/mice/MiceSubtaskTable.tsx"), "utf8");
    expect(src).toContain("all.some((r) => r.kind === 'adjust') && ksum !== null ? ksum + (toCents(job.jobPriceVat ?? '') ?? 0n) : null");
  });
});

describe("계산 칸 번호 — 뺀 줄만큼 당김 (팀장님 2026-12-14)", () => {
  it("둘 다 있으면 ①②③④, 합계 줄 있음", () => {
    expect(miceCalcLabels({ mgmtOn: true, profitOn: true })).toEqual({ mgmt: "②", profit: "③", vat: "④", profitBase: "① + ②", showSubtotal: true, subtotalSum: "① + ② + ③" });
  });
  it("일반관리비만 빼면 이윤 ②·부가세 ③", () => {
    expect(miceCalcLabels({ mgmtOn: false, profitOn: true })).toEqual({ mgmt: null, profit: "②", vat: "③", profitBase: "①", showSubtotal: true, subtotalSum: "① + ②" });
  });
  it("이윤만 빼면 일반관리비 ②·부가세 ③", () => {
    expect(miceCalcLabels({ mgmtOn: true, profitOn: false })).toMatchObject({ mgmt: "②", profit: null, vat: "③", subtotalSum: "① + ②" });
  });
  it("둘 다 빼면 부가세 ②, 합계 줄 없음", () => {
    expect(miceCalcLabels({ mgmtOn: false, profitOn: false })).toMatchObject({ mgmt: null, profit: null, vat: "②", showSubtotal: false });
  });
});
