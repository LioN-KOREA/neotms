// 인보이스 확인·제출 (팀장님 2026-12-07, db/029) — PO 번호·금액 읽기, 메일 양식, 서버 규칙.
// 양식별 줄은 'TMS 개발용 샘플' 9개 파일에서 실제로 읽힌 글자 그대로다 (PDF 글자·엑셀 행·스캔본 OCR).
import { readFileSync } from "node:fs";
import path from "node:path";
import { amountsIn, joinSplitAmounts, parseAmount, parseInvoiceLines } from "../frontend/src/features/invoices/invoiceParse";
import { invoiceMailBody, invoiceMailSubject, invoiceMonth, vendorOf } from "../frontend/src/features/invoices/invoiceMail";
import { cellText, pdfLines } from "../frontend/src/features/invoices/invoiceText";
import {
  candidateCodes,
  composeInvoiceMail,
  invoiceMonth as serverMonth,
  mayConfirmLine,
  mayView,
  readyToSubmit,
} from "../lambdas/neotms/nodejs/neotms/invoicesubmit/NeotmsInvoiceSubmission";

const SAMPLES: Record<string, { lines: string[]; expect: [string, number][]; total: number | null; currency: string }> = {
  CCJK: {
    lines: [
      "CCJK CO., Ltd.",
      "Invoice INV_2026031045",
      "IssueDate: 2026-03-30 DueDate: 2026-05-14",
      "PO No. REF NO. Category Quantity Unit Price Dis. Sub Total",
      "LPO_141828 20260305996 English (US) Malay 2026-03-30 2123.0000 0.0400 0.0000 84.92",
      "Currency USD",
      "Price Excluding Tax 84.9200",
      "VAT Fee 0.0000",
      "Tax-included amount 84.92",
      "Bank Code: 016",
      "Account No: 002162215",
    ],
    expect: [["LPO_141828", 84.92]],
    total: 84.92,
    currency: "USD",
  },
  Europelocalize: {
    lines: [
      "Invoice #: 4693",
      "Description PO number Count Unit Rate Amount Currency",
      "English Arabic LPO_141791 2595 word 0.08 $ 207.60 USD",
      "$ - USD",
      "Total $ 207.60 USD",
      "IBAN Number: PL 66 1030 0019 0108 4006 0113 3378",
    ],
    expect: [["LPO_141791", 207.6]],
    total: 207.6,
    currency: "USD",
  },
  "KWS Media": {
    lines: [
      "Rechnungdatum 04.04.2025",
      "Rechnungsnummer 234",
      "Währungstyp der Rechnung USD",
      "AUFTRAG NR. SERVICE LANGUAGE MIN/EUR MIN MwSt GESAMT",
      "LPO_127662 Translation Englisch -> Portugiesisch 485,745 1 485,75",
      "Nettobetrag 485,75",
      "zzgl. Umsatzsteuer 19%",
      "Rechnungsbetrag USD 485,75",
    ],
    expect: [["LPO_127662", 485.75]],
    total: 485.75,
    currency: "USD",
  },
  Lionat: {
    lines: [
      "Invoice To Lion-Korea | E-mail:Carrie.luo@lionat.com",
      "Issue Date | 01-06-2024",
      "LPO_118459_[거래처]Lionat | Yejin | Traditional Chinese | 11.232",
      "USD | 11.232",
      "ACCOUNT NO.： 1901004019200096393",
    ],
    expect: [["LPO_118459", 11.232]],
    total: null,
    currency: "USD",
  },
  Localizera: {
    lines: [
      "Invoice # 2194",
      "Tax number: PL1133077976",
      "Account Number (USD): 0601144122",
      "Total",
      "PO Number Service Source Language Target Langugae Count Unit Rate",
      "LPO_145764 Translation English Swedish 1528 Word 0.1 $ 1 52.80",
      "LPO_145319 Translation English Swedish 15096 Word 0.05 $ 7 54.80",
      "Total $ 907.60",
    ],
    expect: [
      ["LPO_145764", 152.8],
      ["LPO_145319", 754.8],
    ],
    total: 907.6,
    currency: "USD",
  },
  PTSGI: {
    // 스캔본 — OCR 이 읽는 모양. PO 는 머리 부분, 금액은 표와 Total.
    lines: [
      "Invoice",
      "To : LioNKOREA Customer Project No : LPO_118789",
      "TEL : +82261237880 FAX : +8228618440",
      "Date : 2025-12-19 PTSGI Project No : FF9067473",
      "Files Name Language Total Notes",
      "ABN_건강 식품 조사_설문지 English --> Chinese USD 43.08",
      "Total : USD 43.08",
      "Account Number : 19100800048689",
    ],
    expect: [["LPO_118789", 43.08]],
    total: 43.08,
    currency: "USD",
  },
  SEAtongue: {
    lines: [
      "Bill To: LioNKOREA Issue Date: 3/11/2026",
      "Address: 508, 68, Digital-ro 9-gil, Geumcheon-gu, Seoul, Republic of Korea Invoice No: ST31222",
      "PO No. Job Title Language Count Unit Price Amount",
      "English -> Malay (Latin,",
      "LPO_141372 Translation 6775 Word 0.06 406.5",
      "Malaysia)",
      "TOTAL 406.50 USD",
      "USD Account: 8310513953",
    ],
    expect: [["LPO_141372", 406.5]],
    total: 406.5,
    currency: "USD",
  },
  SINOVANTAGE: {
    lines: [
      "INVOICE",
      "No: 20260320",
      "No Project Number Language PM (LioNKOREA) Date Quantity Unit price Amount",
      "1 LPO_141509 Eng > FIN Jaeyoon 3/9/2026 1 5,201 0.091 $1,383.291",
      "Total $ 1 ,383.291",
      "Bank account number: 741-663058-838",
    ],
    expect: [["LPO_141509", 1383.291]],
    total: 1383.291,
    currency: "USD",
  },
  Taijia: {
    lines: [
      "INVOICE",
      "Invoice no. 2611D029",
      "No. | Description | Assigned by | PO No. | Words | Price USD/word | AMOUNT, USD",
      `1 | JPN > CHI(HK) | Yejin Lee | LPO_150309 | 1803 | 0.045 | ${cellText(81.13499999999999)}`,
      "2 | KOR > CHI(HK) | Yejin Lee | LPO_150726 | 92 | 0.07 | 6.44",
      "Total | USD 87.58",
      "A/C NO: 207831772430",
    ],
    expect: [
      ["LPO_150309", 81.135],
      ["LPO_150726", 6.44],
    ],
    total: 87.58,
    currency: "USD",
  },
};

