// 결제 > 정산 확인 › 업체별 정산 내역 계산 (팀장님 2026-12-15, db/044).
import {
  dayPeriod,
  hasLongOverdue,
  monthsBefore,
  mostFrequent,
  projectMoney,
  projectPeriod,
  summarizeCustomers,
  supplyOf,
  vatIncl,
  customerKey,
  type LineIn,
  type ProjectIn,
} from "../lambdas/neotms/nodejs/neotms/projects/customerSettlementModel";
import { carryOverMeta } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsProjectBilling";
import { filterCustomers, matchPeriod, matchQuick, periodRange, quickRange, stamp, stepPeriod } from "../frontend/src/features/payment/settlementView";

const P = (o: Partial<ProjectIn> & { id: string }): ProjectIn => ({
  customerId: "c1",
  mgrName: null,
  sday: null,
  eday: null,
  supply: 1000000,
  vat: 100000,
  prepayCard: 0,
  prepayTransfer: 0,
  ...o,
});
const L = (o: Partial<LineIn> & { projectId: string; kind: "bill" | "settle" }): LineIn => ({ method: "세금계산서", day: null, amount: null, amountVat: null, ...o });

describe("money conversion (8장)", () => {
  test("supply → VAT incl. by the project ratio, VAT incl. → supply rounds (홈택스)", () => {
    expect(vatIncl(9091, { supply: 9091, vat: 909 })).toBe(10000);
    expect(vatIncl(500000, { supply: 1000000, vat: 100000 })).toBe(550000);
    expect(vatIncl(500000, { supply: 1000000, vat: 0 })).toBe(500000); // 영세율
    expect(supplyOf(10000, { supply: 1000000, vat: 100000 })).toBe(9091);
    expect(supplyOf(20000, { supply: 1000000, vat: 100000 })).toBe(18182);
    expect(supplyOf(20000, { supply: 1000000, vat: 0 })).toBe(20000);
  });
});

describe("projectMoney", () => {
  test("bills and settlements VAT incl., whole lines take what is left", () => {
    const p = P({ id: "1" });
    const m = projectMoney(p, [
      L({ projectId: "1", kind: "bill", day: "2026-03-01", amount: 400000 }),
      L({ projectId: "1", kind: "bill", day: "2026-04-01" }), // 전액 → 1,100,000 − 440,000
      L({ projectId: "1", kind: "settle", method: "계좌송금", day: "2026-03-10", amount: 400000, amountVat: 440000 }),
      L({ projectId: "1", kind: "settle", method: "카드결제", day: "2026-04-10", amount: 100000 }),
    ]);
    expect(m.sales).toBe(1100000);
    expect(m.bills).toEqual([
      { day: "2026-03-01", amount: 440000 },
      { day: "2026-04-01", amount: 660000 },
    ]);
    expect(m.transfer).toBe(440000);
    expect(m.card).toBe(110000);
    expect(m.issueDays).toEqual(["2026-03-01", "2026-04-01"]);
  });
  test("prepayment: card → 카드, otherwise 송금 and also billed; card-only project uses card days for 발행일", () => {
    const m = projectMoney(P({ id: "1", prepayCard: 100000, prepayTransfer: 200000 }), []);
    expect(m.card).toBe(100000);
    expect(m.transfer).toBe(200000);
    expect(m.bills).toEqual([{ day: null, amount: 200000 }]);
    const c = projectMoney(P({ id: "2" }), [L({ projectId: "2", kind: "settle", method: "카드결제", day: "2026-05-05" })]);
    expect(c.card).toBe(1100000);
    expect(c.issueDays).toEqual(["2026-05-05"]);
  });
});

describe("periods", () => {
  const range = { basis: "start" as const, from: "2026-01-01", to: "2026-12-31" };
  test("start / end dates", () => {
    expect(projectPeriod({ sday: "2026-02-01", eday: null }, [], range)).toBe("in");
    expect(projectPeriod({ sday: "2025-12-31", eday: null }, [], range)).toBe("before");
    expect(projectPeriod({ sday: "2027-01-01", eday: null }, [], range)).toBe("out");
    expect(projectPeriod({ sday: null, eday: null }, [], range)).toBe("out");
    expect(projectPeriod({ sday: "2025-01-01", eday: "2026-01-05" }, [], { ...range, basis: "end" })).toBe("in");
    expect(projectPeriod({ sday: null, eday: null }, [], { basis: "start", from: null, to: null })).toBe("in");
  });
  test("issue dates: any inside → in, all before → before", () => {
    const r = { basis: "issue" as const, from: "2026-01-01", to: "2026-12-31" };
    expect(projectPeriod({ sday: null, eday: null }, ["2025-11-01", "2026-01-10"], r)).toBe("in");
    expect(projectPeriod({ sday: null, eday: null }, ["2025-11-01"], r)).toBe("before");
    expect(projectPeriod({ sday: null, eday: null }, [], r)).toBe("out");
    expect(dayPeriod("2025-12-31", r)).toBe("before");
    expect(dayPeriod("2027-01-01", r)).toBe("out");
  });
});

