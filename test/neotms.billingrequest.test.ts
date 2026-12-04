// 청구 요청 · 청구상태/정산상태 (팀장님 2026-12-04, db/027).
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  composeBillingRequestMail,
  mayProcessBilling,
  mayRequestBilling,
  nextState,
  readRequestFilter,
  type BillingRequestRow,
} from "../lambdas/neotms/nodejs/neotms/projects/NeotmsBillingRequest";
import {
  progressColor,
  projectMoneyFacts,
  requestDefaults,
  resultText,
  vatOfRequest,
} from "../frontend/src/features/projects/billingRequestMath";
import { settleSheetText } from "../frontend/src/features/pmsheet/settle";
import { draftFromLines, linesFromDraft } from "../frontend/src/features/projects/billingDraft";

const who = (roleCode: string | null, attrs: string[] = []) => ({ roleCode, attributes: new Set(attrs), isSuperuser: false });

describe("청구 요청 권한", () => {
  test("[청구] 는 영업담당 역할과 시스템관리자, 처리는 경영지원부와 시스템관리자", () => {
    expect(mayRequestBilling(who("SALES_MGR"))).toBe(true);
    expect(mayRequestBilling(who("NEOTMS_SYSADMIN"))).toBe(true);
    expect(mayRequestBilling(who("PRJ_MGR"))).toBe(false);
    expect(mayProcessBilling(who(null, ["NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT"]))).toBe(true);
    expect(mayProcessBilling(who("NEOTMS_SYSADMIN"))).toBe(true);
    expect(mayProcessBilling(who("SALES_MGR"))).toBe(false);
  });
});

describe("처리 단계", () => {
  test("요청 → 발행 → 입금, 카드결제는 요청 → 입금, 반려, 되돌리기", () => {
    expect(nextState("요청", "세금계산서", "issue")).toEqual({ to: "발행" });
    expect("error" in nextState("요청", "카드결제", "issue")).toBe(true);
    expect(nextState("요청", "카드결제", "card")).toEqual({ to: "입금" });
    expect(nextState("발행", "나라빌", "paid")).toEqual({ to: "입금" });
    expect("error" in nextState("요청", "나라빌", "paid")).toBe(true);
    expect(nextState("요청", "현금영수증", "reject")).toEqual({ to: "반려" });
    expect("error" in nextState("발행", "현금영수증", "reject")).toBe(true);
    expect(nextState("발행", "세금계산서", "undo")).toEqual({ to: "요청" });
    expect(nextState("입금", "세금계산서", "undo")).toEqual({ to: "발행" });
    expect(nextState("입금", "카드결제", "undo")).toEqual({ to: "요청" });
    expect(nextState("반려", "세금계산서", "undo")).toEqual({ to: "요청" });
    expect("error" in nextState("요청", "세금계산서", "undo")).toBe(true);
  });
  test("목록 조건: 모르는 값은 버린다", () => {
    expect(readRequestFilter({ state: "요청,발행,엉뚱", from: "2026-12-01", to: "x", method: "카드결제", q: " PRJ " })).toEqual({
      states: ["요청", "발행"], from: "2026-12-01", to: null, method: "카드결제", q: "PRJ",
    });
    expect(readRequestFilter({ method: "현금" }).method).toBeNull();
  });
});

describe("요청 메일", () => {
  test("제목에 PRCODE·업체·방식·금액, 본문은 이스케이프", () => {
    const r = {
      prjCode: "PRJ_000031", prjName: "<b>보고서</b>", customerName: "라이온", method: "세금계산서", amount: "1000000", vat: "100000",
      dueDay: "2026-12-10", memo: "메모", contactName: "홍", contactEmail: "a@b.c", contactTel: null,
    } as unknown as BillingRequestRow;
    const m = composeBillingRequestMail(r, "김영업", "https://x.test");
    expect(m.subject).toBe("[청구 요청] PRJ_000031 라이온 — 세금계산서 1,000,000원");
    expect(m.html).toContain("&lt;b&gt;보고서");
    expect(m.html).toContain("1,100,000원");
    expect(m.html).toContain("요청 발행일");
    expect(m.html).toContain("https://x.test/payment/billing-requests");
  });
});

