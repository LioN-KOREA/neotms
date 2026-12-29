import { poMark } from "../frontend/src/features/pmsheet/poMark";
import { DEFAULT_SHEET_CF } from "../frontend/src/features/pmsheet/cfDefaults";
import { googleSheetRules } from "../frontend/src/features/pmsheet/cfPresets";
import { conditionalStyle } from "../frontend/src/features/pmsheet/conditional";

/* T·PO / E·PO 기본 글자와 미발행 빨간 음영 (팀장님 2026-12-29). */
test("PO 칸 기본 글자", () => {
  expect(poMark(true, false, "홍길동")).toBe("발행");
  expect(poMark(true, true, "홍길동")).toBe("발행");
  expect(poMark(false, true, "홍길동")).toBe("-");
  expect(poMark(false, true, "")).toBe("-");
  expect(poMark(false, false, "홍길동")).toBe("");
  expect(poMark(false, false, " ")).toBe("-");
});

let n = 0;
describe.each([
  ["기본값", DEFAULT_SHEET_CF.rules],
  ["구글 시트 규칙", googleSheetRules(() => `g${String(++n)}`)],
])("PO 미발행 음영 — %s", (_name, rules) => {
  const keys = ["translator", "trPo", "reviewer", "rvPo", "pmState"];
  const labels = new Map(keys.map((k) => [k, k]));
  test.each([
    ["translator", "trPo"],
    ["reviewer", "rvPo"],
  ])("%s", (nameKey, poKey) => {
    const bg = (name: string, po: string) => {
      const row: Record<string, string> = { [nameKey]: name, [poKey]: po };
      return conditionalStyle({
        rules: [...rules],
        colKey: poKey,
        read: (k) => ({ raw: row[k] ?? "", shown: row[k] ?? "" }),
        defaultKind: null,
        defaultState: null,
        defaults: false,
        now: new Date(2026, 11, 29, 14, 0),
        labels,
      })?.bg;
    };
    expect(bg("홍길동", "")).toBe("#FF0000");
    expect(bg("홍길동", "-")).toBeUndefined();
    expect(bg("홍길동", "발행")).toBeUndefined();
    expect(bg("", "-")).toBeUndefined();
  });
});
