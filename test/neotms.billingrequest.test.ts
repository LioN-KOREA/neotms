// 청구 요청 · 청구상태/정산상태 (팀장님 2026-12-04, db/027).
import { readFileSync } from "node:fs";
import path from "node:path";
import { composeBillingRequestMail, mayProcessBilling, mayRequestBilling, nextState, readRequestFilter } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsBillingRequest";
import { type BillingRequestRow } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsBillingRequest.dbops";
import {
  progressColor,
  projectMoneyFacts,
  requestDefaults,
  resultText,
  vatOfRequest,
  supplyOfTotal,
} from "../frontend/src/features/projects/billingRequestMath";
import { settleSheetText } from "../frontend/src/features/pmsheet/settle";
import { groupNumber } from "../frontend/src/apis/jobGroupCode";
import { addMonths, dayOfThisMonthKst } from "../frontend/src/shared/utils/format";
import { billingMailBody, billingMailSubject, billingMemoDefault, dueDayLabel, methodVerb, signatureHtml, withCorpTag } from "../frontend/src/features/projects/billingRequestMail";
import { confirmLines, draftFromLines, emptyDraft, hasUnconfirmed, lineStates, linesFromDraft } from "../frontend/src/features/projects/billingDraft";

const who = (roleCode: string | null, perms: string[] = [], attrs: string[] = []) => ({
  roleCode,
  attributes: new Set(attrs),
  isSuperuser: false,
  permissions: new Set(perms),
});

