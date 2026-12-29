import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { lineOfJob } from "../frontend/src/features/quotes/quoteModel";
import { codeText } from "../frontend/src/apis/neotms.codes";
import { trimZeroFraction } from "../frontend/src/shared/utils/inputText";
import { formatKrAddress } from "../frontend/src/shared/utils/address";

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
    expect(lineOfJob(job({ jobPriceMode: "fixed" }), null, codeText(undefined))).toMatchObject({ volume: "12", price: "", amount: "500000" });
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
    expect(v).toContain("to: dayOfThisMonthKst(first ? 15 : 'last', b)");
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
    expect(read("frontend/src/features/customers/ContactSheet.tsx")).toContain("normalize: c.key === 'phone' || c.key === 'mobile' ? formatPhoneKr : undefined");
    expect(read("frontend/src/features/projects/ProjectFormModal.tsx")).toContain("formatPhoneKr(e.target.value)");
  });
});

describe("의뢰메일 입력란 (2026-12-02)", () => {
  const m = read("frontend/src/features/purchaseorders/PoRequestMailModal.tsx");
  test("숨은 참조: 안내문 + 즐겨찾기, 이름은 '즐겨찾기'", () => {
    expect(m).toContain("<CcFavorites value={bcc} onChange={setBcc} disabled={pending} />");
    expect(m.match(/쉼표·Enter 로 구분/g)).toHaveLength(3);
    const fav = read("frontend/src/features/projects/CcFavorites.tsx");
    expect(fav).toContain("<span className={ui.langFavTitle}>즐겨찾기</span>");
    expect(fav).not.toContain(">자주쓰는 참조 메일<");
  });
  test("형태 체크박스: 기타 없이 2열", () => {
    expect(m).toContain("list.filter((format) => format !== 'OTHERS')");
    expect(m).toContain("${ui.checkGrid2}");
    expect(read("frontend/src/shared/ui/ui.module.css")).toContain(".checkGrid.checkGrid2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }");
  });
});

describe("인계정보 받는 사람 (2026-12-02)", () => {
  test("화면: 받는 사람 칸·즐겨찾기, 기본은 pmEmails", () => {
    const f = read("frontend/src/features/projects/JobHandoverFlow.tsx");
    expect(f).toContain('<EmailChips id="ho-to" value={to} onChange={changeTo}');
    expect(f).toContain("<CcFavorites value={to} onChange={changeTo} disabled={busy} />");
    expect(f).toContain("setTo(r.pmEmails.map((m) => parseEmailChip(m))");
    expect(f.indexOf('htmlFor="ho-to"')).toBeLessThan(f.indexOf('htmlFor="ho-cc"'));
  });
  test("서버: to 가 있으면 그것으로, 없으면 담당PM", () => {
    const s = read("lambdas/neotms/nodejs/neotms/handover/NeotmsJobHandover.ts");
    expect(s).toContain("const recipients = typedTo.length > 0 ? typedTo :");
    expect(s).toContain("if (noMail.length > 0 && typedTo.length === 0)");
    expect(s).toContain("return ok({ ...mail, html: withSignature(mail.html, input.signatureHtml), recipients, pmEmails });");
    expect(read("lambdas/neotms/nodejs/neotms/neotms.schemas.ts")).toContain("/** 받는 사람 (팀장님 2026-12-02)");
  });
});

describe("목록 날짜 기준 기본 = 시작일 (2026-12-02)", () => {
  test("작업·PO 는 dateKind=due 일 때만 마감일, 프로젝트는 basis=due 일 때만", () => {
    for (const f of ["frontend/src/features/jobs/JobsView.tsx", "frontend/src/features/purchaseorders/PurchaseOrdersView.tsx"]) {
      expect(read(f)).toContain("const dateKind = filters.dateKind === 'due' ? 'due' : 'start'");
    }
    expect(read("frontend/src/features/projects/ProjectsView.tsx")).toContain("const useDueBasis = filters.basis === 'due'");
  });
});

