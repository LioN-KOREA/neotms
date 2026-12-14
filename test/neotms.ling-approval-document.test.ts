// 언어 및 통번역 PO 품의서 (하이웍스 양식 1431, 팀장님 2026-12-14): 제목·지급 비용(VAT 포함)·문서 본문.
import {
  buildLingApprovalHtml,
  lingAmountText,
  lingDefaults,
  lingTitle,
  type LingApprovalFacts,
} from "../lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsLingApprovalDocument";

const facts: LingApprovalFacts = {
  customerName: "서울시청",
  worker: "홍길동",
  due: "2026-11-10",
  projectCode: "PRJ_000123",
  priceKsum: "100000.00",
};

describe("언어 PO 품의서", () => {
  it("기본 글은 공증·법무법인강남 공증, 첨부 없음", () => {
    expect(lingDefaults()).toEqual({ subject: "공증", background: "법무법인강남 공증", attachments: [] });
  });

  it("제목 = 고객사명 품의 항목 비용 지급 요청 건 (작업자명)", () => {
    expect(lingTitle(facts, "공증")).toBe("서울시청 공증 비용 지급 요청 건 (홍길동)");
    expect(lingTitle({ customerName: "", worker: "" }, "")).toBe("비용 지급 요청 건");
  });

  it("지급 비용 = 합계 + 부가세 10% (원 미만 반올림)", () => {
    expect(lingAmountText("100000")).toBe("110,000");
    expect(lingAmountText("9091")).toBe("10,000");
    expect(lingAmountText("12345")).toBe("13,580"); // 1,234.5 → 1,235
    expect(lingAmountText(null)).toBe("0");
  });

  it("본문: 납기일·배경·프로젝트 코드·지급 대상·비용·첨부·맺음말", () => {
    const html = buildLingApprovalHtml(lingTitle(facts, "공증"), facts, {
      subject: "공증",
      background: "법무법인강남 공증",
      attachments: ["견적서.pdf", " ", "영수증.jpg"],
    });
    expect(html).toContain("서울시청 공증 비용 지급 요청 건 (홍길동)");
    expect(html).toContain("2026년 11월 10일");
    expect(html).toContain("- 2026년 11월 10일 법무법인강남 공증 진행");
    expect(html).toContain("- 프로젝트 코드: PRJ_000123");
    expect(html).toContain("- 지급 대상: 홍길동");
    expect(html).toContain("- 지급 비용: 110,000 (VAT 포함)");
    expect(html).toContain("- 견적서.pdf");
    expect(html).toContain("- 영수증.jpg");
    expect(html.indexOf("1. 품의 요청 배경")).toBeLessThan(html.indexOf("2. 지급 요청 비용"));
    expect(html.indexOf("2. 지급 요청 비용")).toBeLessThan(html.indexOf("3. 첨부서류"));
    expect(html).toContain("허가하여");
  });

  it("글은 이스케이프", () => {
    const html = buildLingApprovalHtml("<b>x</b>", facts, { subject: "", background: "<script>", attachments: [] });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
