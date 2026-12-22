import { finalRowHeight, neededHeight, resizeTargets, visualLines } from "../frontend/src/shared/sheetRowHeight";

describe("행 높이 — 줄 수", () => {
  it("빈 칸·한 줄은 1줄", () => {
    expect(visualLines("", 100, true)).toBe(1);
    expect(visualLines("abc", 100, false)).toBe(1);
  });
  it("줄바꿈 글자는 자동 줄바꿈이 꺼져 있어도 센다", () => {
    expect(visualLines("a\nb\nc", 100, false)).toBe(3);
    expect(visualLines("a\n\nb", 100, false)).toBe(3);
  });
  it("자동 줄바꿈이 켜지면 칸 폭에 맞게 접히는 줄도 센다", () => {
    expect(visualLines("가".repeat(20), 100, true)).toBeGreaterThan(2); // 한글 20자 ≈ 250px / 100px
    expect(visualLines("가".repeat(20), 400, true)).toBe(1);
    expect(visualLines("가".repeat(20) + "\n" + "나", 400, true)).toBe(2);
  });
  it("글자 크기가 크면 더 접힌다", () => {
    expect(visualLines("abcdefghij", 60, true, 22)).toBeGreaterThan(visualLines("abcdefghij", 60, true, 11));
  });
});

describe("행 높이 — 최종 높이", () => {
  it("한 줄이면 기본 높이 그대로", () => {
    expect(finalRowHeight(24, 1, undefined, 1)).toBe(24);
  });
  it("여러 줄이면 모든 줄이 보이게 키운다 (배율 곱함)", () => {
    expect(neededHeight(3, 1)).toBe(57);
    expect(finalRowHeight(24, 3, undefined, 1)).toBe(57);
    expect(finalRowHeight(24, 3, undefined, 2)).toBe(114);
  });
  it("끌어서 정한 높이는 글이 다 보이는 높이보다 낮아지지 않는다 (자동 높이 우선)", () => {
    expect(finalRowHeight(24, 3, 30, 1)).toBe(57);
    expect(finalRowHeight(24, 3, 100, 1)).toBe(100);
  });
  it("한 줄 행은 기본보다 낮게도 줄일 수 있다 (최저 14)", () => {
    expect(finalRowHeight(24, 1, 18, 1)).toBe(18);
    expect(finalRowHeight(24, 1, 4, 1)).toBe(14);
  });
  it("자동 높이에는 상한이 있다", () => {
    expect(neededHeight(500, 1)).toBe(400);
  });
});

describe("행·열 여러 개 같은 크기", () => {
  const ok = (id: string) => id !== "head" && !id.startsWith("fill");
  it("고른 것 안의 것을 끌면 고른 것 모두", () => {
    expect(resizeTargets("b", ["a", "b", "c"], ok)).toEqual(["a", "b", "c"]);
  });
  it("고르지 않은 것을 끌면 그것만", () => {
    expect(resizeTargets("z", ["a", "b"], ok)).toEqual(["z"]);
  });
  it("못 바꾸는 것(머리·채움)은 뺀다", () => {
    expect(resizeTargets("b", ["head", "b", "fill1"], ok)).toEqual(["b"]);
  });
});
