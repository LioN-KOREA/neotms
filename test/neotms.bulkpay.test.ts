// 제출된 인보이스 지급 처리 (팀장님 2026-12-10) — 청구 요청 발행 처리와 같은 방식.
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  bulkPayRows,
  invoiceTotal,
  normalizePayAmount,
  PAY_COL,
  payActionOf,
  poText,
  readBulkPay,
  readPayAmount,
  type BulkPayInvoice,
} from "../frontend/src/features/payment/bulkPayModel";

const inv = (id: string, total: string | null, lines: [string, string | null][], currency: string | null = "KRW"): BulkPayInvoice => ({
  id,
  submittedName: "홍길동",
  currency,
  total,
  lines: lines.map(([poCode, amount]) => ({ poCode, amount })),
});

describe("bulk pay sheet", () => {
  it("builds rows: 제출자 · PO · 인보이스 금액 · 지급액(전체 금액) · 지급일", () => {
    const [r] = bulkPayRows([inv("1", "1500000", [["PO-1", "500000"], ["PO-2", "1000000"], ["PO-3", null]])], "2026-12-10");
    expect(r!.cells).toEqual(["홍길동", "PO-1, PO-2 외 1건", "1,500,000 KRW", "1,500,000", "2026-12-10"]);
  });

  it("falls back to the PO line sum when the invoice has no total (as the server does)", () => {
    expect(invoiceTotal(inv("1", null, [["A", "100.5"], ["B", "200.25"]]))).toBe(300.75);
    expect(poText(inv("1", null, [["A", null]]))).toBe("A");
  });

  it("full amount → 전체지급, smaller → 일부지급, larger or zero → error", () => {
    const [r] = bulkPayRows([inv("1", "1000", [["A", "1000"]])], "2026-12-10");
    expect(payActionOf(r!)).toEqual({ action: "pay", day: "2026-12-10" });
    const part = { ...r!, cells: r!.cells.map((c, i) => (i === PAY_COL.amount ? "400" : c)) };
    expect(payActionOf(part)).toEqual({ action: "partial", day: "2026-12-10", amount: "400" });
    const over = { ...r!, cells: r!.cells.map((c, i) => (i === PAY_COL.amount ? "1,001" : c)) };
    expect(payActionOf(over)).toBe("지급액이 인보이스 금액보다 큽니다");
    const zero = { ...r!, cells: r!.cells.map((c, i) => (i === PAY_COL.amount ? "0" : c)) };
    expect(typeof payActionOf(zero)).toBe("string");
  });

  it("reads amounts with commas and currency marks, and keeps junk as typed", () => {
    expect(readPayAmount("1,234.50")).toBe(1234.5);
    expect(readPayAmount("₩ 1,000")).toBe(1000);
    expect(readPayAmount("USD 12.3")).toBe(12.3);
    expect(readPayAmount("abc")).toBeNull();
    expect(normalizePayAmount("1234567")).toBe("1,234,567");
    expect(normalizePayAmount("1500.00")).toBe("1,500");
    expect(normalizePayAmount("abc")).toBe("abc");
  });

  it("marks bad rows and counts 일부지급 and rows with their own day", () => {
    const rows = bulkPayRows([inv("1", "100", [["A", "100"]]), inv("2", "100", [["B", "100"]]), inv("3", "100", [["C", "100"]])], "2026-12-10");
    rows[1]!.cells[PAY_COL.amount] = "50";
    rows[2]!.cells[PAY_COL.day] = "어제";
    const read = readBulkPay(rows);
    expect([...read.bad.keys()]).toEqual([2]);
    expect(read.partial).toBe(1);
    expect(read.custom).toBe(0);
  });

  it("puts the 선택 column and the [지급 처리] button on the submitted invoices card", () => {
    const card = readFileSync(path.join(__dirname, "../frontend/src/features/payment/SubmittedInvoicesCard.tsx"), "utf8");
    expect(card).toContain("<BulkPayModal");
    expect(card).toContain("지급 처리{pickedRows.length");
    expect(card).not.toContain("colSpan={9}");
  });
});
