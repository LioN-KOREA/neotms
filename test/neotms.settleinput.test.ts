import { MONEY_STATE_PAID, MONEY_STATE_PARTIAL } from "../frontend/src/apis/neotms.codes";
import { isValidSettlePrice, settleItemFor, settleStateFor } from "../frontend/src/features/payment/poSettleInput";

describe("선택한 PO 정산 입력 (팀장님 2026-12-21)", () => {
  test("지급액이 총액에 못 미치면 부분정산, 같거나 넘으면 정산완료", () => {
    expect(settleStateFor("100", "1000")).toBe(MONEY_STATE_PARTIAL);
    expect(settleStateFor("1,000", "1000")).toBe(MONEY_STATE_PAID);
    expect(settleStateFor("1000.5", "1000")).toBe(MONEY_STATE_PAID);
    expect(settleStateFor("", "1000")).toBe(MONEY_STATE_PAID);
  });
  test("지급액은 0 보다 커야 한다", () => {
    expect(isValidSettlePrice("")).toBe(false);
    expect(isValidSettlePrice("0")).toBe(false);
    expect(isValidSettlePrice("1,500")).toBe(true);
  });
  test("고치지 않은 PO 는 위 지급일과 실제 보내는 돈을 따른다", () => {
    const row = { id: "a" };
    const due = (day: string) => (day >= "2027-01-01" ? "489000" : "483500");
    expect(settleItemFor(row, "2026-12-31", due)).toEqual({ id: "a", day: "2026-12-31", price: "483500", state: MONEY_STATE_PAID });
    expect(settleItemFor(row, "2026-12-31", due, { day: "2027-01-01" })).toEqual({ id: "a", day: "2027-01-01", price: "489000", state: MONEY_STATE_PAID });
    expect(settleItemFor(row, "2026-12-31", due, { price: "500" }).state).toBe(MONEY_STATE_PARTIAL);
    expect(settleItemFor(row, "2026-12-31", () => null)).toMatchObject({ price: "", state: MONEY_STATE_PAID });
  });
});
