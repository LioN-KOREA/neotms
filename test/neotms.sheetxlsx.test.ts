// 시트 엑셀 다운로드 (팀장님 2026-12-09) — 화면 칸 → 엑셀 칸 바꾸기.
import { colWidthChars, cssColorToArgb, fontPx, numberOf, rowHeightPt, safeSheetName, toXlsxCell, xlsxFileName } from "../frontend/src/shared/sheetXlsxModel";

describe("색·크기 읽기", () => {
  it("CSS 색 → ARGB", () => {
    expect(cssColorToArgb("#fff")).toBe("FFFFFFFF");
    expect(cssColorToArgb("#BFBFBF")).toBe("FFBFBFBF");
    expect(cssColorToArgb("rgb(255, 0, 16)")).toBe("FFFF0010");
    expect(cssColorToArgb("rgba(0,0,0,0)")).toBeNull();
    expect(cssColorToArgb("transparent")).toBeNull();
    expect(cssColorToArgb("linear-gradient(90deg, #ff0000 0%, #00ff00 100%)")).toBe("FFFF0000");
    expect(cssColorToArgb(undefined)).toBeNull();
  });
  it("글자 크기 px", () => {
    expect(fontPx("calc(11px * var(--pm-zoom, 1))")).toBe(11);
    expect(fontPx("13px")).toBe(13);
    expect(fontPx(14)).toBe(14);
    expect(fontPx("1em")).toBeNull();
  });
  it("폭·높이는 확대를 되돌리고 4/3 배", () => {
    expect(colWidthChars(105, 1)).toBe(20);
    expect(colWidthChars(210, 2)).toBe(20);
    expect(rowHeightPt(24, 1)).toBe(24);
  });
});

describe("숫자 모양", () => {
  it("쉼표 숫자·소수·백분율은 엑셀 숫자로", () => {
    expect(numberOf("1,234,567")).toEqual({ value: 1234567, numFmt: "#,##0" });
    expect(numberOf("-1,234.5")).toEqual({ value: -1234.5, numFmt: "#,##0.0" });
    expect(numberOf("42")).toEqual({ value: 42, numFmt: "0" });
    expect(numberOf("40%")).toEqual({ value: 0.4, numFmt: "0%" });
    expect(numberOf("-5%")).toEqual({ value: -0.05, numFmt: "0%" });
  });
  it("날짜·코드·전화·앞자리 0 은 글자 그대로", () => {
    for (const t of ["12/9", "2026-12-09", "WPJ_000001", "010-1234-5678", "0012", "12월 2주차", "1,23", "1234567890123456"]) expect(numberOf(t)).toBeNull();
  });
});

describe("칸 바꾸기", () => {
  it("굵게·기울임·밑줄·취소선·색·크기·음영·테두리·맞춤", () => {
    const x = toXlsxCell(
      {
        type: "sheet",
        text: "완료",
        style: { background: "#BFBFBF", color: "#202124", border: { top: { color: "#ff0000", width: "2px", style: "solid" }, left: { color: "#000", width: "1px", style: "dashed" } } },
        inner: { fontWeight: 700, fontStyle: "italic", textDecoration: "underline line-through", color: "#0070C0", fontSize: "calc(14px * var(--pm-zoom, 1))", justifyContent: "center", textAlign: "center", alignItems: "flex-start" },
        wrap: "wrap",
      },
      "https://x.test",
    );
    expect(x.value).toBe("완료");
    expect(x.font).toEqual({ name: "맑은 고딕", size: 14, bold: true, italic: true, underline: true, strike: true, color: "FF0070C0" });
    expect(x.fill).toBe("FFBFBFBF");
    expect(x.border).toEqual({ top: { style: "medium", color: "FFFF0000" }, left: { style: "dashed", color: "FF000000" } });
    expect(x.align).toEqual({ horizontal: "center", vertical: "top", wrapText: true });
  });
  it("숫자 칸은 숫자+모양, 앱 안 링크는 전체 주소, 메모·합침", () => {
    const n = toXlsxCell({ text: "4,000,000" }, "https://x.test");
    expect(n.value).toBe(4000000);
    expect(n.numFmt).toBe("#,##0");
    expect(n.align.horizontal).toBe("right");
    const l = toXlsxCell({ text: "WPJ_000001", href: "/projects/32", internal: true, note: "메모", colspan: 3 }, "https://x.test/");
    expect(l.link).toBe("https://x.test/projects/32");
    expect(l.note).toBe("메모");
    expect(l.colspan).toBe(3);
  });
  it("덧붙임·꼬리표는 다른 색 글, 머리글은 굵게 가운데, 단추 칸은 빈칸", () => {
    const r = toXlsxCell({ text: "3.3%", badge: { text: "소액부징수", tone: "tag" }, extra: "추가" }, "");
    expect(r.rich).toEqual([{ text: "3.3%" }, { text: " 추가", color: "FF1A73E8" }, { text: " [소액부징수]", color: "FF8A5A00" }]);
    const h = toXlsxCell({ type: "sheetHeader", text: "순번" }, "");
    expect(h.font.bold).toBe(true);
    expect(h.align.horizontal).toBe("center");
    expect(toXlsxCell({ text: "산출내역서 생성", buttonOnly: true }, "").value).toBeNull();
    expect(toXlsxCell(null, "").value).toBeNull();
  });
});

describe("이름", () => {
  it("엑셀 탭 이름·파일 이름", () => {
    expect(safeSheetName("a/b:c[1]*?")).toBe("a-b-c-1---");
    expect(safeSheetName("가".repeat(40)).length).toBe(31);
    expect(xlsxFileName(["대시보드(IMC)", "IMC 2팀", "2026년"], new Date("2026-12-09T03:00:00Z"))).toBe("대시보드(IMC)_IMC 2팀_2026년_20261209.xlsx");
    expect(xlsxFileName(["", null], new Date("2026-12-09T03:00:00Z"))).toBe("시트_20261209.xlsx");
  });
});
