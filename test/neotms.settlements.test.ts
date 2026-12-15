// 결제 > 정산 확인 · 정산 내역 일괄 등록 (팀장님 2026-12-07).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { judgeBulk, parseEntryKey, readEntryFilter, readRange, toEntry, mayDeleteSettlements } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements";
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
    expect(readEntryFilter({ type: "이월금", q: " a ", from: "bad" })).toEqual({ from: null, to: null, type: "이월금", q: "a" });
    expect(readEntryFilter({ type: "현금" }).type).toBeNull();
    expect(parseEntryKey("b12")).toEqual({ table: "billing", id: "12" });
    expect(parseEntryKey("l7")).toEqual({ table: "ledger", id: "7" });
    expect(parseEntryKey("x7")).toBeNull();
  });
  test("delete: 경영지원부 role only", () => {
    const who = (roleName: string | null, roleCode: string | null = null, isSuperuser = false) =>
      ({ roleName, roleCode, isSuperuser, attributes: new Set<string>() }) as never;
    expect(mayDeleteSettlements(who("경지부"))).toBe(true);
    expect(mayDeleteSettlements(who("경영지원부"))).toBe(true);
    // 시스템관리자도 지운다 (팀장님 2026-12-15)
    expect(mayDeleteSettlements(who("시스템관리자", "NEOTMS_SYSADMIN"))).toBe(true);
    expect(mayDeleteSettlements(who(null, null, true))).toBe(true);
    expect(mayDeleteSettlements(who("영업담당", "SALES_MGR"))).toBe(false);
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
    expect(v).toContain("{ value: 'customers', label: '업체별 정산 내역' }");
    expect(v).toContain("{ value: 'entries', label: '정산 등록 내역' }");
    expect(v.indexOf("정산 등록\n")).toBeLessThan(v.indexOf("이월금 설정\n"));
    const m = read("frontend/src/features/payment/SettlementBulkModal.tsx");
    expect(m).toContain('title="정산 등록"');
    expect(m).toContain("'카드결제 or 계좌송금'");
    expect(m).toContain("suggestSettlementCodes(rows)");
    expect(h).toContain("path: `${SETTLEMENTS}/suggest`, method: \"POST\"");
    expect(read("db/044_customer_ledger.sql")).toContain("CREATE TABLE IF NOT EXISTS customer_ledger");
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
