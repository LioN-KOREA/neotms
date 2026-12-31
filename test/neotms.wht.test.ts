// 사업소득 원천징수 — 지급일 기준 2027-01-01 부터 2.2%, 소액부징수 없음 (2026-12-31).
import { deduct, deductFromRate, deductFromText, miceDeduct, whtRate } from "../frontend/src/features/imc/imc";
import { imcPoInput } from "../frontend/src/features/imc/imcPoInput";
import { whtPatch, whtTax, type WhtPo } from "../lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsWht";

const won = (n: number) => BigInt(n) * 100n;

describe("원천징수 세율·세액", () => {
  it.each([
    [500, "2027-01-01", 10, 0],
    [30000, "2026-12-31", 900, 90],
    [30000, "2027-01-01", 600, 60],
    [183486, "2026-12-31", 5500, 550],
    [183486, "2027-01-01", 3660, 360],
  ])("%i원 %s 지급", (amount, day, income, local) => {
    const c = deduct(won(amount), "wht", day);
    expect([c.incomeTax, c.localTax]).toEqual([won(income), won(local)]);
    expect(whtTax(won(amount), whtRate(day))).toBe(c.tax);
  });
  it("2.2 도 원천징수로 읽는다", () => {
    expect([deductFromRate("2.200"), deductFromText("2.2% 공제"), deductFromRate("3.3")]).toEqual(["wht", "wht", "wht"]);
  });
  it("MICE 는 원가 = 지출금액 그대로", () => {
    expect(miceDeduct(won(30000), "wht", "2027-01-01")).toMatchObject({ after: won(30000), tax: won(660) });
  });
  it("금액·분류·날짜가 그대로면 저장된 세액을 지킨다(옛 면제 건)", () => {
    const orig = { poTax: "3.300", poTaxPrice: "0.00", poTaxSum: "30000.00", poPriceSum: "30000.00", poMoneyDay: "2026-12-01" };
    const input = imcPoInput({ memo: "x", subtask: "", kind: "wht", day: "2026-12-01", amount: won(30000) }, { orig: orig as never, moneyState: "정산완료", content: null });
    expect(input).toMatchObject({ poTax: "3.300", poTaxPrice: "0.00", poPriceSum: "30000.00" });
  });
});

describe("지급 처리 때 저장 세액 맞추기", () => {
  const po: WhtPo = { poType: "LINGUISTICS", poCoinCode: "KRW", poTax: "3.300", poTaxPrice: "6050.00", poTaxSum: "177436.00", poPriceSum: "183486.00", poMoneyState: "미정산", poMoneyDay: null };
  const pay = { poMoneyState: "정산완료", poMoneyDay: "2027-01-05" };
  it("번역: 세전은 그대로, 세액·세후를 바꾼다", () => {
    expect(whtPatch(po, pay)).toEqual({ poTax: "2.2", poTaxPrice: "4020.00", poTaxSum: "179466.00" });
  });
  it("IMC: 공제 후 금액(원가)과 기본 지급액을 바꾼다", () => {
    const imc = { ...po, poType: "IMC", poTaxSum: "183486.00", poPriceSum: "177436.00" };
    expect(whtPatch(imc, { ...pay, poMoneyPrice: "177436" })).toEqual({ poTax: "2.2", poTaxPrice: "4020.00", poPriceSum: "179466.00", poPriceKsum: "179466.00", poMoneyPrice: "179466.00" });
  });
  it("MICE: 세액만", () => {
    const mice = { ...po, poType: "MICE", poTaxSum: "183486.00", poPriceSum: "183486.00" };
    expect(whtPatch(mice, pay)).toEqual({ poTax: "2.2", poTaxPrice: "4020.00" });
  });
  it("2026 지급·이미 지급·미지급으로 되돌리기·외화는 그대로", () => {
    expect(whtPatch(po, { poMoneyState: "정산완료", poMoneyDay: "2026-12-31" })).toEqual({});
    expect(whtPatch({ ...po, poMoneyState: "정산완료" }, pay)).toEqual({});
    expect(whtPatch(po, { poMoneyState: "미정산" })).toEqual({});
    expect(whtPatch({ ...po, poCoinCode: "USD" }, pay)).toEqual({});
  });
  it("옛 소액부징수 0원은 지급할 때 과세", () => {
    expect(whtPatch({ ...po, poPriceSum: "30000.00", poTaxPrice: "0.00" }, { poMoneyState: "정산완료", poMoneyDay: "2026-12-31" })).toEqual({ poTax: "3.3", poTaxPrice: "990.00", poTaxSum: "29010.00" });
  });
});