describe("청구 요청 권한 (db/050 — 세부 권한으로)", () => {
  test("[청구 요청] 은 세부 권한 '청구 요청'(또는 시스템관리자), 인보이스 지급 처리는 '제출된 인보이스 처리'(또는 시스템관리자)", () => {
    expect(mayRequestBilling(who("SALES_MGR", ["NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST"]))).toBe(true);
    expect(mayRequestBilling(who("NEOTMS_ROLE_IMC", ["NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST"]))).toBe(true);
    expect(mayRequestBilling(who("NEOTMS_SYSADMIN"))).toBe(true);
    // 역할 이름만으로는 안 된다 — 권한을 꺼 두면 영업담당도 못 한다.
    expect(mayRequestBilling(who("SALES_MGR"))).toBe(false);
    expect(mayRequestBilling(who("PRJ_MGR"))).toBe(false);
    expect(mayProcessBilling(who(null, ["NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS"]))).toBe(true);
    expect(mayProcessBilling(who("NEOTMS_SYSADMIN"))).toBe(true);
    // 경영지원부 속성만으로는 안 된다 (db/050 이 그 사람들의 역할에 권한을 미리 넣었다).
    expect(mayProcessBilling(who(null, [], ["NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT"]))).toBe(false);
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
    expect(m.html).toContain("발행요청일");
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
  const sql = readFileSync(path.join(__dirname, "../db/001_schemas.sql"), "utf8");
  test("표·함수·진행상태 정리", () => {
    expect(sql).toContain("CREATE TABLE billing_request");
    expect(sql).toMatch(/CREATE TABLE project_billing \([\s\S]*?request_id\s+bigint/);
    for (const f of ["neotms_project_bill_state", "neotms_project_settle_state", "neotms_project_settle_day", "neotms_project_sales_vat"]) expect(sql).toContain(f);
    for (const w of ["'일부 청구 요청'", "'전체 청구 요청'", "'일부 발행'", "'전체 발행'", "'일부 정산'", "'전체 정산'"]) expect(sql).toContain(w);
    /*
     * db/027 also RE-STATED the two retired 진행상태 as '납품'. A new database has no project to
     * restate, so the squash dropped the UPDATE. `prj_state` is unconstrained text - deliberately,
     * because the legacy data holds values nobody has profiled - so the only place the retirement
     * is enforced is the picker, and that is where it is asserted.
     */
    const states = /export const PROJECT_STATES: readonly CodeOption\[\] = \[([\s\S]*?)\]/.exec(
      readFileSync(path.join(__dirname, "../frontend/src/apis/neotms.codes.ts"), "utf8"),
    );
    expect(states).not.toBeNull();
    expect(states![1]).not.toContain("청구·정산");
    expect(states![1]).not.toContain("종료");
    for (const k of ["'billing_request'", "'billing_issued'", "'billing_reject'"]) expect(sql).toContain(k);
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

describe("청구 요청 메일 양식 (팀장님 2026-12-07)", () => {
  const sender = { name: "김재윤", position: "팀장", phone: "010-1-2", email: "a@b.c" };
  const base = { method: "세금계산서", prjCode: "PRJ_000031", customer: "라이온", salesTotal: 1500000, salesVat: 150000, amount: 1000000, amountVat: 100000, dueDay: null, memo: null, sender };

  test("인사·방식 문장·블릿·드림", () => {
    const html = billingMailBody(base, "");
    expect(html).toContain("안녕하세요, 김재윤 팀장입니다.");
    expect(html).toContain("아래와 같이 세금계산서 발행 요청드리니 확인해주시기 바랍니다.");
    expect(html).toContain("<b>•&nbsp;프로젝트 코드: PRJ_000031</b>");
    expect(html).toContain("•&nbsp;프로젝트 매출액: 1,500,000원(공급가액) / 1,650,000원(부가세포함가)");
    expect(html).toContain("•&nbsp;발행 요청액: 1,000,000원(공급가액) / 1,100,000원(부가세포함가)");
    expect(html).not.toContain("비고");
    expect(html).toContain("- 김재윤 드림");
  });

  test("나라빌은 청구, 카드결제는 말 없이 결제 요청액, 메모가 있으면 비고", () => {
    const nara = billingMailBody({ ...base, method: "나라빌", memo: "<급함>" }, "");
    expect(nara).toContain("아래와 같이 나라빌 청구 요청드리니");
    expect(nara).toContain("청구 요청액: 1,000,000원(공급가액)");
    expect(nara).toContain("비고: &lt;급함&gt;");
    const card = billingMailBody({ ...base, method: "카드결제", dueDay: "2026-12-10" }, "");
    expect(card).toContain("아래와 같이 카드결제 요청드리니");
    expect(card).toContain("결제 요청액: 1,000,000원(공급가액)");
    expect(billingMailSubject({ ...base, method: "카드결제" })).toBe("[카드결제 확인 요청] PRJ_000031 라이온 — 1,000,000원(공급가액)");
    expect(billingMailSubject({ ...base, method: "현금영수증" })).toContain("[현금영수증 발행 요청]");
    expect(billingMailSubject({ ...base, method: "나라빌" })).toContain("[나라빌 청구 요청]");
    expect(card).toContain("결제요청일: 2026-12-10(목)");
    expect(billingMailBody({ ...base, dueDay: "2026-12-14" }, "")).toContain("발행요청일: 2026-12-14(월)");
    expect(methodVerb("현금영수증").phrase).toBe("현금영수증 발행");
    expect(dueDayLabel("세금계산서")).toBe("발행요청일");
  });

  test("서명은 의뢰메일 국문 양식의 서명 표를 채워 쓴다", () => {
    const tpl = readFileSync(path.join(__dirname, "../frontend/src/features/purchaseorders/mail/requestMail.ko.html"), "utf8");
    const sig = signatureHtml(tpl, sender, "https://x.test/mail-logo.png");
    expect(sig.startsWith("<table")).toBe(true);
    expect(sig.endsWith("</table>")).toBe(true);
    expect(sig).toContain("김 재 윤");
    expect(sig).toContain("팀장");
    expect(sig).not.toContain("{{");
    expect(billingMailSubject(base)).toBe("세금계산서 발행 - 라이온");
  });

  test("창: 기본 세금계산서·'선택'·미리보기 버튼, 서버는 화면 메일을 그대로", () => {
    const modal = readFileSync(path.join(__dirname, "../frontend/src/features/projects/BillingRequestModal.tsx"), "utf8");
    expect(modal).toContain("useState('세금계산서')");
    expect(modal).toContain('<option value="">선택</option>');
    expect(modal).toContain("메일 미리보기");
    const server = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/projects/NeotmsBillingRequest.ts"), "utf8");
    expect(server).toContain("input.mailHtml?.trim()");
    // 받는 사람 기본 biz@, 참조·숨은 참조, 즐겨찾기 (팀장님 2026-12-07). hiworksSendEmail 은 (받는 사람, 숨은 참조, 참조) 순.
    expect(modal).toContain("const DEFAULT_TO = 'biz@lion-korea.com'");
    expect(modal.match(/<CcFavorites /g)?.length).toBe(3);
    expect(modal).toContain("const [showBcc, setShowBcc] = useState(false)");
    expect(server).toContain("hiworksSendEmail(signedIn.result, recipients, input.bcc ?? [], input.cc ?? []");
  });
});

describe("날짜 칸 꾹 누르기·반달 단추 (팀장님 2026-12-07)", () => {
  test("addMonths — 같은 날이 없으면 그 달 말일", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-12-07", 1)).toBe("2027-01-07");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addMonths("", 1)).toBe("");
  });
  test("반달 단추는 칸의 날짜의 달 기준", () => {
    expect(dayOfThisMonthKst("last", "2026-06-10")).toBe("2026-06-30");
    expect(dayOfThisMonthKst(16, "2026-02-03")).toBe("2026-02-16");
    for (const f of ["payment/PoPaymentView", "prepayments/PrepaymentsView", "purchaseorders/PurchaseOrdersView"]) {
      const v = readFileSync(path.join(__dirname, `../frontend/src/features/${f}.tsx`), "utf8");
      expect(v).toContain("const pairTo = (first: boolean) => (v: string) => {");
    }
  });
});

describe("청구 및 정산 란·청구요청 목록 열 (팀장님 2026-12-07)", () => {
  const read = (f: string) => readFileSync(path.join(__dirname, "..", f), "utf8");
  test("목록 열 순서, 관리는 발행 완료·반려만", () => {
    const v = read("frontend/src/features/payment/BillingRequestsView.tsx");
    const order = ["청구요청일", "발행요청일", "상태", "청구방식", "PRCODE", "업체명", "프로젝트명", "고객담당자", "청구요청액", "요청자", "메모", "처리내용", "관리"];
    const ths = [...v.matchAll(/<th[^>]*>([^<]+)<\/th>/g)].map((m) => m[1]);
    expect(ths).toEqual(order);
    const parts = read("frontend/src/features/payment/BillingRequestParts.tsx");
    expect(parts).not.toContain("입금 확인\n      </button>");
    expect(parts).toContain("if (row.state !== '요청') return");
  });
  test("상세 란은 PO 아래, 관리 열은 경영지원부·시스템관리자만", () => {
    const d = read("frontend/src/features/projects/ProjectDetailView.tsx");
    expect(d.indexOf("<ProjectBillingRequests")).toBeGreaterThan(d.indexOf("<span>PO {pos.length}건</span>"));
    expect(d).toContain("canProcess={mayHandleBillingRequests(profile)}");
    expect(d).toContain("{mayViewProjectBillingSection(profile) ? (");
    expect(d).toContain("시작일/마감일");
  });
});

describe("작업 그룹 코드 두 자리·청구액 단추 (팀장님 2026-12-07)", () => {
  const read = (f: string) => readFileSync(path.join(__dirname, "..", f), "utf8");
  test("새 코드에 무작위 두 자리", () => {
    /*
     * db/028 이 하던 일 가운데 새 데이터베이스에 남는 쪽. 옛 코드에 두 자리를 붙이던 백필
     * (`WHERE job_group ~ '^[A-Z][0-9]+$'`) 은 고칠 행이 없으므로 스쿼시가 지웠다.
     */
    const sql = read("db/001_schemas.sql");
    expect(sql).toContain("nextval('job_group_seq')::text || neotms_job_group_suffix()");
    expect(sql).toContain("neotms_job_group_suffix");
    // 회사 전체에서 하나인 번호. MINVALUE 가 빠지면 되감긴 뒤 이미 쓴 코드를 다시 낸다.
    expect(sql).toMatch(/CREATE SEQUENCE IF NOT EXISTS job_group_seq[^;]*MINVALUE 6000/);
  });
  test("정렬 번호는 두 자리가 붙어도 읽는다", () => {
    expect(groupNumber("J6012a7")).toBe(6012);
    expect(groupNumber("J6012")).toBe(6012);
    expect(groupNumber("X601708")).toBe(6017);
    expect(groupNumber("J1000012")).toBe(10000);
    expect(groupNumber("j6012")).toBe(Number.MAX_SAFE_INTEGER);
  });
  test("청구액 +천만 +백만 +십만 +만", () => {
    const m = read("frontend/src/features/projects/BillingRequestModal.tsx");
    for (const l of ["'+천만', 10_000_000", "'+백만', 1_000_000", "'+십만', 100_000", "'+만', 10_000"]) expect(m).toContain(l);
    expect(m).toContain("setAmount(String(Math.min(d.left, inclInput ? supplyOfTotal(amt + vat + add, data!) : amt + add)))");
  });
});

describe("청구 확인·정산 확인 란, 청구·정산 탭 [확인] (팀장님 2026-12-07)", () => {
  const read = (f: string) => readFileSync(path.join(__dirname, "..", f), "utf8");
  test("줄마다 일부/전체 — 앞줄부터 누적", () => {
    expect(lineStates([{ kind: "bill", method: "세금계산서", day: null, amount: "300" }, { kind: "bill", method: "나라빌", day: null, amount: "700" }], 1000)).toEqual(["일부", "전체"]);
    expect(lineStates([{ kind: "settle", method: "카드결제", day: null, amount: null }], 1000)).toEqual(["전체"]);
  });
  test("[확인] — 저장된 줄 뒤에 붙이고, 잔액을 넘거나 고른 줄이 없으면 오류", () => {
    const saved = [{ kind: "bill", method: "세금계산서", day: "2026-12-01", amount: "600", requestId: "3" }];
    const d = emptyDraft();
    expect(hasUnconfirmed(d)).toBe(false);
    expect("error" in (confirmLines(saved, "bill", d.bill, 1000) as object)).toBe(true);
    const part = { lines: [{ method: "나라빌", day: "2026-12-07", amount: "400" }] };
    expect(hasUnconfirmed({ ...d, bill: part }, "bill")).toBe(true);
    expect(hasUnconfirmed({ ...d, bill: part }, "settle")).toBe(false);
    expect(confirmLines(saved, "bill", part, 1000)).toEqual([...saved, { kind: "bill", method: "나라빌", day: "2026-12-07", amount: "400" }]);
    expect("error" in (confirmLines(saved, "bill", { lines: [{ method: "나라빌", day: "", amount: "500" }] }, 1000) as object)).toBe(true);
  });
  test("상세창 — 청구 확인·정산 확인, PM 에게 숨김, 추가 버튼", () => {
    const d = read("frontend/src/features/projects/ProjectDetailView.tsx");
    expect(d.indexOf("<ProjectSettlements")).toBeGreaterThan(d.indexOf("<ProjectBillingRequests"));
    const c = read("frontend/src/features/projects/ProjectBillingRequests.tsx") + read("frontend/src/features/projects/ProjectSettlements.tsx");
    const ths = [...c.matchAll(/<th[^>]*>([^<]+)<\/th>/g)].map((m) => m[1]);
    expect(ths).toEqual(["청구요청일", "발행요청일", "청구방식", "청구요청액", "요청자", "메모", "상태", "관리", "정산일", "정산방식", "정산액", "상태"]);
    expect(c).toContain("청구 확인 {count}건");
    expect(c).toContain("+ {word} 확인 추가");
    expect(c).not.toContain("처리내용");
  });
  test("수정창 탭 — [확인] 바로 저장, 발행된 요청은 숨김, 닫을 때 묻기", () => {
    const t = read("frontend/src/features/projects/ProjectBillingTab.tsx");
    expect(t).toContain("r.state === '요청' || r.state === '반려'");
    expect(t).toContain("await save.mutateAsync({ projectId, lines })");
    const f = read("frontend/src/features/projects/ProjectFormModal.tsx");
    expect(f).toContain("askCloseUnconfirmed('청구·정산')");
    expect(f).not.toContain("saveBilling");
  });
});

describe("청구액 공급가 ⇄ 부·포 (팀장님 2026-12-10)", () => {
  const b = { salesTotal: "1000000", salesVat: "100000" };
  test("부·포 금액을 공급가로 — 세액은 포함 금액의 1/11 반올림", () => {
    expect(supplyOfTotal(1100000, b)).toBe(1000000);
    expect(supplyOfTotal(1105, b)).toBe(1105 - 100);
    expect(supplyOfTotal(0, b)).toBe(0);
    // 영세율(세액 0) 프로젝트는 그대로
    expect(supplyOfTotal(500000, { salesTotal: "500000", salesVat: "0" })).toBe(500000);
  });
  test("창: 토글은 공급가가 기본, 저장은 공급가", () => {
    const m = readFileSync(path.join(__dirname, "..", "frontend/src/features/projects/BillingRequestModal.tsx"), "utf8");
    expect(m).toContain("const [basis, setBasis] = useState<BillingBasis>('supply')");
    expect(m).toContain("{zeroRated ? '영세율' : inclInput ? '부·포' : '공급가'}");
    expect(m).toContain("amount: String(amt),");
  });
});

describe("청구 요청 메일 — 법인명·비고 기본값 (팀장님 2026-12-24)", () => {
  it("제목 앞에 [법인명] ", () => {
    expect(withCorpTag("세금계산서 발행 - 라이온", "(주)워드캣")).toBe("[워드캣] 세금계산서 발행 - 라이온");
    expect(withCorpTag("세금계산서 발행 - 라이온", null)).toBe("세금계산서 발행 - 라이온");
  });
  it("비고 기본값은 세금계산서이고 담당자 메일이 있을 때만", () => {
    expect(billingMemoDefault("세금계산서", "홍길동", "a@b.com")).toBe("세금계산서 발행 메일 주소: 홍길동 <a@b.com>");
    expect(billingMemoDefault("세금계산서", null, "a@b.com")).toBe("세금계산서 발행 메일 주소: <a@b.com>");
    expect(billingMemoDefault("나라빌", "홍길동", "a@b.com")).toBe("");
    expect(billingMemoDefault("세금계산서", "홍길동", "")).toBe("");
  });
});
