// 번역 PO·인보이스 원천징수 자동 계산 (2026-12-31).
import { duplicatePurchaseOrderInput } from "../frontend/src/features/purchaseorders/poDuplicate";
import { invoiceAmounts, poTaxKind, poTaxOf } from "../frontend/src/features/purchaseorders/poTax";
import type { PurchaseOrderRow } from "../frontend/src/apis/neotms.types";

describe("번역가 소득세율 → 세율 종류", () => {
  it.each([
    ["2.2", "wht"], ["3.3", "wht"], ["ICTAX_000002", "wht"], ["8.8", "etc"], ["ICTAX_000003", "etc"],
    ["0", "none"], ["ICTAX_000001", "none"], ["10", null], ["-10", null], ["ICTAX_000005", null], ["", null], [null, null],
  ])("%s → %s", (rate, kind) => expect(poTaxKind(rate)).toBe(kind));
});

describe("번역 PO 세금 칸", () => {
  it("지급일로 세율이 갈린다 (세금 포함 합계 = 세전 − 세액)", () => {
    expect(poTaxOf("500000", "wht", "KRW", "2027-01-02")).toEqual({ poTax: "2.2", poTaxPrice: "11000", poTaxSum: "489000" });
    expect(poTaxOf("500000", "wht", "KRW", "2026-12-31")).toEqual({ poTax: "3.3", poTaxPrice: "16500", poTaxSum: "483500" });
    expect(poTaxOf("20300.00", "wht", null, "2026-12-31")).toEqual({ poTax: "3.3", poTaxPrice: "660", poTaxSum: "19640" });
  });
  it("떼지 않는 번역가·8.8%·계산할 수 없는 경우", () => {
    expect(poTaxOf("100.5", "none", "USD", "")).toEqual({ poTax: "0", poTaxPrice: "0", poTaxSum: "100.5" });
    expect(poTaxOf("125000", "etc", "KRW", "")?.poTaxPrice).toBe("0");
    expect(poTaxOf("200000", "etc", "KRW", "")).toEqual({ poTax: "8.8", poTaxPrice: "17600", poTaxSum: "182400" });
    expect(poTaxOf("100", "wht", "USD", "")).toBeNull();
    expect(poTaxOf("", "wht", "KRW", "")).toBeNull();
    expect(poTaxOf("100", null, "KRW", "")).toBeNull();
  });
});

describe("인보이스 Sub Total · Tax · Total", () => {
  const po = (o: object = {}) => ({ poType: "LINGUISTICS", poCoinCode: "KRW", poPriceSum: "500000", poTax: "3.3", poTaxPrice: "16500", poMoneyState: "미정산", ...o });
  const calc = (rows: object[], rate: string | null = null, coin = "KRW", day = "2027-01-05") => invoiceAmounts(rows, rate, coin, day);
  it("Total = Sub Total − Tax", () => {
    expect(calc([po()])).toEqual({ sub: "500000", tax: "11000", total: "489000" });
    expect(calc([po(), po({ poMoneyState: "정산완료" })])).toEqual({ sub: "1000000", tax: "27500", total: "972500" });
  });
  it("PO 에 세율이 없으면 번역가의 것, 그것도 없거나 10·-10 이면 적지 않는다", () => {
    expect(calc([po({ poTax: null })], "2.2").total).toBe("489000");
    expect(calc([po({ poTax: null })])).toEqual({ sub: "500000", tax: null, total: null });
    expect(calc([po({ poTax: "-10", poTaxPrice: "-50000" })], "2.2").tax).toBeNull();
    expect(calc([po({ poTax: "-10", poMoneyState: "정산완료" })], "2.2").tax).toBeNull();
  });
  it("지급됐는데 세율·세액이 없으면 번역가의 것, 그 PO 의 지급일로", () => {
    const paid = po({ poTax: null, poTaxPrice: "0", poMoneyState: "정산완료", poMoneyDay: "2026-12-20" });
    expect(calc([paid], "3.3").tax).toBe("16500");
  });
  it("부가세 공제(10)는 빼지 않고 직접 적게 한다", () => {
    expect(calc([po({ poType: "IMC", poTax: "10", poTaxSum: "11000" })]).tax).toBeNull();
  });
  it("IMC 는 po_tax_sum 이 세전, 외화는 떼지 않는 경우만", () => {
    expect(calc([po({ poType: "IMC", poTaxSum: "30000", poPriceSum: "29010" })])).toEqual({ sub: "30000", tax: "660", total: "29340" });
    expect(calc([po({ poCoinCode: "USD", poTax: null })], "0", "USD")).toEqual({ sub: "500000", tax: "0", total: "500000" });
    expect(calc([po({ poCoinCode: "USD", poTax: null })], "2.2", "USD").tax).toBeNull();
    expect(calc([po({ poCoinCode: "USD" })]).sub).toBeNull();
  });
});

describe("PO 복제", () => {
  const row = { poType: "LINGUISTICS", poCoinCode: "KRW", poPriceSum: "500000", poTax: "3.3", poTaxPrice: "16500", poTaxSum: "483500" } as unknown as PurchaseOrderRow;
  it("2027년에 복제하면 2.2%", () => {
    expect(duplicatePurchaseOrderInput(row, "2027-01-02")).toMatchObject({ poTax: "2.2", poTaxPrice: "11000", poTaxSum: "489000", poPriceSum: "500000" });
    expect(duplicatePurchaseOrderInput(row, "2026-12-31")).toMatchObject({ poTax: "3.3", poTaxPrice: "16500" });
  });
});
