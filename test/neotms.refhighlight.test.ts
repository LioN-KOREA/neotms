// 수식 속 주소 색 표시 (팀장님 2026-12-24).
import { formulaRefs, inRect, refRect } from "../frontend/src/shared/sheetRefPick";

describe("수식 속 주소 찾기", () => {
  const texts = (v: string) => formulaRefs(v).map((r) => r.text);
  it("칸·범위·열 이름", () => {
    expect(texts("=SUM(E1:E5)+$C$3*[분량]")).toEqual(["E1:E5", "$C$3", "[분량]"]);
  });
  it("함수 이름·따옴표 글·수식 아닌 글은 뺀다", () => {
    expect(texts('=LOG10(3)&"A1"')).toEqual([]);
    expect(texts("A1+B2")).toEqual([]);
  });
  it("네모 안팎", () => {
    const r = refRect("B2:C4")!;
    expect([inRect("B2", r), inRect("C4", r), inRect("D2", r), inRect("B5", r)]).toEqual([true, true, false, false]);
  });
});