describe("청구 요청 창·프로젝트 정보 금액", () => {
  test("남은 금액 = 매출 − 선결제 소진 − 요청, 부가세 어림", () => {
    expect(requestDefaults({ salesTotal: "1000000", prepayCovered: "200000", requested: "300000" })).toEqual({ due: 800000, requested: 300000, left: 500000 });
    expect(requestDefaults({ salesTotal: "100", prepayCovered: "0", requested: "150" }).left).toBe(0);
    expect(vatOfRequest(500000, { salesTotal: "1000000", salesVat: "100000" })).toBe(50000);
    expect(vatOfRequest(500000, { salesTotal: "1000000", salesVat: "0" })).toBe(0);
    expect(vatOfRequest(1000, { salesTotal: "0", salesVat: "0" })).toBe(100);
  });
  test("청구액·입금액·청구 유형, 색", () => {
    const f = projectMoneyFacts({
      salesTotal: "1000000",
      prepayCovered: "0",
      lines: [
        { kind: "bill", method: "세금계산서", amount: "600000" },
        { kind: "settle", method: "카드결제", amount: "400000" },
        { kind: "settle", method: "계좌송금", amount: "600000" },
      ],
    });
    expect(f).toEqual({ sales: 1000000, billed: 1000000, settled: 1000000, billTypes: ["세금계산서"] });
    const g = projectMoneyFacts({ salesTotal: "1000", prepayCovered: "300", lines: [], requests: [{ method: "나라빌", state: "요청" }, { method: "현금영수증", state: "반려" }] });
    expect(g).toEqual({ sales: 1000, billed: 300, settled: 300, billTypes: ["나라빌"] });
    // 옛 '전액' 줄
    expect(projectMoneyFacts({ salesTotal: "500", prepayCovered: "0", lines: [{ kind: "bill", method: "나라빌", amount: null }] }).billed).toBe(500);
    expect(progressColor(0, 100)).toBeUndefined();
    expect(progressColor(50, 100)).toBe("#EC9820");
    expect(progressColor(100, 100)).toBe("#1e8e3e");
  });
  test("처리 내용 한 줄", () => {
    const base = { rejectReason: null, issuedDay: null, issueNo: null, paidDay: null, paidAmount: null };
    expect(resultText({ ...base, state: "반려", method: "나라빌", rejectReason: "금액 확인" })).toBe("반려: 금액 확인");
    expect(resultText({ ...base, state: "입금", method: "세금계산서", issuedDay: "2026-12-05", issueNo: "N1", paidDay: "2026-12-09", paidAmount: "1000" })).toBe(
      "발행 2026-12-05 (N1) · 입금 2026-12-09 1,000원",
    );
    expect(resultText({ ...base, state: "입금", method: "카드결제", issuedDay: "2026-12-05", paidDay: "2026-12-05", paidAmount: "1000" })).toBe("결제 2026-12-05");
  });
  test("청구·정산 탭은 요청에서 온 줄의 requestId 를 들고 다닌다", () => {
    const d = draftFromLines([{ kind: "bill", method: "세금계산서", day: "2026-12-05", amount: "1000", requestId: "7" }], 1000);
    expect(linesFromDraft(d, 1000)).toEqual([{ kind: "bill", method: "세금계산서", day: "2026-12-05", amount: "1000", requestId: "7" }]);
  });
});

describe("영업 시트 정산 칸 (2026-12-04 2차)", () => {
  const pp = [{ id: "5", code: "PRE_000001" }];
  test("선결제면 [선] 뒤에 붙는 말, 아니면 날짜 + 정산상태, 없으면 미정산", () => {
    expect(settleSheetText({ prepays: pp, prjPrepayShort: "0", settleState: "전체 정산" })).toBe("전체 정산");
    expect(settleSheetText({ prepays: pp, prjPrepayShort: "500", settleState: "일부 정산" })).toBe("일부 정산");
    expect(settleSheetText({ settleState: "전체 정산", settleDay: "2026-12-10" })).toBe("12/10 전체 정산");
    expect(settleSheetText({ settleState: null })).toBe("미정산");
  });
  test("[선] 단추와 청구 열의 [청구]", () => {
    const cells = readFileSync(path.join(__dirname, "../frontend/src/features/pmsheet/sheetCells.tsx"), "utf8");
    expect(cells).toContain("className={css.prepayChip}");
    const sheet = readFileSync(path.join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
    expect(sheet).toContain("column.key === 'bill' && row.projectId");
    expect(sheet).toContain("<BillingRequestModal");
  });
});

describe("db/027 · 라우트 · 화면", () => {
  const sql = readFileSync(path.join(__dirname, "../db/027_billing_request.sql"), "utf8");
  test("표·함수·진행상태 정리", () => {
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS billing_request");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS request_id");
    for (const f of ["neotms_project_bill_state", "neotms_project_settle_state", "neotms_project_settle_day", "neotms_project_sales_vat"]) expect(sql).toContain(f);
    for (const w of ["'일부 청구 요청'", "'전체 청구 요청'", "'일부 발행'", "'전체 발행'", "'일부 정산'", "'전체 정산'"]) expect(sql).toContain(w);
    expect(sql).toContain("UPDATE project SET prj_state = '납품', updated_at = now() WHERE prj_state IN ('청구·정산', '종료')");
    expect(sql).toContain("'billing_request', 'billing_issued', 'billing_reject'");
  });
  test("라우트", () => {
    const h = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/neotms.handler.ts"), "utf8");
    expect(h).toContain('path: `${PROJECTS}/:id/billing-requests`, method: "POST"');
    expect(h).toContain('path: BILLING_REQUESTS, method: "GET"');
    expect(h).toContain('path: `${BILLING_REQUESTS}/:id`, method: "PATCH"');
  });
  test("프로젝트 상세: [청구] 는 프로젝트 수정 왼쪽, 정보란은 청구 · 청구 유형 · 정산", () => {
    const v = readFileSync(path.join(__dirname, "../frontend/src/features/projects/ProjectDetailView.tsx"), "utf8");
    expect(v.indexOf("setRequestingBilling(true)")).toBeLessThan(v.indexOf("setEditingProject(true)"));
    const a = v.indexOf(">청구</span>"), b = v.indexOf(">청구 유형</span>"), c = v.indexOf(">정산</span>");
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
    expect(v).not.toContain(">입금</span>");
  });
});
