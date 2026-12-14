// 품의 기안 — 품의서(지출/예산) 문서 (팀장님 2026-12-14): 기본 글·금액·여러 PO·HTML 이스케이프.
import {
  approvalDefaults,
  approvalNumbers,
  buildApprovalDocumentHtml,
  koreanDate,
  shortDay,
  supplyCents,
  toCents,
  wonText,
  type ApprovalContext,
  type ApprovalPo,
} from "../lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPoApprovalDocument";

const po = (id: string, extra: Partial<ApprovalPo> = {}): ApprovalPo => ({
  poId: id,
  poCode: `PO_${id}`,
  jobId: "7",
  jobName: "한-베 컨퍼런스",
  subtask: "케이터링",
  name: "점심 도시락",
  day: "2026-12-07",
  vendor: "신라호텔",
  pay: "법인카드",
  amountIncl: "110000.00",
  tax: "10",
  priceSum: "100000.00",
  ...extra,
});
const ctx: ApprovalContext = { corpName: "㈜워드캣", customerName: "서울시청", today: "2026-12-05", budget: "50000000.00", cumulative: "12345678.00" };

describe("품의서 날짜·금액 모양", () => {
  it("날짜", () => {
    expect(koreanDate("2026-12-05")).toBe("2026년 12월 5일");
    expect(shortDay("2026-12-07")).toBe("26.12.07.(월)");
    expect(shortDay("")).toBe("");
  });
  it("금액·공급가 (부가세 공제는 공제 후 금액, 3.3%·미공제는 지출금액 그대로)", () => {
    expect(toCents("1234.5")).toBe(123450n);
    expect(wonText(123456789n)).toBe("1,234,568");
    expect(supplyCents(po("1"))).toBe(10_000_000n);
    expect(supplyCents(po("1", { tax: "3.3", priceSum: "96700.00", amountIncl: "100000.00" }))).toBe(10_000_000n);
    expect(supplyCents(po("1", { tax: "0", amountIncl: "50000" }))).toBe(5_000_000n);
  });
});

describe("품의서 기본 글", () => {
  it("한 건 — [법인] 고객사_작업명_지출내역, 과업명, 사용 목적 = 소분류_지출내역", () => {
    const d = approvalDefaults([po("1")], ctx);
    expect(d.title).toBe("[㈜워드캣] 서울시청_한-베 컨퍼런스_점심 도시락");
    expect(d.task).toBe("한-베 컨퍼런스");
    expect(d.purpose).toBe("케이터링_점심 도시락");
    expect(d.rows).toEqual([{ poId: "1", date: "26.12.07.(월)", vendor: "신라호텔", pay: "법인카드" }]);
    expect(d.attachments).toEqual(["주문내역"]);
  });
  it("여러 건 — 첫 PO 기준 + ' 외', 표는 PO 마다 한 줄, 사용 금액 = 고른 PO 합계", () => {
    const list = [po("1"), po("2", { jobName: "다른 작업", amountIncl: "33000", tax: "0", priceSum: "33000" })];
    const d = approvalDefaults(list, ctx);
    expect(d.title).toBe("[㈜워드캣] 서울시청_한-베 컨퍼런스_점심 도시락 외");
    expect(d.task).toBe("한-베 컨퍼런스 외");
    expect(d.purpose).toBe("케이터링_점심 도시락 외");
    expect(d.rows).toHaveLength(2);
    const n = approvalNumbers(list, ctx);
    expect(n.amounts).toEqual({ "1": "110,000", "2": "33,000" });
    expect([n.budget, n.used, n.cumulative, n.remain]).toEqual(["50,000,000", "133,000", "12,345,678", "37,654,322"]);
  });
});

describe("품의서 HTML", () => {
  it("글은 사람이 고친 것, 금액은 서버 값 — 모든 글은 이스케이프", () => {
    const list = [po("1")];
    const html = buildApprovalDocumentHtml(
      "제목 <b>",
      "2026-12-05",
      list,
      { task: "과업 & 명", purpose: "목적", rows: [{ poId: "1", date: "26.12.07.(월)", vendor: "<script>", pay: "카드" }], attachments: ["주문내역", " ", "영수증"] },
      approvalNumbers(list, ctx),
    );
    expect(html).toContain("제목 &lt;b&gt;");
    expect(html).toContain("2026년 12월 5일");
    expect(html).toContain("과업 &amp; 명");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("110,000");
    expect(html).toContain("37,654,322");
    expect(html).toContain("- 주문내역");
    expect(html).toContain("- 영수증");
    expect(html.match(/VAT 별도/g)).toHaveLength(4);
    expect(html).toContain("1. 품의 요청 내역");
    expect(html).toContain("2. 예산 현황");
    expect(html).toContain("3. 첨부파일");
    expect(html).not.toMatch(/font-weight: bold;[^>]*>비고</); // 비고를 안 쓰면 굵은 제목째 없음
  });

  it("비고 — 굵은 제목 다음 줄부터 글, 표와 예산 현황 사이", () => {
    const list = [po("1")];
    const html = buildApprovalDocumentHtml(
      "제목",
      "2026-12-05",
      list,
      { task: "과업", purpose: "목적", rows: [], remark: "\n첫 줄 <i>\n둘째 줄\n\n", attachments: [] },
      approvalNumbers(list, ctx),
    );
    const at = html.search(/font-weight: bold;[^>]*>비고</);
    expect(at).toBeGreaterThan(html.indexOf("결제방법"));
    expect(at).toBeLessThan(html.indexOf("2. 예산 현황"));
    expect(html).toContain('font-weight: bold; ');
    expect(html).toContain("첫 줄 &lt;i&gt;");
    expect(html.indexOf("첫 줄")).toBeLessThan(html.indexOf("둘째 줄"));
    expect(html.indexOf("첫 줄")).toBeGreaterThan(at);
  });
});

describe("품의 진행 칸 표시 (지출상세내역 M열)", () => {
  it("서버가 적는 열쇠·값이 시트가 읽는 모양과 같다", async () => {
    const { approvalCellKey, APPROVAL_DONE_VALUE } = await import("../lambdas/neotms/nodejs/neotms/hiworks/NeotmsApprovalDocument");
    const { spendFmtRow } = await import("../frontend/src/features/imcsheet/imcGridModel");
    const { readExt } = await import("../frontend/src/features/imcsheet/imcSheetCalc");
    expect(approvalCellKey("42")).toBe(`${spendFmtRow({ po: { id: "42" } } as never)}:ext`);
    expect(readExt(APPROVAL_DONE_VALUE).approval).toBe("완료");
  });
});
