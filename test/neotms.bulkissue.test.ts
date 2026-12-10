import { readFileSync } from "node:fs";
import { join } from "node:path";
import { amountText, bulkIssueRows, readBulkIssue, type BulkIssueReq } from "../frontend/src/features/payment/bulkIssueModel";

const read = (f: string) => readFileSync(join(__dirname, "..", "frontend/src", f), "utf8");
const req = (o: Partial<BulkIssueReq>): BulkIssueReq => ({ id: "1", projectId: "p", prjCode: "PRJ_1", method: "세금계산서", amount: "500000", salesTotal: "2000000", ...o });

describe("청구 요청 발행 처리 (팀장님 2026-12-10)", () => {
  test("금액 칸 = 청구금액 / 전체금액", () => {
    expect(amountText(req({}))).toBe("500,000 / 2,000,000");
    expect(amountText(req({ salesTotal: null }))).toBe("500,000");
  });
  test("일괄 발행일이 모든 줄에, 개별로 바꾼 줄 수·못 알아본 줄", () => {
    const rows = bulkIssueRows([req({ id: "a" }), req({ id: "b" }), req({ id: "c" })], "2026-12-10");
    expect(rows.map((r) => r.cells)).toEqual([
      ["PRJ_1", "세금계산서", "500,000 / 2,000,000", "2026-12-10"],
      ["PRJ_1", "세금계산서", "500,000 / 2,000,000", "2026-12-10"],
      ["PRJ_1", "세금계산서", "500,000 / 2,000,000", "2026-12-10"],
    ]);
    expect(readBulkIssue(rows)).toEqual({ bad: new Map(), custom: 0 });
    rows[1]!.cells[3] = "2026-12-11";
    rows[2]!.cells[3] = "12월 40일";
    const r = readBulkIssue(rows);
    expect(r.custom).toBe(1);
    expect([...r.bad.keys()]).toEqual([2]);
  });
  test("화면: 선택 열·[발행 처리] 색 단추·창(일괄 입력 + 접힌 개별 지정 시트, 날짜 ‹ › 달력)", () => {
    const v = read("features/payment/BillingRequestsView.tsx");
    expect(v).toContain('aria-label="요청 건 모두 선택"');
    expect(v).toContain("disabled={r.state !== '요청'}");
    expect(v.indexOf("ui.btnBilling")).toBeGreaterThan(v.indexOf("조회"));
    const m = read("features/payment/BulkIssueModal.tsx");
    expect(m).toContain('label="발행일 일괄 입력"');
    expect(m).toContain("const [open, setOpen] = useState(false)");
    expect(m).toContain("<InputSheet");
    expect(m).toContain("{ key: 'day', label: '발행일', width: 150, date: true, required: true }");
    expect(m).toContain("r.req.method === '카드결제' ? { action: 'card', day: issueDay } : { action: 'issue', day: issueDay }");
    const s = read("shared/ui/InputSheet.tsx");
    for (const x of ["cell.step = {", "cell.onCalendar", "<CalendarPopup", "readSheetDay", "props.rowMenu === false", "columns[e.c]!.readOnly"]) expect(s).toContain(x);
  });
});
