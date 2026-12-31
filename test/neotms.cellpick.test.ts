// 떨어진 칸 고르기와 [품의 진행] 대상 고르기 (팀장님 2026-12-31).
import { blankMiceRow, clearMiceCells, miceKeys, setMiceCell } from "../frontend/src/features/mice/miceSubtasks";
import { cellKeyOf, withRect } from "../frontend/src/shared/ui/cellPick";
import { approvalPick, EMPTY_EXT, type SpendRow } from "../frontend/src/features/imcsheet/imcSheetCalc";

const row = (key: string, po: string | null, approval = "", amount = "1000"): SpendRow =>
  ({ key, jobId: "1", subtask: "a", day: "", memo: "m", amount, kind: "vat", ext: { ...EMPTY_EXT, approval }, ...(po ? { po: { id: po } } : {}) }) as unknown as SpendRow;

describe("Ctrl 칸 고르기", () => {
  it("입력칸 id 와 data-sub-cell 에서 '행:열'", () => {
    expect(cellKeyOf("imcpo-2-3", undefined)).toBe("2:3");
    expect(cellKeyOf("", "0:1")).toBe("0:1");
    expect(cellKeyOf("po-memo", undefined)).toBeNull();
  });
  it("Ctrl+끌기는 고른 것에 사각형을 더한다", () => {
    expect([...withRect(new Set(["9:9"]), "1:1", "0:0")].sort()).toEqual(["0:0", "0:1", "1:0", "1:1", "9:9"]);
  });
});

describe("품의 진행 대상", () => {
  it("여러 줄이면 PO 없는 줄과 이미 완료는 빼고 센다", () => {
    const rows = [row("1", "11"), row("2", null), row("3", "13", "완료"), row("4", "14"), row("5", "11")];
    expect(approvalPick(rows)).toEqual({ ids: ["11", "14"], done: 1, noPo: 1 });
  });
  it("한 줄만이면 완료여도 다시 올린다", () => {
    expect(approvalPick([row("3", "13", "완료")])).toEqual({ ids: ["13"], done: 0, noPo: 0 });
  });
});

describe("MICE 세부작업 고른 칸 비우기", () => {
  it("직접 지운 것과 같게 금액이 다시 계산된다", () => {
    const keys = miceKeys(false);
    const rows = setMiceCell(setMiceCell([blankMiceRow(false)], 0, "unitPrice", "100", false, false), 0, "qty1", "2", false, false);
    const c = keys.indexOf("qty1");
    expect(clearMiceCells(rows, [{ r: 0, c }], keys, -1, false, false)).toEqual(setMiceCell(rows, 0, "qty1", "", false, false));
  });
});
