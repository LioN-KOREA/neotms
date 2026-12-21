// 결제 > 정산 확인 · 정산 내역 일괄 등록 (팀장님 2026-12-07).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { judgeBulk, judgeCoins, parseEntryKey, readEntryFilter, readRange, toEntry, mayDeleteSettlements } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements";
import { isHeaderRow, normalizeAmount, normalizeDay, normalizeMethod, parseClipboard, pasteInto, readGrid, emptyCells, type Cells } from "../frontend/src/features/payment/settlePaste";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

describe("settle paste helpers", () => {
  test("parseClipboard: tabs, CRLF, quoted cells, trailing blank lines", () => {
    expect(parseClipboard("A\t카드\t2026-12-01\t1,000\r\nB\t송금\t12/3\t2000\r\n\r\n")).toEqual([
      ["A", "카드", "2026-12-01", "1,000"],
      ["B", "송금", "12/3", "2000"],
    ]);
    expect(parseClipboard('"a\nb"\tx')).toEqual([["a\nb", "x"]]);
  });

  test("pasteInto fills from the cell and grows rows", () => {
    const grid: Cells[] = [emptyCells()];
    const next = pasteInto(grid, 0, 2, "카드\t2026-12-01\nx\ty\tz\tw");
    expect(next[0]).toEqual(["", "", "카드", "2026-12-01", ""]);
    expect(next[1]).toEqual(["", "", "x", "y", "z"]);
  });

  test("method aliases", () => {
    expect(normalizeMethod("카드")).toBe("카드결제");
    expect(normalizeMethod("법인 카드")).toBe("카드결제");
    expect(normalizeMethod("계좌이체")).toBe("계좌송금");
    expect(normalizeMethod("입금")).toBe("계좌송금");
    expect(normalizeMethod("계좌송금")).toBe("계좌송금");
    expect(normalizeMethod("수표")).toBeNull();
  });

  test("dates", () => {
    expect(normalizeDay("2026-12-07", 2026)).toBe("2026-12-07");
    expect(normalizeDay("2026. 12. 7.", 2026)).toBe("2026-12-07");
    expect(normalizeDay("2026/12/7", 2026)).toBe("2026-12-07");
    expect(normalizeDay("20261207", 2026)).toBe("2026-12-07");
    // 더 많은 모양 (2026-12-08)
    for (const t of ["26.12.7", "26-12-07", "26년 12월 7일", "261207", "12/7/2026", "Dec 7, 2026", "7 Dec 2026", "7-Dec-26", "December 7th, 2026", "2026-12-07T09:30:00", "2026-12-07 14:30", "2026. 12. 7. 오후 2:30", "2026년 12월 7일 (월)", "12월 7일", "12/7", "1207", "2026.12.07(월)"]) {
      expect([t, normalizeDay(t, 2026)]).toEqual([t, "2026-12-07"]);
    }
    expect(normalizeDay("25/12/2026", 2026)).toBe("2026-12-25");
    expect(normalizeDay("2026-02-30", 2026)).toBeNull();
    expect(normalizeDay("12/7", 2027)).toBe("2027-12-07");
    expect(normalizeDay("26.12.07", 2026)).toBe("2026-12-07");
    expect(normalizeDay("2026년 12월 7일", 2026)).toBe("2026-12-07");
    expect(normalizeDay("46363", 2026)).toBe("2026-12-07");
    expect(normalizeDay("2026-02-30", 2026)).toBeNull();
    // mmdd · 요일 붙은 것 (2026-12-07)
    expect(normalizeDay("1207", 2026)).toBe("2026-12-07");
    expect(normalizeDay("12.07", 2026)).toBe("2026-12-07");
    expect(normalizeDay("12/7(월)", 2026)).toBe("2026-12-07");
    expect(normalizeDay("12/07 (Mon)", 2026)).toBe("2026-12-07");
    expect(normalizeDay("2026-12-07(월)", 2026)).toBe("2026-12-07");
    expect(normalizeDay("2026.12.07 월요일", 2026)).toBe("2026-12-07");
    expect(normalizeDay("1207（월）", 2026)).toBe("2026-12-07");
    expect(normalizeDay("20261207 Mon.", 2026)).toBe("2026-12-07");
    expect(normalizeDay("12.7 Tuesday", 2026)).toBe("2026-12-07");
    expect(normalizeDay("2026. 12. 7. (월)", 2026)).toBe("2026-12-07");
    expect(normalizeDay("1332", 2026)).toBeNull();
    expect(normalizeDay("어제", 2026)).toBeNull();
  });

  test("amounts", () => {
    expect(normalizeAmount("1,234,000")).toBe("1234000");
    expect(normalizeAmount("₩1,234,000")).toBe("1234000");
    expect(normalizeAmount("1234000원")).toBe("1234000");
    expect(normalizeAmount("1,234.5")).toBe("1234.5");
    expect(normalizeAmount("abc")).toBeNull();
  });

  test("readGrid skips blanks and header, reports problems", () => {
    const grid: Cells[] = [
      ["PRCODE", "거래처명", "정산 유형", "정산일", "정산액"],
      ["P1", "", "카드", "2026-12-01", "1,000"],
      emptyCells(),
      ["P2", "", "수표", "x", ""],
    ];
    expect(isHeaderRow(grid[0]!)).toBe(true);
    expect(isHeaderRow(["", "거래처명", "", "", ""])).toBe(true);
    const r = readGrid(grid, 2026);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({ line: 2, ok: true, value: { prjCode: "P1", customerName: "", method: "카드결제", day: "2026-12-01", amount: "1000" } });
    expect(r[1]!.ok).toBe(false);
    expect(r[1]!.ok ? "" : r[1]!.problem).toContain("정산 유형 '수표' 모름");
    expect(r[1]!.ok ? "" : r[1]!.problem).toContain("정산액 없음");
  });
});