describe("인보이스 PO 번호·금액 읽기 (샘플 9개)", () => {
  for (const [name, s] of Object.entries(SAMPLES)) {
    test(name, () => {
      const r = parseInvoiceLines(s.lines);
      expect(r.items.map((i) => [i.code, i.amount])).toEqual(s.expect);
      expect(r.total).toBe(s.total);
      expect(r.currency).toBe(s.currency);
      // 합계와 줄 합이 맞으므로 경고가 없다 (Taijia 는 반올림 0.005 차이).
      expect(r.warnings).toEqual([]);
    });
  }

  test("PTSGI: 같은 줄에 금액이 없고 PO 가 하나면 합계 금액", () => {
    const r = parseInvoiceLines(SAMPLES["PTSGI"]!.lines);
    expect(r.items[0]?.fromTotal).toBe(true);
  });

  test("숫자 읽기 — 천 단위·독일식 소수·띄어 읽힌 금액·날짜 제외", () => {
    expect(parseAmount("1,383.291")).toBe(1383.291);
    expect(parseAmount("485,75")).toBe(485.75);
    expect(parseAmount("5,201")).toBe(5201);
    expect(parseAmount("1.234,56")).toBe(1234.56);
    expect(parseAmount("$207.60")).toBe(207.6);
    expect(parseAmount("2026-03-30")).toBeNull();
    expect(joinSplitAmounts("Word 0.1 $ 1 52.80")).toBe("Word 0.1 $152.80");
    expect(amountsIn("3/9/2026 1 19% 0.091 $1,383.291")).toEqual([1, 0.091, 1383.291]);
  });

  test("OCR 이 흔히 틀리는 번호 모양과 번호만 6자리", () => {
    const r = parseInvoiceLines(["LP0_141828 Translation 12.5", "WPO-150001 Review 3.00", "jpo 150002 DTP 4", "Total 19.5"]);
    expect(r.items.map((i) => i.code)).toEqual(["LPO_141828", "WPO_150001", "JPO_150002"]);
    // 앞 글자가 없는 6자리 — 계좌·전화·날짜 줄은 빼고, 금액은 같은 줄 끝.
    const bare = parseInvoiceLines(["Account No: 123456", "Tel 02-123456", "141828 Translation 1,000 words 80.00", "Date 2026.03.30", "Total 80.00"]);
    expect(bare.items.map((i) => [i.code, i.prefixed, i.amount])).toEqual([["141828", false, 80]]);
  });

  test("못 읽은 금액·합계 불일치는 경고", () => {
    const r = parseInvoiceLines(["LPO_100001 Translation", "LPO_100002 Review 10.00", "Total 50.00"]);
    expect(r.warnings.join(" ")).toContain("LPO_100001");
    const m = parseInvoiceLines(["LPO_100001 a 10.00", "LPO_100002 b 10.00", "Total 50.00"]);
    expect(m.warnings.join(" ")).toContain("다릅니다");
  });

  test("PDF 글자 → 줄 (같은 높이는 한 줄, 왼쪽부터)", () => {
    const item = (str: string, x: number, y: number) => ({ str, transform: [1, 0, 0, 10, x, y], width: 10, height: 10 });
    expect(pdfLines([item("207.60", 300, 100), item("LPO_141791", 50, 101), item("Total", 50, 80), item("$ 207.60", 300, 80)])).toEqual([
      "LPO_141791 207.60",
      "Total $ 207.60",
    ]);
  });
});