describe("long overdue", () => {
  test("months before keeps month ends", () => {
    expect(monthsBefore("2026-12-15", 3)).toBe("2026-09-15");
    expect(monthsBefore("2026-05-31", 3)).toBe("2026-02-28");
    expect(monthsBefore("2026-02-10", 3)).toBe("2025-11-10");
  });
  test("transfers pay the oldest bills first", () => {
    const debts = [
      { day: "2026-08-01", amount: 100 },
      { day: "2026-11-01", amount: 100 },
    ];
    expect(hasLongOverdue(debts, 0, "2026-09-15")).toBe(true);
    expect(hasLongOverdue(debts, 100, "2026-09-15")).toBe(false); // 8월 발행은 갚음, 11월은 아직 석 달 안
    expect(hasLongOverdue(debts, 50, "2026-09-15")).toBe(true);
  });
});

describe("summarizeCustomers", () => {
  const customers = [
    { id: "c1", name: "라이언" },
    { id: "c2", name: "가나" },
  ];
  test("this year by issue date — carry from earlier years, two balances, state", () => {
    const projects = [
      P({ id: "old", mgrName: "김", supply: 1000000, vat: 100000 }),
      P({ id: "new", mgrName: "이", supply: 2000000, vat: 200000 }),
      P({ id: "new2", mgrName: "이", supply: 100000, vat: 10000 }),
    ];
    const lines = [
      L({ projectId: "old", kind: "bill", day: "2025-06-01" }), // 1,100,000 발행 (작년)
      L({ projectId: "old", kind: "settle", method: "계좌송금", day: "2025-07-01", amount: 500000 }), // 550,000
      L({ projectId: "new", kind: "bill", day: "2026-11-01", amount: 1000000 }), // 1,100,000 발행
      L({ projectId: "new", kind: "settle", method: "계좌송금", day: "2026-11-20", amountVat: 1100000, amount: 1000000 }),
      L({ projectId: "new2", kind: "settle", method: "카드결제", day: "2026-10-01" }), // 카드 전액 110,000
    ];
    const ledger = [
      { customerId: "c1", kind: "carry" as const, method: null, day: "2026-01-02", amountVat: 300000 },
      { customerId: "c1", kind: "settle" as const, method: "계좌송금" as const, day: "2026-12-01", amountVat: 50000 },
    ];
    const rows = summarizeCustomers({ customers, projects, lines, ledger }, { basis: "issue", from: "2026-01-01", to: "2026-12-31" }, "2026-12-15");
    expect(rows).toHaveLength(1);
    const r = rows[0]!;
    // 이월: 300,000 + (작년 매출 1,100,000 − 송금 550,000) / 발행: 300,000 + (1,100,000 − 550,000)
    expect(r.carrySales).toBe(850000);
    expect(r.carryIssued).toBe(850000);
    expect(r.sales).toBe(2310000); // 2,200,000 + 110,000
    expect(r.billed).toBe(1100000);
    expect(r.card).toBe(110000);
    expect(r.transfer).toBe(1150000); // 1,100,000 + 업체 정산 50,000
    expect(r.leftSales).toBe(850000 + 2310000 - 110000 - 1150000);
    expect(r.leftBilled).toBe(850000 + 1100000 - 1150000);
    // 송금 전부(550,000+1,100,000+50,000 = 1,700,000)를 오래된 것부터: 작년 6월 1,100,000 → 이월금(1월) 300,000 → 11월 1,100,000 에 300,000
    // → 남은 것은 11월(석 달 안) → 청구 대기
    expect(r.state).toBe("청구 대기");
    expect(r.salesName).toBe("이");
    expect(r.projects).toBe(2);
  });
  test("settled customer, long overdue customer; next year only the unpaid one stays as carry", () => {
    const projects = [P({ id: "a", customerId: "c1" }), P({ id: "b", customerId: "c2" })];
    const lines = [
      L({ projectId: "a", kind: "bill", day: "2026-02-01" }),
      L({ projectId: "a", kind: "settle", method: "계좌송금", day: "2026-03-01" }),
      L({ projectId: "b", kind: "bill", day: "2026-02-01" }),
    ];
    const rows = summarizeCustomers({ customers, projects, lines, ledger: [] }, { basis: "issue", from: "2026-01-01", to: "2026-12-31" }, "2026-12-15");
    expect(rows.map((r) => [r.customerName, r.state])).toEqual([
      ["가나", "장기 미수"],
      ["라이언", "정산 완료"],
    ]);
    const none = summarizeCustomers({ customers, projects, lines, ledger: [] }, { basis: "issue", from: "2027-01-01", to: "2027-12-31" }, "2026-12-15");
    // 다음 해: 다 갚은 업체는 숨고, 못 받은 업체는 전기 이월로 남는다.
    expect(none.map((r) => [r.customerName, r.carrySales, r.sales, r.leftBilled])).toEqual([["가나", 1100000, 0, 1100000]]);
  });
});