describe("타PM 시트 묶음 (2026-12-02)", () => {
  const v = read("frontend/src/features/pmsheet/PmSheetView.tsx");
  test("타PM 업무는 위로 펼치는 목록, 고르면 탭 줄 오른쪽에 묶음 — 여럿·새로고침 뒤에도", () => {
    expect(v).toContain("<OthersPicker sales={sales} open={pickOpen}");
    expect(v).toContain("<PmGroupTabs key={id} kinds={kindsOf(id)} sales={sales} staffId={id}");
    expect(v).toContain("prefs.data?.view?.otherPms");
    expect(v).toContain("saveOthers.mutate([...opened, id])");
    expect(v).not.toContain("function OthersPane");
    expect(read("frontend/src/features/pmsheet/PmSheet.module.css")).toContain(".pmDrop { position: fixed; bottom: 36px;");
  });
  test("묶음은 둥근 테두리(보는 중이면 주황), 이름은 PM 마다 색이 다른 이름표", () => {
    const c = read("frontend/src/features/pmsheet/PmSheet.module.css");
    expect(c).toContain(".pmGroup { display: flex; align-items: stretch; flex: none; margin: 3px 0 3px 8px;");
    expect(c).toContain(".pmGroupOn { border-color: #EC9820;");
    expect(c).toContain("border-radius: 999px");
    expect(v).toContain("const TAG_COLORS: [string, string][] = [");
    expect(v).toContain("tag={tagOf(id)}");
    expect(v).toContain("style={{ background: props.tag[0], color: props.tag[1] }}");
  });
  test("다른 PM 의 인계도 받을 수 있다 (HandoverSheet staffId=owner)", () => {
    expect(v).toContain("staffId={owner}"); expect(v).toContain("<HandoverSheet");
  });
});

describe("셀 수정 기록 (2026-12-02)", () => {
  test("DB 파일과 서버 기록 지점", () => {
    expect(read("db/001_schemas.sql")).toContain("CREATE TABLE pm_cell_history");
    const m = read("lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheetManager.ts");
    expect(m).toContain("await pgExecute(CellValueHistoryOps(owner, item.jobId, item.colKey, value, ctx.actor), client)");
    expect(m).toContain("RowValuesHistoryOps(owner, input.jobId");
    expect(read("lambdas/neotms/nodejs/neotms/jobs/NeotmsJobManager.ts")).toContain("if (before) await recordJobHistory(before, full ?? updated, ctx.actor);");
    expect(read("lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPurchaseOrderManager.ts")).toContain("await recordPoHistory(before, full ?? updated, ctx.actor);");
    expect(read("lambdas/neotms/nodejs/neotms/neotms.handler.ts")).toContain('path: "/api/v0/pm-sheet/history", method: "GET"');
  });
  test("기록 실패는 저장을 깨지 않는다", async () => {
    const h = await import("../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsCellHistory.dbops");
    const ops = h.CellHistoryInsertOps({ jobId: "1", colKey: "jobTime", oldValue: "12:00", newValue: "18:00", source: "job", actor: "x" });
    expect(ops.sql).toContain("IS DISTINCT FROM");
    expect(read("lambdas/neotms/nodejs/neotms/pmsheet/NeotmsCellHistory.ts")).toContain("async function recordSafely");
  });
  test("화면: 우클릭 [수정 기록 보기]", () => {
    const s = read("frontend/src/features/pmsheet/PmSheet.tsx");
    expect(s).toContain("🕘 수정 기록 보기");
    expect(s).toContain("<CellHistoryModal");
  });
});

describe("주소 검색 (2026-12-02, 카카오 우편번호)", () => {
  const base = { zonecode: "06236", address: "", sido: "서울", sigungu: "강남구" };
  test("도로명 + 괄호 속 지번(시·도·시군구는 뺌)", () => {
    expect(formatKrAddress({ ...base, roadAddress: "서울 강남구 테헤란로 152", jibunAddress: "서울 강남구 역삼동 737" })).toBe(
      "서울 강남구 테헤란로 152 (역삼동 737)",
    );
  });
  test("지번이 비면 autoJibunAddress, 둘 다 없으면 도로명만, 도로명이 없으면 지번", () => {
    expect(formatKrAddress({ ...base, roadAddress: "서울 강남구 테헤란로 152", jibunAddress: "", autoJibunAddress: "서울 강남구 역삼동 737" })).toBe(
      "서울 강남구 테헤란로 152 (역삼동 737)",
    );
    expect(formatKrAddress({ ...base, roadAddress: "서울 강남구 테헤란로 152", jibunAddress: "" })).toBe("서울 강남구 테헤란로 152");
    expect(formatKrAddress({ ...base, roadAddress: "", jibunAddress: "서울 강남구 역삼동 737" })).toBe("서울 강남구 역삼동 737");
  });
  test("고객사 등록창: 우편번호 옆 [주소 검색], 주소 칸은 손으로도 고칠 수 있고, 활성여부 토글은 칸 폭을 반씩", () => {
    const f = read("frontend/src/features/customers/CustomerFormModal.tsx");
    expect(f).toContain("<AddressSearchButton");
    expect(f).toContain("set('cusZip', zip)");
    expect(f).toContain("onChange={(e) => set('cusAddr', e.target.value)}");
    const c = read("frontend/src/shared/ui/ui.module.css");
    expect(c).toContain(".activeToggle { display: flex; width: 100%;");
    expect(c).toContain(".activeToggle > .jobTab { flex: 1 1 0;");
    expect(read("frontend/src/shared/ui/AddressSearch.tsx")).toContain(".embed(box.current)");
  });
});
