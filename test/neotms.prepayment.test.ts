// SPDX-License-Identifier: MIT
//
// 선결제 (팀장님 2026-11-30, db/018).
//
//   * 소진은 연결 순서대로, 잔액은 0 아래로 가지 않는다 — 넘친 만큼은 부족액(추가 정산).
//   * 생성·수정·삭제는 영업·경영지원부·MICE·IMC·관리자(속성 또는 역할)만. 읽기는 모든 직원.
//   * 메뉴는 PM 유저에게 숨긴다. 연결은 작업·그룹 단위로만 (프로젝트 창에는 없다).
//   * 장부는 화면 표와 xlsx 가 같은 줄을 쓴다.
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import type { PrepaymentDetail } from "../frontend/src/apis/neotms.types";
import { ledgerSheet, ledgerTable } from "../frontend/src/features/prepayments/prepayLedger";
import {
  prepayBalance,
  prepayRate,
  prepayShortNotice,
  prepayState,
  vatOf,
  won,
} from "../frontend/src/features/prepayments/prepayMath";
import { buildXlsx, colName, crc32 } from "../frontend/src/shared/utils/xlsx";
import { mayWritePrepayment as serverMayWrite } from "../lambdas/neotms/nodejs/neotms/prepayments/NeotmsPrepayment";
import { escapeLike } from "../lambdas/neotms/nodejs/neotms/prepayments/NeotmsPrepayment.dbops";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

const detail: PrepaymentDetail = {
  prepayment: {
    id: "1",
    prepayCode: "PRE_000001",
    customerId: "9",
    customerName: "에이피알",
    contactName: "김담당",
    prepayName: "2026 하반기 선결제",
    supplyAmount: "100000.00",
    vatAmount: "10000.00",
    totalAmount: "110000.00",
    paidDay: "2026-11-01",
    payMethod: "세금계산서",
    taxInvoiceDay: "2026-11-02",
    cashReceiptDay: null,
    memo: "메모",
    createdAt: "2026-11-01T00:00:00Z",
    usedAmount: "110000.00",
    overAmount: "33000.00",
    jobCount: 2,
  },
  ledger: [
    { jobId: "11", jobCode: "JOB_1", jobName: "a", projectId: "5", prjCode: "PRJ_1", prjName: "p", linkedAt: "2026-11-02T01:00:00Z",
      supply: "50000.00", vat: "5000.00", total: "55000.00", allocated: "55000.00", shortfall: "0.00", balanceAfter: "55000.00" },
    { jobId: "12", jobCode: "JOB_2", jobName: "b", projectId: "5", prjCode: "PRJ_1", prjName: "p", linkedAt: "2026-11-03T01:00:00Z",
      supply: "80000.00", vat: "8000.00", total: "88000.00", allocated: "55000.00", shortfall: "33000.00", balanceAfter: "0.00" },
  ],
};

describe("prepayment amounts (2026-11-30)", () => {
  test("balance, rate, over-notice, VAT", () => {
    expect(prepayBalance(detail.prepayment)).toBe(0);
    expect(prepayRate(detail.prepayment)).toBe(100);
    expect(prepayRate({ totalAmount: "300", usedAmount: "100" })).toBe(33.3);
    expect(prepayRate({ totalAmount: "0", usedAmount: "0" })).toBe(0);
    expect(prepayShortNotice(300000, 500000)).toBe(
      "선결제 잔액 ₩300,000 < 작업 금액 ₩500,000 — ₩200,000 은(는) 추가 정산이 필요합니다. 연결할까요?",
    );
    expect(prepayShortNotice(300000, 300000)).toBeNull();
    expect(prepayShortNotice(null, 1)).toBeNull();
    expect(vatOf("123455")).toBe("12346");
    expect(vatOf("")).toBe("");
    expect(won("110000.00")).toBe("110,000");
  });

  test("ledger: deposit row, jobs in link order, total row", () => {
    const t = ledgerTable(detail);
    expect(t.rows.map((r) => r.kind)).toEqual(["deposit", "job", "job", "total"]);
    expect(t.rows[0]!.cells[10]).toBe(110000);
    expect(t.rows[2]!.cells.slice(7)).toEqual([88000, 55000, 33000, 0]);
    expect(t.rows[1]!.cells[0]).toBe("2026-11-02");
    expect(t.rows[3]!.cells.slice(5)).toEqual([130000, 13000, 143000, 110000, 33000, 0]);
  });
});

