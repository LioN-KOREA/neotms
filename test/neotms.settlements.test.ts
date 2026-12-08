// 결제 > 정산 확인 · 정산 내역 일괄 등록 (팀장님 2026-12-07).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { judgeBulk, readSettlementFilter } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements";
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
    const next = pasteInto(grid, 0, 1, "카드\t2026-12-01\nx\ty\tz\tw");
    expect(next[0]).toEqual(["", "카드", "2026-12-01", ""]);
    expect(next[1]).toEqual(["", "x", "y", "z"]);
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
      ["PRCODE", "정산 유형", "정산일", "정산액"],
      ["P1", "카드", "2026-12-01", "1,000"],
      emptyCells(),
      ["P2", "수표", "x", ""],
    ];
    expect(isHeaderRow(grid[0]!)).toBe(true);
    const r = readGrid(grid, 2026);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({ line: 2, ok: true, value: { prjCode: "P1", method: "카드결제", day: "2026-12-01", amount: "1000" } });
    expect(r[1]!.ok).toBe(false);
    expect(r[1]!.ok ? "" : r[1]!.problem).toContain("정산 유형 '수표' 모름");
    expect(r[1]!.ok ? "" : r[1]!.problem).toContain("정산액 없음");
  });
});

describe("judgeBulk", () => {
  const targets = [
    { id: "1", prjCode: "PRJ-001", prjName: "가", left: 1000 },
    { id: "2", prjCode: "PRJ-002", prjName: "나", left: 0 },
  ];
  test("accumulates per project, flags over / not found / zero", () => {
    const r = judgeBulk(
      [
        { prjCode: "prj-001", amount: "600" },
        { prjCode: "PRJ-001", amount: "500" },
        { prjCode: "PRJ-001", amount: "400" },
        { prjCode: "PRJ-002", amount: "1" },
        { prjCode: "NOPE", amount: "1" },
        { prjCode: "PRJ-001", amount: "0" },
      ],
      targets,
    );
    expect(r.map((x) => x.status)).toEqual(["ok", "over", "ok", "over", "notFound", "noAmount"]);
    expect(r[1]!.leftBefore).toBe("400");
  });

  test("filter reader drops junk", () => {
    expect(readSettlementFilter({ from: "2026-12-01", to: "x", method: "현금영수증", settle: "미정산", q: " a " })).toEqual({
      from: "2026-12-01",
      to: null,
      method: null,
      settle: "미정산",
      q: "a",
    });
  });
});

describe("wiring", () => {
  test("menu, route, endpoints", () => {
    expect(read("frontend/src/shared/permissions.ts")).toContain("path: '/payment/settlements'");
    expect(read("frontend/src/routes.tsx")).toContain("path: 'payment/settlements'");
    const h = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    expect(h).toContain('const SETTLEMENTS = "/api/v0/settlements";');
    expect(h).toContain("path: `${SETTLEMENTS}/bulk`");
    expect(read("lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements.ts")).toContain("b.method IN ('세금계산서', '나라빌')");
  });
});

describe("error text (2026-12-07)", () => {
  test("a plain message string is shown as is", () => {
    const src = read("frontend/src/shared/utils/errors.ts");
    expect(src).toContain("if (typeof error === 'string' && error.trim()) return error");
  });
});
