// 번역 PO·인보이스 원천징수 자동 계산 (2026-12-31).
import * as v from "valibot";
import { PoListOps } from "../lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPurchaseOrder.dbops";
import { formatDateShortYear } from "../frontend/src/shared/utils/format";
import { InvoiceTranslatorUpdateSchema, PurchaseOrderCreateSchema, PurchaseOrderUpdateSchema } from "../lambdas/neotms/nodejs/neotms/neotms.schemas";
import { duplicatePurchaseOrderInput } from "../frontend/src/features/purchaseorders/poDuplicate";
import { invoiceAmounts, poTaxKind, poTaxOf, translatorTaxKind, payoutOf, invoiceTaxRate } from "../frontend/src/features/purchaseorders/poTax";
import type { PurchaseOrderRow } from "../frontend/src/apis/neotms.types";

describe("번역가 소득세율 → 세율 종류", () => {
  it.each([
    ["2.2", "wht"], ["3.3", "wht"], ["ICTAX_000002", "wht"], ["8.8", "etc"], ["ICTAX_000003", "etc"],
    ["0", "none"], ["ICTAX_000001", "none"], ["10", "vatSub"], ["-10", "vatAdd"], ["-10.000", "vatAdd"], ["ICTAX_000004", "vatSub"], ["ICTAX_000005", "vatAdd"], ["7", null], ["", null], [null, null],
  ])("%s → %s", (rate, kind) => expect(poTaxKind(rate)).toBe(kind));
});

