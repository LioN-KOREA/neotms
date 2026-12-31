// MICE PO 등록 (팀장님 2026-12-10, db/042).
import { readFileSync } from "fs";
import path from "path";
import {
  blankMiceLine,
  checkMiceLines,
  isBlankMiceLine,
  micePoInput,
  payFromText,
  readMiceDay,
  withMiceDay,
} from "../frontend/src/features/mice/micePo";
import { deduct, deductFromRate, miceDeduct } from "../frontend/src/features/imc/imc";

const W = (won: number) => BigInt(won) * 100n;
const line = (p: Partial<ReturnType<typeof blankMiceLine>>) => ({ ...blankMiceLine("김재윤"), ...p });

describe("MICE PO 3.3%·8.8% 공제 (팀장님 2026-12-24)", () => {
  it("3.3%: 세액은 계산하고 공제 후 금액 = 지출금액", () => {
    const c = miceDeduct(W(1_000_000), "wht", "2026-12-31");
    expect(c.tax).toBe(W(33_000));
    expect(c.after).toBe(W(1_000_000));
  });
  it("8.8%: 소득세 8% + 지방소득세 0.8%", () => {
    const c = miceDeduct(W(1_000_000), "etc", "2026-12-31");
    expect([c.incomeTax, c.localTax, c.after]).toEqual([W(80_000), W(8_000), W(1_000_000)]);
  });
  it("8.8% 과세최저한 — 125,000원 이하는 0, 그 위는 부과", () => {
    expect(miceDeduct(W(125_000), "etc", "2026-12-31").tax).toBe(0n);
    expect(miceDeduct(W(125_100), "etc", "2026-12-31").tax).toBeGreaterThan(0n);
  });
  it("IMC 계산(deduct)의 3.3% 는 그대로", () => {
    expect(deduct(W(1_000_000), "wht", "2026-12-31").after).toBe(W(967_000));
  });
  it("저장된 8.8 → 'etc', 저장 내용의 공제 후 = 지출금액", () => {
    expect(deductFromRate("8.800")).toBe("etc");
    const input = micePoInput(line({ kind: "etc", pay: "계좌이체" }), "2026-12-10", W(1_000_000), { moneyState: null, content: null });
    expect([input.poTax, input.poPriceSum, input.poTaxSum, input.poTaxPrice]).toEqual(["8.8", "1000000", "1000000", "88000"]);
  });
});

describe("MICE PO 줄", () => {
  it("기본: 공제방식 부가세 공제, 결제방식 비어 있음, 지출자명 = 작성자", () => {
    const l = blankMiceLine("김재윤");
    expect(l.kind).toBe("vat");
    expect(l.pay).toBe("");
    expect(l.spender).toBe("김재윤");
    expect(isBlankMiceLine(l)).toBe(true);
  });
  it("지출일자는 어떤 모양이든 읽고 yyyy.mm.dd 로", () => {
    expect(withMiceDay(line({}), "20261210").day).toBe("2026.12.10");
    expect(withMiceDay(line({}), "2026-12-10(목)").day).toBe("2026.12.10");
    expect(readMiceDay("2026.12.10")).toBe("2026-12-10");
    expect(readMiceDay("12/10", 2026)).toBe("2026-12-10");
    expect(withMiceDay(line({}), "아무거나").iso).toBeUndefined();
  });
  it("결제방식: 목록 값 또는 직접 입력, 세금계산서는 목록에서 뺐다 (옛 값은 직접 입력으로 남음)", () => {
    expect(payFromText("법인카드")).toEqual({ pay: "법인카드", payCustom: false });
    expect(payFromText("세금계산서")).toEqual({ pay: "세금계산서", payCustom: true });
    expect(payFromText("상품권")).toEqual({ pay: "상품권", payCustom: true });
  });
  it("결제방식이 빈 줄은 저장 안 됨 (빨간 표시 줄 번호)", () => {
    const res = checkMiceLines([line({ day: "2026.12.10", amount: "110000" }), blankMiceLine("x")]);
    expect(res.problem).toContain("결제방식");
    expect(res.noPay).toEqual([0]);
    const ok = checkMiceLines([line({ day: "2026.12.10", amount: "110000", pay: "계좌이체" })]);
    expect(ok.problem).toBeNull();
    expect(ok.rows).toHaveLength(1);
  });
  it("저장 내용: po_type MICE, 부가세 공제면 공제 후 = 공급가, 새 칸 넷", () => {
    const i = micePoInput(
      line({ major: "숙박", minor: "호텔", vendor: "OO호텔", memo: "객실", pay: "법인카드" }),
      "2026-12-10",
      W(110_000),
      { jobCategory: "mice_event", moneyState: "미지급", content: null },
    );
    expect(i).toMatchObject({
      poType: "MICE",
      poMajor: "숙박",
      poSubtask: "호텔",
      poVendor: "OO호텔",
      poPayMethod: "법인카드",
      poSpender: "김재윤",
      poTax: "10",
      poTaxSum: "110000",
      poPriceSum: "100000",
      poTaxPrice: "10000",
      poSday: "2026-12-10",
      poMoneyDay: "2026-12-10",
    });
  });
});

