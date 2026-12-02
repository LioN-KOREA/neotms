import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { lineOfJob } from "../frontend/src/features/quotes/quoteModel";
import { trimZeroFraction } from "../frontend/src/shared/utils/inputText";

/*
 * 팀장님 2026-12-02:
 *   - 브라우저 기본 알림창(confirm·alert·prompt)을 쓰지 않는다 — 앱 안의 창(shared/ui/dialogs).
 *   - 숫자 칸은 세 자리 쉼표, 소수는 0 이 아닐 때만.
 *   - 견적서: 고정가격 작업은 페이지 = 액면 물량, 단가 비움, 금액 = 고정가격.
 */
const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("앱 안 알림창", () => {
  test("frontend 어디에도 window.confirm · alert · prompt 가 없다", () => {
    const hits = sources(join(root, "frontend", "src")).filter((p) => /window\.(confirm|alert|prompt)\(/.test(readFileSync(p, "utf8")));
    expect(hits).toEqual([]);
  });

  test("닫기 확인은 앱 안 창으로 묻고, Esc 는 맨 위 창만 닫는다", () => {
    const modal = read("frontend/src/shared/ui/Modal.tsx");
    expect(modal).toContain("void askConfirm({");
    expect(modal).toContain("openStack[openStack.length - 1] === token");
    expect(read("frontend/src/AppRoot.tsx")).toContain("<DialogHost />");
  });
});

describe("숫자 칸 — 소수는 0 이 아닐 때만", () => {
  test("trimZeroFraction", () => {
    expect(trimZeroFraction("1500.00")).toBe("1500");
    expect(trimZeroFraction("12.50")).toBe("12.5");
    expect(trimZeroFraction("1234.5")).toBe("1234.5");
    expect(trimZeroFraction("1500")).toBe("1500");
    expect(trimZeroFraction("추후 협의")).toBe("추후 협의");
  });

  test("NumberInput 이 서버 값의 .00 을 숨기고, 숫자 입력칸이 NumberInput 을 쓴다", () => {
    expect(read("frontend/src/shared/ui/NumberInput.tsx")).toContain("trimZeroFraction(value)");
    for (const f of [
      "frontend/src/features/purchaseorders/PurchaseOrderFormModal.tsx",
      "frontend/src/features/payment/InvoiceFormModal.tsx",
      "frontend/src/features/payment/SettlementModal.tsx",
      "frontend/src/features/customers/CustomerFormModal.tsx",
    ]) {
      expect(read(f)).not.toContain('inputMode="decimal"');
    }
  });
});

describe("견적서 2026-12-02", () => {
  const job = (o: Record<string, unknown>) =>
    ({ id: "1", jobCode: "J1", jobName: "대본", jobSlang: "한국어", jobElang: "영어", jobCategory: null, jobVolume: "12.0", jobPrice: "500000.00", jobPriceDis: null, jobPriceSum: "500000", jobEday: "2026-12-05", coinCode: "KRW", ...o }) as never;

  test("고정가격: 페이지 = 액면 물량, 단가 비움, 금액 = 고정가격", () => {
    expect(lineOfJob(job({ jobPriceMode: "fixed" }), null)).toMatchObject({ volume: "12", price: "", amount: "500000" });
  });

  test("작업 선택창: 시작일 → 마감일 한 번, 그룹 탭 열 구성, 상세 '관리' 열과 줄 단추", () => {
    const pick = read("frontend/src/features/quotes/QuotePickModal.tsx");
    expect(pick).not.toContain("deadlineText(j.jobEday).slice(5)");
    expect(pick.match(/<th>시작일 → 마감일<\/th>/g)).toHaveLength(2);
    expect(pick).toContain("<th>작업코드</th>");
    const detail = read("frontend/src/features/projects/ProjectDetailView.tsx");
    expect(detail.match(/<th>관리<\/th>/g)).toHaveLength(2);
    expect(detail).toContain("onClick={() => setQuotePick([job.id])}");
  });
});

describe("업무 > PO 목록 2026-12-02", () => {
  const v = read("frontend/src/features/purchaseorders/PurchaseOrdersView.tsx");
  test("내 PO · 날짜 단추 · 선택 열 · 선택 승인/미승인", () => {
    expect(v).toContain("field: 'pm' as SearchField, term: myName");
    expect(v).toContain("quick={fromQuick}");
    expect(v).toContain("quick={toQuick}");
    // 반달 짝: 부터 1일 ↔ 까지 15일, 부터 16일 ↔ 까지 말일
    expect(v).toContain("{ label: '1일', pick: pairTo(true) }");
    expect(v).toContain("{ label: '말일', pick: pairFrom(false) }");
    expect(v).toContain("to: dayOfThisMonthKst(first ? 15 : 'last')");
    expect(v).toContain('aria-label="PO 전체 선택"');
    expect(v).toContain("void onBulkApproval(true)");
    expect(v).toContain("void onBulkApproval(false)");
    expect(v).toContain("먼저 선택해 주세요");
  });
});

describe("검색 조건 초기화 (2026-12-02)", () => {
  test("세 목록 모두 토글 밑에 [검색 조건 초기화], PO 는 [검색] 옆에 승인/미승인", () => {
    for (const f of ["purchaseorders/PurchaseOrdersView.tsx", "jobs/JobsView.tsx", "projects/ProjectsView.tsx"]) {
      const v = read(`frontend/src/features/${f}`);
      expect(v).toMatch(/<DateKindToggle [^\n]*onReset=\{onReset\}/);
      expect(v).not.toMatch(/>\s*초기화\s*</);
    }
    expect(read("frontend/src/shared/ui/SearchFieldPick.tsx")).toContain("검색 조건 초기화");
    const po = read("frontend/src/features/purchaseorders/PurchaseOrdersView.tsx");
    expect(po.indexOf("void onBulkApproval(true)")).toBeGreaterThan(po.indexOf('<button type="submit"'));
  });
});

describe("전화번호 하이픈 (2026-12-02)", () => {
  test("formatPhoneKr", () => {
    const { formatPhoneKr } = require("../frontend/src/shared/utils/inputText");
    expect(formatPhoneKr("01012345678")).toBe("010-1234-5678");
    expect(formatPhoneKr("0101234")).toBe("010-1234");
    expect(formatPhoneKr("0212345678")).toBe("02-1234-5678");
    expect(formatPhoneKr("021234567")).toBe("02-123-4567");
    expect(formatPhoneKr("0311234567")).toBe("031-123-4567");
    expect(formatPhoneKr("15881234")).toBe("1588-1234");
    expect(formatPhoneKr("010-1234-5678")).toBe("010-1234-5678");
    expect(formatPhoneKr("+82 10 1234 5678")).toBe("+82 10 1234 5678");
    expect(formatPhoneKr("")).toBe("");
  });
  test("고객사 등록창·프로젝트 새 담당자에 쓰인다", () => {
    expect(read("frontend/src/features/customers/CustomerFormModal.tsx")).toContain("set('cusPhone', formatPhoneKr(e.target.value))");
    expect(read("frontend/src/features/customers/CustomerFormModal.tsx")).toContain("key === 'phone' || key === 'mobile' ? formatPhoneKr(value) : value");
    expect(read("frontend/src/features/projects/ProjectFormModal.tsx")).toContain("formatPhoneKr(e.target.value)");
  });
});