describe("readGrid without PRCODE (2026-12-15)", () => {
  test("customer name alone is enough, both empty is a problem", () => {
    const r = readGrid(
      [
        ["", "(주)라이언", "송금", "12/1", "110,000"],
        ["", "", "송금", "12/1", "1"],
      ],
      2026,
    );
    expect(r[0]).toEqual({ line: 1, ok: true, value: { prjCode: "", customerName: "(주)라이언", method: "계좌송금", day: "2026-12-01", amount: "110000" } });
    expect(r[1]!.ok ? "" : r[1]!.problem).toContain("PRCODE 나 거래처명 중 하나는 있어야 함");
  });
});

describe("judgeBulk (VAT incl., 2026-12-15)", () => {
  // 공급가 1,000,000 · 세액 100,000 → 남은 정산 잔액(공급가) 1,000,000 = 포함가 1,100,000
  const targets = [
    { id: "1", prjCode: "PRJ-001", prjName: "가", left: 1000000, supply: 1000000, vat: 100000 },
    { id: "2", prjCode: "PRJ-002", prjName: "나", left: 0, supply: 500000, vat: 50000 },
  ];
  const customers = [
    { id: "10", name: "(주)라이언" },
    { id: "11", name: "동명" },
    { id: "12", name: "동명 " },
  ];
  test("projects: VAT-incl amount → supply, accumulates, over / not found / zero", () => {
    const r = judgeBulk(
      [
        { prjCode: "prj-001", amount: "660000" },
        { prjCode: "PRJ-001", amount: "550000" },
        { prjCode: "PRJ-001", amount: "440000" },
        { prjCode: "PRJ-002", amount: "1" },
        { prjCode: "NOPE", amount: "1" },
        { prjCode: "PRJ-001", amount: "0" },
      ],
      targets,
      customers,
    );
    expect(r.map((x) => x.status)).toEqual(["ok", "over", "ok", "over", "notFound", "noAmount"]);
    expect(r[0]!.supply).toBe("600000");
    expect(r[1]!.leftBefore).toBe("440000");
    expect(r[2]!.supply).toBe("400000");
  });
  test("rounding: 1,100,000 incl. pays a 1,000,000 supply balance exactly; 1 won over is clamped", () => {
    const one = [{ id: "1", prjCode: "A", prjName: "a", left: 9091, supply: 9091, vat: 909 }];
    expect(judgeBulk([{ prjCode: "A", amount: "10000" }], one, [])[0]).toMatchObject({ status: "ok", supply: "9091" });
    const clamp = [{ id: "1", prjCode: "A", prjName: "a", left: 9090, supply: 9091, vat: 909 }];
    expect(judgeBulk([{ prjCode: "A", amount: "10000" }], clamp, [])[0]).toMatchObject({ status: "ok", supply: "9090" });
  });
  test("no PRCODE: customer by name (spaces, (주) ignored), ambiguous, unknown, nothing", () => {
    const r = judgeBulk(
      [
        { prjCode: "", customerName: "라이언", amount: "1000" },
        { prjCode: "", customerName: "동명", amount: "1000" },
        { prjCode: "", customerName: "없는곳", amount: "1000" },
        { prjCode: "", customerName: "", amount: "1000" },
      ],
      targets,
      customers,
    );
    expect(r.map((x) => x.status)).toEqual(["ok", "ambiguous", "noCustomer", "noTarget"]);
    expect(r[0]).toMatchObject({ customerId: "10", projectId: null, name: "(주)라이언" });
  });
  test("readers drop junk", () => {
    expect(readRange({ basis: "x", from: "2026-01-01", to: "nope" })).toEqual({ basis: "issue", from: "2026-01-01", to: null });
    expect(readRange({ basis: "start" }).basis).toBe("start");
    expect(readEntryFilter({ type: "계좌송금", q: " a ", from: "bad" })).toEqual({ from: null, to: null, type: "계좌송금", q: "a" });
    // 이월금은 [이월금 등록 내역] 탭으로 옮김 (2026-12-15) — 유형 거르기에 없다.
    expect(readEntryFilter({ type: "이월금" }).type).toBeNull();
    expect(readEntryFilter({ type: "현금" }).type).toBeNull();
    expect(parseEntryKey("b12")).toEqual({ table: "billing", id: "12" });
    expect(parseEntryKey("l7")).toEqual({ table: "ledger", id: "7" });
    expect(parseEntryKey("x7")).toBeNull();
  });
  test("delete: 세부 권한 '삭제'(db/050)와 시스템관리자", () => {
    const who = (roleCode: string | null, perms: string[] = [], isSuperuser = false) =>
      ({ roleCode, isSuperuser, attributes: new Set<string>(), permissions: new Set(perms) }) as never;
    expect(mayDeleteSettlements(who("ROLE_X", ["NEOTMS_PERMISSION_SETTLEMENT_DELETE"]))).toBe(true);
    // 시스템관리자도 지운다 (팀장님 2026-12-15)
    expect(mayDeleteSettlements(who("NEOTMS_SYSADMIN"))).toBe(true);
    expect(mayDeleteSettlements(who(null, [], true))).toBe(true);
    // 역할 이름이 경지부여도 권한이 없으면 못 지운다.
    expect(mayDeleteSettlements(who("SALES_MGR", ["NEOTMS_PERMISSION_SETTLEMENT_READ"]))).toBe(false);
    expect(mayDeleteSettlements(who(null))).toBe(false);
  });
  test("entry: supply-only line shown VAT incl. by the project ratio, whole line = due", () => {
    const base = { key: "b1", created_at: "2026-12-01T00:00:00Z", created_by: "kim", created_name: "김재윤", day: "2026-12-01", customer_id: "10", cus_name: "라", project_id: "5", prj_code: "P", prj_name: "p", type: "계좌송금", supply: 1000, vat: 100, due_supply: 500, memo: null };
    expect(toEntry({ ...base, amount: "200", amount_vat: null }).amount).toBe("220");
    expect(toEntry({ ...base, amount: "200", amount_vat: "221" }).amount).toBe("221");
    expect(toEntry({ ...base, amount: null, amount_vat: null }).amount).toBe("550");
    expect(toEntry({ ...base, amount: "200", amount_vat: null }).createdBy).toBe("김재윤");
  });
});