describe("번역 PO 세금 칸", () => {
  it("지급일로 세율이 갈린다 (세금 포함 합계 = 세전 − 세액)", () => {
    expect(poTaxOf("500000", "wht", "KRW", "2027-01-02")).toEqual({ poTax: "2.2", poTaxPrice: "11000", poTaxSum: "489000" });
    expect(poTaxOf("500000", "wht", "KRW", "2026-12-31")).toEqual({ poTax: "3.3", poTaxPrice: "16500", poTaxSum: "483500" });
    expect(poTaxOf("20300.00", "wht", null, "2026-12-31")).toEqual({ poTax: "3.3", poTaxPrice: "660", poTaxSum: "19640" });
  });
  it("부가세: -10 은 더하고 10 은 뺀다 (원 미만 반올림)", () => {
    expect(poTaxOf("100000", "vatAdd", "KRW", "")).toEqual({ poTax: "-10", poTaxPrice: "-10000", poTaxSum: "110000" });
    expect(poTaxOf("100000", "vatSub", "KRW", "")).toEqual({ poTax: "10", poTaxPrice: "10000", poTaxSum: "90000" });
    expect(poTaxOf("9218182", "vatAdd", "KRW", "")?.poTaxSum).toBe("10140000");
    expect(poTaxOf("100", "vatAdd", "USD", "")).toBeNull();
  });
  it("번역가 세율이 비어 있으면 해외 거주자 — 떼지 않는다", () => {
    expect([translatorTaxKind(null), translatorTaxKind(""), translatorTaxKind(undefined)]).toEqual(["none", "none", null]);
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
  it("PO 에 세율이 없으면 번역가의 것 — 빈 값은 떼지 않고, 번역가를 못 읽었으면 적지 않는다", () => {
    expect(calc([po({ poTax: null })], "2.2").total).toBe("489000");
    expect(calc([po({ poTax: null })], "")).toEqual({ sub: "500000", tax: "0", total: "500000" });
    expect(invoiceAmounts([po({ poTax: null })], undefined, "KRW", "").tax).toBeNull();
  });
  it("부가세 대상은 Total 에 더해지거나 빠진다", () => {
    expect(calc([po({ poTax: "-10", poTaxPrice: null })])).toEqual({ sub: "500000", tax: "-50000", total: "550000" });
    /* 저장된 부가세(옛 10원 절사)는 그대로. */
    expect(calc([po({ poPriceSum: "9218182", poTax: "-10.000", poTaxPrice: "-921810.00" })]).total).toBe("10139992");
    expect(calc([po({ poTax: null })], "ICTAX_000004")).toEqual({ sub: "500000", tax: "50000", total: "450000" });
  });
  it("지급됐는데 세율·세액이 없으면 번역가의 것, 그 PO 의 지급일로", () => {
    const paid = po({ poTax: null, poTaxPrice: "0", poMoneyState: "정산완료", poMoneyDay: "2026-12-20" });
    expect(calc([paid], "3.3").tax).toBe("16500");
  });
  it("IMC 의 10 은 부가세 포함가라 빼지 않고 직접 적게 한다", () => {
    expect(calc([po({ poType: "IMC", poTax: "10", poTaxSum: "11000" })]).tax).toBeNull();
  });
  it("IMC 는 po_tax_sum 이 세전, 외화는 떼지 않는 경우만", () => {
    expect(calc([po({ poType: "IMC", poTaxSum: "30000", poPriceSum: "29010" })])).toEqual({ sub: "30000", tax: "660", total: "29340" });
    expect(calc([po({ poCoinCode: "USD", poTax: null })], "0", "USD")).toEqual({ sub: "500000", tax: "0", total: "500000" });
    expect(calc([po({ poCoinCode: "USD", poTax: null })], "2.2", "USD").tax).toBeNull();
    expect(calc([po({ poCoinCode: "USD" })]).sub).toBeNull();
  });
});

describe("실제 보내는 돈", () => {
  const po = (o: object = {}) => ({ poType: "LINGUISTICS", poCoinCode: "KRW", poPriceSum: "500000", poTax: "3.3", poTaxPrice: "16500", poMoneyState: "미정산", ...o });
  it("번역 PO: 부가세·원천징수·지급일 세율", () => {
    expect(payoutOf(po({ poPriceSum: "100000", poTax: "-10", poTaxPrice: "-10000" }), undefined, "2026-12-31")).toBe("110000");
    expect(payoutOf(po({ poTax: "3.3" }), undefined, "2026-12-31")).toBe("483500");
    expect(payoutOf(po({ poTax: "3.3" }), undefined, "2027-01-01")).toBe("489000");
    expect(payoutOf(po({ poTax: null }), undefined, "2027-01-01")).toBeNull();
    expect(payoutOf(po({ poTax: null, poCoinCode: "USD" }), "", "2027-01-01")).toBe("500000");
  });
  it("IMC·MICE: 원천징수는 공제 후, 부가세 포함은 전액", () => {
    expect(payoutOf(po({ poType: "IMC", poTax: "3.3", poTaxSum: "500000" }), undefined, "2027-01-01")).toBe("489000");
    expect(payoutOf(po({ poType: "MICE", poTax: "10", poTaxSum: "11000" }), undefined, "2027-01-01")).toBe("11000");
  });
  it("인보이스에 적는 세율은 금액에 맞는 것", () => {
    expect(invoiceTaxRate([po({ poPriceSum: "18270", poTax: "3.3" })], "390", "2027-01-05")).toBe("2.2");
    expect(invoiceTaxRate([po({ poPriceSum: "18270" })], "590", "2026-12-31")).toBe("3.3");
    expect(invoiceTaxRate([po({})], "12345", "2026-12-31")).toBeNull();
  });
});

describe("승인일 검색", () => {
  it("승인된 PO 만, 한국 날짜로", () => {
    const caller = { mgrId: "1", role: "ADMIN", permissions: [], corpId: null } as never;
    const ops = PoListOps(caller, { limit: 10, sort: "id", direction: "desc" } as never, { approvedFrom: "2026-12-31", approvedTo: "2026-12-31" });
    const { sql } = ops as unknown as { sql: string };
    expect(sql).toContain("AND po.po_approved = true");
    expect(sql).toContain("(po.po_approved_at AT TIME ZONE 'Asia/Seoul')::date >= :approvedday_from");
    expect(sql).toContain("<= :approvedday_to");
  });
});

describe("승인일 표시", () => {
  it("올해는 연도 없이, 다른 해는 두 자리", () => {
    const now = new Date("2026-12-31T03:00:00Z");
    expect(formatDateShortYear("2026-12-30T23:00:00Z", now)).toBe("12. 31(목)");
    expect(formatDateShortYear("2025-12-31T01:00:00Z", now)).toBe("25. 12. 31(수)");
  });
});

describe("서버가 음수 세금을 받는다", () => {
  it("-10 번역가의 PO·인보이스", () => {
    const body = { jobId: "1", poTax: "-10", poTaxPrice: "-10000", poTaxSum: "110000" };
    expect(v.safeParse(PurchaseOrderCreateSchema, body).success).toBe(true);
    expect(v.safeParse(PurchaseOrderUpdateSchema, { poTax: "-10.000" }).success).toBe(true);
    expect(v.safeParse(InvoiceTranslatorUpdateSchema, { invTax: "-10000", invMoTax: "-10000" }).success).toBe(true);
  });
});

describe("PO 복제", () => {
  const row = { poType: "LINGUISTICS", poCoinCode: "KRW", poPriceSum: "500000", poTax: "3.3", poTaxPrice: "16500", poTaxSum: "483500" } as unknown as PurchaseOrderRow;
  it("2027년에 복제하면 2.2%", () => {
    expect(duplicatePurchaseOrderInput(row, "2027-01-02")).toMatchObject({ poTax: "2.2", poTaxPrice: "11000", poTaxSum: "489000", poPriceSum: "500000" });
    expect(duplicatePurchaseOrderInput(row, "2026-12-31")).toMatchObject({ poTax: "3.3", poTaxPrice: "16500" });
  });
});