describe("small helpers", () => {
  test("mostFrequent, customerKey", () => {
    expect(mostFrequent(["이", "김", "이", null, " "])).toBe("이");
    expect(mostFrequent(["나", "가"])).toBe("가");
    expect(mostFrequent([null])).toBeNull();
    expect(customerKey("(주) 라이언 Korea")).toBe(customerKey("라이언korea"));
    expect(customerKey("㈜라이언")).toBe("라이언");
  });
  test("quick ranges and filters (screen)", () => {
    expect(quickRange("thisYear", "2026-12-15")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(quickRange("lastYear", "2026-12-15")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(quickRange("thisMonth", "2026-02-15")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(quickRange("lastMonth", "2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(matchQuick("2026-01-01", "2026-12-31", "2026-12-15")).toBe("thisYear");
    expect(matchQuick("2026-01-01", "2026-12-30", "2026-12-15")).toBeNull();
    const rows = [
      { customerName: "라이언 코리아", state: "정산 완료", salesName: "김" },
      { customerName: "가나", state: "장기 미수", salesName: "이" },
      { customerName: "다라", state: "청구 대기", salesName: null },
    ];
    expect(filterCustomers(rows, "미정산", "customer", "").map((r) => r.customerName)).toEqual(["가나", "다라"]);
    expect(filterCustomers(rows, "정산완료", "customer", "").map((r) => r.customerName)).toEqual(["라이언 코리아"]);
    expect(filterCustomers(rows, "", "customer", "라이언코리아").length).toBe(1);
    expect(filterCustomers(rows, "", "state", "미수").map((r) => r.customerName)).toEqual(["가나"]);
    expect(filterCustomers(rows, "", "sales", "이").map((r) => r.customerName)).toEqual(["가나"]);
    expect(stamp("2026-12-15T01:02:00.000Z")).toBe("2026-12-15 10:02");
  });
});

describe("project form save keeps VAT-incl. amount and who/when (2026-12-15)", () => {
  test("same kind·method·day·amount carries meta, one old line per new line", () => {
    const old = [
      { kind: "settle", method: "계좌송금", day: "2026-12-01", amount: "100000.00", amountVat: "110000.00", createdAt: "2026-12-01T00:00:00Z", createdBy: "fin" },
      { kind: "settle", method: "계좌송금", day: "2026-12-01", amount: "100000.00", amountVat: null, createdAt: "2026-12-02T00:00:00Z", createdBy: "pm" },
      { kind: "bill", method: "세금계산서", day: null, amount: null, amountVat: null, createdAt: "2026-11-01T00:00:00Z", createdBy: "sales" },
    ];
    const metas = carryOverMeta(old, [
      { kind: "bill", method: "세금계산서", day: null, amount: null },
      { kind: "settle", method: "계좌송금", day: "2026-12-01", amount: "100000" },
      { kind: "settle", method: "계좌송금", day: "2026-12-01", amount: "100000" },
      { kind: "settle", method: "계좌송금", day: "2026-12-01", amount: "100000" },
      { kind: "settle", method: "계좌송금", day: "2026-12-01", amount: "90000" },
    ]);
    expect(metas[0]).toEqual({ amountVat: null, createdAt: "2026-11-01T00:00:00Z", createdBy: "sales" });
    expect(metas[1]).toEqual({ amountVat: "110000.00", createdAt: "2026-12-01T00:00:00Z", createdBy: "fin" });
    expect(metas[2]?.createdBy).toBe("pm");
    expect(metas[3]).toBeNull();
    expect(metas[4]).toBeNull();
  });
});

describe("period buttons ‹연› ‹반기› ‹분기› ‹월› (팀장님 2026-12-15)", () => {
  const today = "2026-12-15";
  test("middle = the period today falls in", () => {
    expect(periodRange("year", today)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(periodRange("half", today)).toEqual({ from: "2026-07-01", to: "2026-12-31" });
    expect(periodRange("quarter", today)).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(periodRange("month", today)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
  test("‹ › move from the current 'from' date, across years and February", () => {
    expect(stepPeriod("year", "2026-01-01", -1, today)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(stepPeriod("half", "2026-01-01", -1, today)).toEqual({ from: "2025-07-01", to: "2025-12-31" });
    expect(stepPeriod("quarter", "2026-02-10", -1, today)).toEqual({ from: "2025-10-01", to: "2025-12-31" });
    expect(stepPeriod("month", "2026-03-01", -1, today)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(stepPeriod("month", "2024-01-31", 1, today)).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(stepPeriod("quarter", "2026-12-01", 1, today)).toEqual({ from: "2027-01-01", to: "2027-03-31" });
    // 빈 '부터' 는 오늘에서
    expect(stepPeriod("month", "", -1, today)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });
  test("which button looks pressed", () => {
    expect(matchPeriod("2026-01-01", "2026-12-31")).toBe("year");
    expect(matchPeriod("2026-07-01", "2026-12-31")).toBe("half");
    expect(matchPeriod("2025-10-01", "2025-12-31")).toBe("quarter");
    expect(matchPeriod("2026-02-01", "2026-02-28")).toBe("month");
    expect(matchPeriod("2026-02-01", "2026-03-31")).toBeNull();
    expect(matchPeriod("", "")).toBeNull();
  });
});
