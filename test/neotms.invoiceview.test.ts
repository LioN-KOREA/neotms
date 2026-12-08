// 인보이스 원본 보기 (팀장님 2026-12-08) — 상자 찾기·엑셀 쪽 배치.
import { codeSpots, locateBoxes, type Token } from "../frontend/src/features/invoices/invoiceBoxes";
import { colPx, formatNumber, layoutSheet, parseRange, rowPx } from "../frontend/src/features/invoices/invoiceSheet";

const tok = (text: string, x: number, y: number, w = text.length * 10, page = 0): Token => ({ page, x, y, w, h: 12, text });

describe("원본 위 상자", () => {
  test("한 줄이 한 조각이면 번호 부분만 (글자 수 비율), 앞 글자 LPO_ 포함", () => {
    const [b] = codeSpots([tok("Item LPO_141828 Translation", 0, 100)], "LPO_141828");
    expect(b).toEqual({ page: 0, x: 50, y: 100, w: 100, h: 12 });
  });
  test("앞 글자가 따로 떨어진 조각이면 합친다, 더 긴 숫자 안의 6자리는 아니다", () => {
    const spots = codeSpots([tok("LPO", 0, 10, 30), tok("141828", 34, 10, 60), tok("91418280", 0, 50)], "141828");
    expect(spots).toEqual([{ page: 0, x: 0, y: 10, w: 94, h: 12 }]);
  });
  test("금액은 같은 줄 번호 오른쪽의 가장 오른쪽 같은 값, 없으면 아래쪽 같은 값", () => {
    const tokens = [
      tok("LPO_141828", 0, 10),
      tok("152.80", 200, 10),
      tok("152.80", 400, 10),
      tok("LPO_141829", 0, 40),
      tok("Total 99.50", 0, 300),
    ];
    const boxes = locateBoxes(tokens, [
      { code: "LPO_141828", amount: 152.8, kind: "hit" },
      { code: "LPO_141829", amount: 99.5, kind: "hit" },
      { code: "LPO_999999", amount: null, kind: "miss" },
    ]);
    expect(boxes.filter((b) => b.label.includes("금액")).map((b) => [b.x, b.y])).toEqual([
      [400, 10],
      [60, 300],
    ]);
    expect(boxes.filter((b) => b.kind === "hit").length).toBe(4);
  });
  test("찾지 못한 번호는 miss (주황 점선)", () => {
    const boxes = locateBoxes([tok("WPO-123456", 0, 0)], [{ code: "WPO_123456", amount: 5, kind: "miss" }]);
    expect(boxes.map((b) => b.kind)).toEqual(["miss"]);
  });
  test("천 단위 쉼표·통화 기호가 붙은 금액", () => {
    const boxes = locateBoxes([tok("141828", 0, 0, 60), tok("$1,383.29", 100, 0, 90)], [{ code: "141828", amount: 1383.29, kind: "hit" }]);
    expect(boxes.length).toBe(2);
  });
});

describe("엑셀 → 데이터 있는 범위만 한 쪽", () => {
  test("앞뒤 빈 행·열은 자르고 열 폭·행 높이·합친 칸", () => {
    const layout = layoutSheet(
      [
        { r: 3, c: 2, text: "PO" },
        { r: 3, c: 3, text: "" },
        { r: 4, c: 2, text: "LPO_141828" },
        { r: 4, c: 4, text: "152.8", align: "right" },
        { r: 5, c: 2, text: "Total" },
      ],
      (c) => (c === 2 ? 20 : undefined),
      () => undefined,
      ["B5:C5"],
    )!;
    expect(layout.cols).toEqual([0, colPx(20), colPx(20) + 64, colPx(20) + 128]);
    expect(layout.rows).toEqual([0, 20, 40, 60]);
    const total = layout.cells.find((c) => c.text === "Total")!;
    expect([total.x, total.y, total.w]).toEqual([0, 40, colPx(20) + 64]);
    expect(layout.merged).toHaveLength(1);
  });
  test("빈 시트는 없음, 범위·숫자 서식", () => {
    expect(layoutSheet([{ r: 1, c: 1, text: " " }], () => undefined, () => undefined, [])).toBeNull();
    expect(parseRange("$AA$10:B2")).toEqual({ r1: 2, c1: 2, r2: 10, c2: 27 });
    expect(rowPx(30)).toBe(40);
    expect(formatNumber(1383.5, "#,##0.00")).toBe("1,383.50");
    expect(formatNumber(81.134999, undefined)).toBe("81.135");
  });
});