describe("인보이스 제출 메일·서버 규칙", () => {
  test("0월 — 1~10일이면 전월, 그 뒤면 이번 달 (한국 시각)", () => {
    expect(invoiceMonth(new Date("2026-12-10T05:00:00Z"))).toBe(11);
    expect(invoiceMonth(new Date("2026-12-11T05:00:00Z"))).toBe(12);
    expect(invoiceMonth(new Date("2026-01-05T05:00:00Z"))).toBe(12);
    // 한국 시각으로 11일 0시 30분 (UTC 10일 15:30) 은 이번 달.
    expect(invoiceMonth(new Date("2026-12-10T15:30:00Z"))).toBe(12);
    expect(serverMonth(new Date("2026-12-10T15:30:00Z"))).toBe(12);
  });

  test("제목·본문 양식", () => {
    const now = new Date("2026-12-07T03:00:00Z");
    expect(invoiceMailSubject("KWS Media", now)).toBe("11월 KWS Media 인보이스 전달드립니다.");
    const body = invoiceMailBody("KWS Media", { name: "김재윤", position: "팀장" }, now, "<table>SIG</table>");
    expect(body).toContain("안녕하세요, 김재윤 팀장입니다.");
    expect(body).toContain("11월 KWS Media 인보이스 전달드립니다.");
    expect(body).toContain("내역 이상 없으며, 지급 진행 부탁드리겠습니다.");
    expect(body).toContain("- 김재윤 드림");
    expect(body.endsWith("<table>SIG</table></div>")).toBe(true);
    expect(vendorOf("[거래처] KWS Media")).toBe("KWS Media");
    expect(composeInvoiceMail("CCJK", "김재윤", now).subject).toBe("11월 CCJK 인보이스 전달드립니다.");
  });

  test("번호 → 찾아볼 PO 코드", () => {
    expect(candidateCodes("LPO_141828")).toEqual(["LPO_141828"]);
    expect(candidateCodes("lp0-141828")).toEqual(["LPO_141828"]);
    expect(candidateCodes("141828")).toEqual(["LPO_141828", "WPO_141828", "JPO_141828"]);
    expect(candidateCodes("INV_2026031045")).toEqual([]);
  });

  test("확인·제출·보기 권한", () => {
    const who = (staffId: string, extra: Partial<{ roleCode: string; attributes: Set<string> }> = {}) => ({
      staffId,
      roleCode: extra.roleCode ?? "PM",
      attributes: extra.attributes ?? new Set<string>(),
      isSuperuser: false,
    });
    const row = { submittedBy: "1", state: "작성중", lines: [{ pmId: "2", requestedTo: null }] } as never;
    expect(mayConfirmLine(who("1"), { submittedBy: "1" }, { pmId: "2", requestedTo: null })).toBe(true); // 올린 사람
    expect(mayConfirmLine(who("2"), { submittedBy: "1" }, { pmId: "2", requestedTo: null })).toBe(true); // PO 의 PM
    expect(mayConfirmLine(who("3"), { submittedBy: "1" }, { pmId: "2", requestedTo: "3" })).toBe(true); // 요청 받은 사람
    expect(mayConfirmLine(who("4"), { submittedBy: "1" }, { pmId: "2", requestedTo: "3" })).toBe(false);
    expect(mayView(who("2"), row)).toBe(true);
    expect(mayView(who("9"), row)).toBe(false);
    expect(readyToSubmit([])).toBe(false);
    expect(readyToSubmit([{ confirmState: "확인" }, { confirmState: "확인요청" }])).toBe(false);
    expect(readyToSubmit([{ confirmState: "확인" }])).toBe(true);
  });

  test("메뉴·경로·DB·화면 연결", () => {
    const root = path.join(__dirname, "..");
    const read = (p: string) => readFileSync(path.join(root, p), "utf8");
    expect(read("frontend/src/shared/permissions.ts")).toContain("label: '인보이스 확인·제출'");
    expect(read("frontend/src/shared/permissions.ts")).toContain("label: '청구 요청'");
    expect(read("frontend/src/routes.tsx")).toContain("path: 'invoice-submissions'");
    for (const k of ["'invoice_check'", "'invoice_submit'", "'invoice_return'", "'invoice_paid'"]) expect(read("db/001_schemas.sql")).toContain(k);
    const handler = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    for (const p of ["`${INVOICE_SUBMISSIONS}/match`", "`${INVOICE_SUBMISSIONS}/uploads`", "`${INVOICE_SUBMISSIONS}/:id/file`"]) expect(handler).toContain(p);
    const card = read("frontend/src/features/invoices/InvoiceSubmissionCard.tsx");
    // 제출·메일송부 | 제출 | 취소 순서
    expect(card.indexOf("제출·메일송부\n")).toBeLessThan(card.indexOf("              제출\n"));
    const fin = read("frontend/src/features/payment/SubmittedInvoicesCard.tsx");
    for (const w of ["전체지급", "일부지급", "지급보류", "취소"]) expect(fin).toContain(w);
    // 청구·정산 탭: [확인] 이 [+ 줄 추가] 앞 (팀장님 2026-12-07)
    const tab = read("frontend/src/features/projects/ProjectBillingTab.tsx");
    expect(tab.indexOf("            확인\n")).toBeLessThan(tab.indexOf("+ {word} 줄 추가"));
  });
});