describe("xlsx writer (2026-11-30)", () => {
  test("zip parts, CRC and cells", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(colName(0)).toBe("A");
    expect(colName(26)).toBe("AA");
    const bytes = buildXlsx(ledgerSheet(detail));
    const text = new TextDecoder().decode(bytes);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    for (const part of ["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/styles.xml"]) {
      expect(text).toContain(part);
    }
    expect(text).toContain("선결제 입금");
    expect(text).toContain("<v>88000</v>");
    // 손으로 열어 보고 싶을 때: XLSX_OUT=파일경로 npx jest -t "xlsx writer"
    if (process.env["XLSX_OUT"]) writeFileSync(process.env["XLSX_OUT"], bytes);
  });
});

describe("prepayment permissions (2026-11-30)", () => {
  test("writers: 선결제 세부 권한 '등록·수정·삭제'(db/050) 또는 관리자(속성·역할)", () => {
    const perm = "NEOTMS_PERMISSION_PREPAYMENT_WRITE";
    expect(serverMayWrite({ permissions: new Set([perm]), roleCode: null, isSuperuser: false })).toBe(true);
    expect(serverMayWrite({ permissions: new Set(), roleCode: "NEOTMS_SYSADMIN", isSuperuser: false })).toBe(true);
    expect(serverMayWrite({ permissions: new Set(), roleCode: null, isSuperuser: true })).toBe(true);
    // 예전에는 영업·경영지원부·MICE·IMC 속성이면 됐다 — 이제 속성만으로는 안 된다.
    expect(serverMayWrite({ permissions: new Set(["NEOTMS_PERMISSION_PREPAYMENT_READ"]), roleCode: "SALES_MGR", isSuperuser: false })).toBe(false);
    const p = read("frontend/src/shared/permissions.ts");
    expect(p).toContain("NEOTMS_PERMISSION_PREPAYMENT_WRITE");
    expect(p).toContain("profile?.roleCode === SYSADMIN_ROLE_CODE ||");
  });
  test("menu is gated on the role permission PREPAYMENT_READ (2026-12-10, db/039 — was: hidden from PM users)", () => {
    const p = read("frontend/src/shared/permissions.ts");
    expect(p).toMatch(/readPermission: NEOTMS_PERMISSION_PREPAYMENT_READ,\s*path: '\/payment\/prepayments'/);
    // 권한 이름이 스키마의 어휘(ck_sys_role_permission)에 있어야 준다는 것 자체가 가능하다.
    expect(read("db/001_schemas.sql")).toContain("'NEOTMS_PERMISSION_PREPAYMENT_READ'");
  });
  test("search escapes LIKE wildcards", () => {
    expect(escapeLike("50%_a\\")).toBe(String.raw`50\%\_a\\`);
  });
});

describe("prepayment wiring (2026-11-30)", () => {
  test("DB: link time trigger, allocation view, project money-state sync", () => {
    const sql = read("db/001_schemas.sql");
    expect(sql).toContain("CREATE OR REPLACE VIEW prepay_allocation");
    expect(sql).toContain("GREATEST(0, LEAST(o.job_total, o.prepay_total - o.used_before)) AS allocated");
    expect(sql).toContain("BEFORE INSERT OR UPDATE OF prepay_id ON job");
    expect(sql).toContain("'선결제 정산'");
    expect(sql).toContain("'추가 정산 필요'");
  });
  test("server routes and job fields", () => {
    const h = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    expect(h).toContain('{ path: PREPAYMENTS, method: "POST", handler: handleCreatePrepayment, anyStaff: true }');
    const ops = read("lambdas/neotms/nodejs/neotms/jobs/NeotmsJob.dbops.ts");
    expect(ops).toContain('{ column: "prepay_id", kind: "id", read: (i) => i.prepayId }');
    expect(ops).toContain("LEFT JOIN prepay_allocation pa ON pa.job_id = j.id");
  });
  test("job / group form: field, send only when changed, warn on shortfall; no project field", () => {
    const f = read("frontend/src/features/jobs/JobFormModal.tsx");
    expect(f).toContain("<PrepayField value={prepay} onChange={setPrepay}");
    expect(f).toContain("!isEdit || prepayTouched ? { prepayId: prepay?.id ?? null } : {}");
    expect(f).toContain("prepayShortNotice(prepay.balance, Number(amountCents) / 100)");
    expect(read("frontend/src/features/projects/ProjectFormModal.tsx")).not.toContain("prepay");
    expect(read("frontend/src/apis/queries/neotms.mutation.ts")).toContain("neotmsKeys.prepayments,");
  });
  test("project money states keep PO/invoice states separate", () => {
    const c = read("frontend/src/apis/neotms.codes.ts");
    expect(c).toContain("export const PROJECT_MONEY_STATES");
    expect(read("frontend/src/features/payment/PoPaymentView.tsx")).toContain("const MONEY_ALL = [MONEY_STATE_UNPAID, MONEY_STATE_PARTIAL, MONEY_STATE_PAID] as const");
  });
});

