import { encodeFormula as storeCf, keepDropdownColor } from "../frontend/src/features/pmsheet/conditional";

const cols = { order: ["x", "y"], names: new Map<string, string>(), labels: new Map<string, string>() };

describe("조건부 서식: 소문자 열 문자·드롭다운 색 우선", () => {
  it("소문자 열 문자도 대문자와 같이 읽고 함수 이름은 그대로", () => {
    expect(storeCf("=b=today()", cols)).toBe(storeCf("=B=today()", cols));
    expect(storeCf("=$b3=TODAY()", cols)).toBe(storeCf("=$B3=TODAY()", cols));
  });
  it("드롭다운 색이 있으면 칸 색·글자 색만 뺀다", () => {
    expect(keepDropdownColor({ bg: "#f00", fg: "#fff", bold: true }, { bg: "#000" })).toEqual({ bold: true });
    expect(keepDropdownColor({ bg: "#f00" }, null)).toEqual({ bg: "#f00" });
    expect(keepDropdownColor({ bg: "#f00" }, { bg: null, fg: null })).toEqual({ bg: "#f00" });
  });
});