describe("MICE PO 창 연결·DB", () => {
  const src = (f: string) => readFileSync(path.join(__dirname, "..", f), "utf8");
  it("PO 에 칸 넷, 서버가 읽고 쓴다", () => {
    const sql = src("db/001_schemas.sql");
    const table = /CREATE TABLE purchase_order \([\s\S]*?\n\);/.exec(sql)?.[0] ?? "";
    expect(table).toBeTruthy();
    for (const c of ["po_major", "po_vendor", "po_pay_method", "po_spender"]) {
      expect(table).toMatch(new RegExp(`^  ${c}\\s+\\S`, "m"));
      expect(src("lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPurchaseOrder.dbops.ts")).toContain(`column: "${c}"`);
    }
  });
  it("MICE 사람·MICE 프로젝트·MICE PO 수정이면 MICE PO 창", () => {
    const m = src("frontend/src/features/purchaseorders/PurchaseOrderFormModal.tsx");
    expect(m).toContain("projectKind === 'mice'");
    expect(m).toContain("<MicePoModal");
    expect(src("frontend/src/features/projects/ProjectDetailView.tsx")).toContain("projectKind={project ? kindOfField(project.prjField, codesAll) : undefined}");
  });
  it("시트 공통 규칙 — 실행취소·행 우클릭·쓰는 칸 보이기", () => {
    const m = src("frontend/src/features/mice/MicePoModal.tsx");
    expect(m).toContain("useSheetUndo<MiceLine[]>");
    expect(m).toContain("useSheetRowMenu(");
    expect(m).toContain("revealCell(e.target)");
  });
});

describe("공제방식 붙여넣기·방향키 (팀장님 2026-12-10)", () => {
  const src = (f: string) => readFileSync(path.join(__dirname, "..", f), "utf8");
  it("목록 항목 글이면 그 항목, 아니면 그대로", () => {
    const { deductFromText } = require("../frontend/src/features/imc/imc");
    expect(deductFromText("부가세 공제")).toBe("vat");
    expect(deductFromText("부가세공제")).toBe("vat");
    expect(deductFromText("3.3% 공제")).toBe("wht");
    expect(deductFromText("3.3%")).toBe("wht");
    expect(deductFromText("미공제")).toBe("none");
    expect(deductFromText("아무거나")).toBeNull();
    expect(deductFromText("미국")).toBeNull();
  });
  it("드롭다운 칸도 방향키는 칸 이동, Alt+↓ 는 목록 열기", () => {
    for (const f of ["frontend/src/features/mice/MicePoModal.tsx", "frontend/src/features/imc/ImcPoModal.tsx"]) {
      expect(src(f)).toContain("e.key === 'ArrowDown') {");
      expect(src(f)).toMatch(/e\.altKey/);
    }
  });
  it("드롭다운 칸 Ctrl+V 는 숨은 글 상자로 진짜 붙여넣기를 받는다", () => {
    expect(src("frontend/src/shared/ui/useCopyMark.ts")).toContain("box.addEventListener('paste'");
  });
});