describe("선결제 결제 방식 (db/019, 2026-12-01)", () => {
  test("method + two issue dates, method limited to three values", () => {
    const sql = read("db/001_schemas.sql");
    const table = /CREATE TABLE prepayment \([\s\S]*?\n\);/.exec(sql)?.[0] ?? "";
    expect(table).toBeTruthy();
    for (const [c, t] of [["pay_method", "text"], ["tax_invoice_day", "date"], ["cash_receipt_day", "date"]]) {
      expect(table).toMatch(new RegExp(`^  ${c}\\s+${t},`, "m"));
    }
    // NULL 을 허용한 채로 셋만 — 결제 방식을 아직 안 적은 선결제가 있고, 그게 '미정'이다.
    expect(table).toContain("pay_method IN ('세금계산서', '카드결제', '현금영수증')");
    expect(table).toContain("(pay_method IS NULL)");
  });
  test("server reads and writes the three columns; schema accepts only the three methods", () => {
    const m = read("lambdas/neotms/nodejs/neotms/prepayments/NeotmsPrepayment.dbops.ts");
    expect(m).toContain('["payMethod", "pay_method", "text"]');
    expect(m).toContain('["taxInvoiceDay", "tax_invoice_day", "date"]');
    expect(m).toContain('["cashReceiptDay", "cash_receipt_day", "date"]');
    const { PrepaymentCreateSchema } = require("../lambdas/neotms/nodejs/neotms/prepayments/NeotmsPrepayment");
    const v = require("valibot");
    const base = { prepayName: "x", supplyAmount: "1", vatAmount: "0" };
    expect(v.safeParse(PrepaymentCreateSchema, { ...base, payMethod: "카드결제" }).success).toBe(true);
    expect(v.safeParse(PrepaymentCreateSchema, { ...base, payMethod: "계좌이체" }).success).toBe(false);
  });
  test("form shows the matching issue date and keeps only that one; ledger lists it", () => {
    const f = read("frontend/src/features/prepayments/PrepaymentsView.tsx");
    expect(f).toContain('label="세금계산서 발행일"');
    expect(f).toContain('label="현금영수증 발행일"');
    expect(f).toContain("taxInvoiceDay: payMethod === '세금계산서' ? taxInvoiceDay || null : null");
    const info = ledgerTable(detail).info.map(([k]) => k);
    expect(info).toContain("세금계산서 발행일");
    expect(info).not.toContain("현금영수증 발행일");
  });
});

describe("prepayment progress state (2026-12-03)", () => {
  const st = (totalAmount: string, usedAmount: string) => prepayState({ totalAmount, usedAmount });
  test("등록 / 소진 중 / 소진완료 follow the used amount", () => {
    expect(st("100000", "0")).toBe("등록");
    expect(st("100000", "1")).toBe("소진 중");
    expect(st("100000", "99999.5")).toBe("소진 중");
    expect(st("100000", "100000")).toBe("소진완료");
    expect(st("0", "0")).toBe("등록");
  });
  test("list shows the state between 소진율 and 비고, with the PO-style search bar", () => {
    const v = readFileSync(join(__dirname, "../frontend/src/features/prepayments/PrepaymentsView.tsx"), "utf8");
    expect(v.indexOf("<th>소진액 · 소진율</th>")).toBeLessThan(v.indexOf(">진행 상태</th>"));
    expect(v.indexOf(">진행 상태</th>")).toBeLessThan(v.indexOf("<th>비고</th>"));
    expect(v).toContain("className={`${ui.filterBar} ${ui.poSearchBar}`}");
    expect(v).toContain("<DateKindToggle<Kind>");
  });
});