describe("wiring", () => {
  test("menu, route, endpoints", () => {
    expect(read("frontend/src/shared/permissions.ts")).toContain("path: '/payment/settlements'");
    expect(read("frontend/src/routes.tsx")).toContain("path: 'payment/settlements'");
    const h = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    expect(h).toContain('const SETTLEMENTS = "/api/v0/settlements";');
    expect(h).toContain("path: `${SETTLEMENTS}/bulk`");
    expect(h).toContain("path: `${SETTLEMENTS}/entries/:key`, method: \"DELETE\"");
    expect(h).toContain("path: `${SETTLEMENTS}/carry`, method: \"POST\"");
    const v = read("frontend/src/features/payment/SettlementsView.tsx");
    expect(v).toContain("{ value: 'customers', label: '업체별 정산 내역(국내)' }");
    expect(v).toContain("{ value: 'overseas', label: '업체별 정산 내역(해외)' }");
    expect(v).toContain("{ value: 'carries', label: '이월금 등록 내역' }");
    expect(h).toContain("path: `${SETTLEMENTS}/carries/:id`, method: \"PATCH\"");
    expect(read("db/001_schemas.sql")).toMatch(/CREATE TABLE project_billing \([\s\S]*?amount_fx\s+numeric/);
    expect(v).toContain("{ value: 'entries', label: '정산 등록 내역' }");
    expect(v.indexOf("정산 등록\n")).toBeLessThan(v.indexOf("이월금 설정\n"));
    const m = read("frontend/src/features/payment/SettlementBulkModal.tsx");
    expect(m).toContain('title="정산 등록"');
    expect(m).toContain("'카드결제 or 계좌송금'");
    expect(m).toContain("suggestSettlementCodes(rows)");
    expect(h).toContain("path: `${SETTLEMENTS}/suggest`, method: \"POST\"");
    expect(read("db/001_schemas.sql")).toContain("CREATE TABLE customer_ledger");
  });
});

describe("error text (2026-12-07)", () => {
  test("a plain message string is shown as is", () => {
    const src = read("frontend/src/shared/utils/errors.ts");
    expect(src).toContain("if (typeof error === 'string' && error.trim()) return error");
  });
});

import { dayShow, suggestKey, tidyCell } from "../frontend/src/features/payment/settlePaste";
import { judgeSuggest } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements";

describe("정산 등록 시트 칸 모양·PRCODE 추천 (2026-12-15)", () => {
  it("정산일은 MM/DD(요일), 속으로는 YYYY-MM-DD", () => {
    expect(dayShow("2026-12-07")).toBe("12/07(월)");
    expect(dayShow("2026-12-13")).toBe("12/13(일)");
    expect(tidyCell(3, "1207", 2026)).toBe("2026-12-07");
    expect(tidyCell(3, "Dec 7, 2026", 2026)).toBe("2026-12-07");
    expect(tidyCell(3, "엉터리", 2026)).toBe("엉터리");
  });
  it("정산액은 쉼표 없는 숫자로", () => {
    expect(tidyCell(4, "₩1,234,000원", 2026)).toBe("1234000");
    expect(tidyCell(4, "", 2026)).toBe("");
  });
  it("추천 열쇠는 PRCODE 가 비고 거래처명·정산액이 있을 때만", () => {
    expect(suggestKey(["", "(주)라이온 코리아", "", "", "1,100,000"])).toBe("라이온코리아|1100000");
    expect(suggestKey(["PRJ1", "라이온", "", "", "1000"])).toBeNull();
    expect(suggestKey(["", "라이온", "", "", ""])).toBeNull();
  });
  it("매출액 또는 정산 잔액(부가세 포함)이 맞는 프로젝트를 추천", () => {
    const customers = [{ id: "1", name: "(주)라이온코리아" }, { id: "2", name: "다른회사" }];
    const cands = [
      { id: "p1", customerId: "1", prjCode: "PRJ-A", prjName: "가", left: 1000000, supply: 1000000, vat: 100000 },
      { id: "p2", customerId: "1", prjCode: "PRJ-B", prjName: "나", left: 500000, supply: 1000000, vat: 100000 },
      { id: "p3", customerId: "1", prjCode: "PRJ-C", prjName: "다", left: 300000, supply: 300000, vat: 30000 },
      { id: "p4", customerId: "2", prjCode: "PRJ-D", prjName: "라", left: 1000000, supply: 1000000, vat: 100000 },
    ];
    const [a, b, c] = judgeSuggest(
      [
        { customerName: "라이온 코리아", amount: "1100000" },
        { customerName: "라이온코리아", amount: "550000" },
        { customerName: "없는회사", amount: "1100000" },
      ],
      cands,
      customers,
    );
    expect(a!.picks.map((p) => [p.prjCode, p.by])).toEqual([["PRJ-A", "both"], ["PRJ-B", "sales"]]);
    expect(b!.picks.map((p) => [p.prjCode, p.by])).toEqual([["PRJ-B", "left"]]);
    expect(c!.picks).toEqual([]);
  });
});

import { fillCells, fillTarget } from "../frontend/src/features/payment/settlePaste";

describe("정산 등록 시트 끌어서 복사 (2026-12-15)", () => {
  const g = (): Cells[] => [
    ["", "라이온", "카드", "2026-12-07", "1000"],
    ["", "", "", "", ""],
    ["", "", "", "", ""],
  ];
  it("세로로 같은 값", () => {
    const n = fillCells(g(), { r: 0, c: 1 }, { r: 2, c: 1 });
    expect(n.map((r) => r[1])).toEqual(["라이온", "라이온", "라이온"]);
    expect(n[1]![2]).toBe("");
  });
  it("위로도", () => {
    const base = g();
    base[2]![3] = "2026-12-08";
    expect(fillCells(base, { r: 2, c: 3 }, { r: 0, c: 3 }).map((r) => r[3])).toEqual(["2026-12-08", "2026-12-08", "2026-12-08"]);
  });
  it("범위는 더 많이 움직인 방향 하나", () => {
    expect(fillTarget({ r: 0, c: 1 }, { r: 3, c: 2 })).toEqual({ r: 3, c: 1 });
    expect(fillTarget({ r: 0, c: 1 }, { r: 0, c: 4 })).toEqual({ r: 0, c: 4 });
  });
});


import { fxRates, isForeignCoin, summarizeForeign, toForeignInput } from "../lambdas/neotms/nodejs/neotms/projects/customerSettlementModel";
import { mayEditCarry, toCarry } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements";

describe("해외 업체 외화 정산 (db/045, 2026-12-15)", () => {
  const rates = fxRates(
    [{ id: "9", coin: "USD", rate: 1400 }],
    [
      { id: "p1", customerId: "9", fxSum: 200, fxKsum: 268000 }, // 1,340 원/달러
      { id: "p2", customerId: "9", fxSum: 0, fxKsum: 0 }, // 외화 작업 없음 → 업체 비율
    ],
  );
  it("국내/해외는 업체 통화", () => {
    expect(isForeignCoin("KRW")).toBe(false);
    expect(isForeignCoin(null)).toBe(false);
    expect(isForeignCoin(" ")).toBe(false);
    expect(isForeignCoin("usd")).toBe(true);
  });
  it("환율 = 작업 원화 ÷ 외화, 없으면 업체 비율, 그것도 없으면 fx_rate", () => {
    expect(rates.projectRate.get("p1")).toBe(1340);
    expect(rates.projectRate.get("p2")).toBe(1340);
    expect(fxRates([{ id: "1", coin: "EUR", rate: 1500 }], []).customerRate.get("1")).toBe(1500);
    expect(fxRates([{ id: "1", coin: "EUR", rate: null }], []).customerRate.get("1")).toBeNull();
  });
  const input = {
    customers: [{ id: "9", name: "Acme" }, { id: "1", name: "국내" }],
    projects: [
      { id: "p1", customerId: "9", mgrName: "김", sday: "2026-03-01", eday: "2026-03-10", supply: 268000, vat: 0, prepayCard: 0, prepayTransfer: 0 },
      { id: "k1", customerId: "1", mgrName: "이", sday: "2026-03-01", eday: "2026-03-10", supply: 100000, vat: 10000, prepayCard: 0, prepayTransfer: 0 },
    ],
    lines: [
      { projectId: "p1", kind: "bill" as const, method: "세금계산서", day: "2026-03-10", amount: 268000, amountVat: null },
      { projectId: "p1", kind: "settle" as const, method: "계좌송금", day: "2026-03-20", amount: 134000, amountVat: 134000, amountFx: 100 },
    ],
    ledger: [{ customerId: "9", kind: "carry" as const, method: null, day: "2026-01-01", amountVat: 13400, amountFx: 10 }],
  };
  it("해외 업체만, 금액은 그 통화 — 외화로 넣은 줄은 그대로", () => {
    const fx = toForeignInput(input, rates);
    expect(fx.projects.map((p) => [p.id, p.supply])).toEqual([["p1", 200]]);
    expect(fx.lines[1]).toMatchObject({ amount: 100, amountVat: 100 });
    expect(fx.ledger[0]!.amountVat).toBe(10);
    const [row] = summarizeForeign(input, rates, { basis: "start", from: null, to: null }, "2026-12-15");
    expect(row).toMatchObject({ customerName: "Acme", coin: "USD", sales: 200, billed: 200, transfer: 100, carrySales: 10, leftSales: 110, rateMissing: false });
  });
  it("환율이 없으면 원화 그대로 + rateMissing", () => {
    const none = fxRates([{ id: "9", coin: "USD", rate: null }], []);
    const [row] = summarizeForeign({ ...input, lines: [], ledger: [] }, none, { basis: "start", from: null, to: null }, "2026-12-15");
    expect(row).toMatchObject({ sales: 268000, rateMissing: true });
  });
  it("judgeBulk — 해외 업체 정산액은 그 통화, 원화로 바꿔 판정", () => {
    const t = [{ id: "p1", prjCode: "PRJ-1", prjName: "가", left: 268000, supply: 268000, vat: 0, customerId: "9" }];
    const [a, b, c] = judgeBulk(
      [{ prjCode: "PRJ-1", amount: "150" }, { prjCode: "PRJ-1", amount: "60" }, { customerName: "Acme", amount: "5" }],
      t,
      [{ id: "9", name: "Acme" }],
      rates,
    );
    expect(a).toMatchObject({ status: "ok", coin: "USD", amountKrw: "201000", leftBefore: "200" });
    expect(b).toMatchObject({ status: "over", coin: "USD", leftBefore: "50" });
    expect(c).toMatchObject({ status: "ok", coin: "USD", amountKrw: "6700" });
    const noRate = fxRates([{ id: "9", coin: "USD", rate: null }], []);
    expect(judgeBulk([{ customerName: "Acme", amount: "5" }], [], [{ id: "9", name: "Acme" }], noRate)[0]!.status).toBe("noRate");
  });
  it("이월금 고치기 권한·줄 모양", () => {
    const admin = { roleName: "시스템관리자", roleCode: null, attributes: new Set(), permissions: new Set(), isSuperuser: true } as never;
    const pm = { roleName: "PM", roleCode: null, attributes: new Set(), permissions: new Set(), isSuperuser: false } as never;
    expect(mayEditCarry(pm, "me", "me")).toBe(true);
    expect(mayEditCarry(pm, "other", "me")).toBe(false);
    expect(mayEditCarry(admin, "other", "me")).toBe(true);
    const e = toCarry({ id: 5, created_at: "2026-12-15T01:00:00Z", created_by: "me", day: "2026-12-15", customer_id: 9, cus_name: "Acme", amount_vat: "13400", amount_fx: "10", coin_code: "USD", memo: "m", updated_at: null, created_name: "김" }, () => true);
    expect(e).toMatchObject({ key: "l5", amount: "13400", amountFx: "10", coin: "USD", createdBy: "김", createdById: "me", canEdit: true });
  });
});

describe("통화 칸 (팀장님 2026-12-21) — 업체 통화가 저절로 채워지고 바꿀 수 없다", () => {
  const customers = [
    { id: "1", name: "국내(주)" },
    { id: "2", name: "Global Inc" },
    { id: "3", name: "동명" },
    { id: "4", name: "동명" },
  ];
  const targets = [{ id: "10", prjCode: "PRJ-1", prjName: "p", left: 0, supply: 0, vat: 0, customerId: "2" }];
  const rates = { coinOf: new Map([["2", "USD"]]), customerRate: new Map(), projectRate: new Map() };

  test("judgeCoins: PRCODE 는 프로젝트 고객사, 거래처명은 유일한 업체, 국내는 KRW, 못 찾으면 null", () => {
    const out = judgeCoins(
      [{ prjCode: "prj-1" }, { customerName: "Global Inc" }, { customerName: "국내(주)" }, { customerName: "없는곳" }, { customerName: "동명" }, { prjCode: "NOPE" }],
      targets,
      customers as never,
      rates,
    );
    expect(out.map((r) => r.coin)).toEqual(["USD", "USD", "KRW", null, null, null]);
  });

  test("서버: POST /settlements/coins 가 읽기 전용 경로로 열려 있다", () => {
    const h = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    expect(h).toContain("`${SETTLEMENTS}/coins`");
    expect(read("lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements.ts")).toContain("mayHandleSettlements(caller)");
  });

  test("정산 등록 창: 정산액 오른쪽 잠긴 통화 칸(F) — 입력칸이 아니다", () => {
    const m = read("frontend/src/features/payment/SettlementBulkModal.tsx");
    expect(m).toContain("settlementCoins(");
    expect(m).toContain("sh.coinCell");
    expect(m).toContain("LETTERS[5]");
    expect(m).not.toMatch(/COL\.coin/);
  });

  test("이월금 설정 창: 금액 오른쪽 잠긴 통화 칸(readOnly)", () => {
    const m = read("frontend/src/features/payment/CarryModal.tsx");
    expect(m).toContain("coinLabel");
    expect(m).toMatch(/readOnly/);
  });
});
