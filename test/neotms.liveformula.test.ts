import { decodeFormula, dropUnusedRids, encodeFormula, liveEvaluator, refToken } from "../frontend/src/features/pmsheet/liveFormula";
import { applySlots, insertSlots, liveFreeRows, placeInBlanks, setFreeValue } from "../frontend/src/features/pmsheet/freeRows";

const cols = ["a", "b", "c"];
const ctx = (rows: string[], expand = false) => ({
  colKey: (i: number) => cols[i],
  rowId: (n: number) => rows[n - 1],
  named: (label: string) => (label === "B" ? refToken("b", "j1") : undefined),
  expand,
});
const show = (stored: string, order: string[], rows: string[]) =>
  decodeFormula(stored, (k) => (order.includes(k) ? order.indexOf(k) : undefined), (id) => (rows.includes(id) ? rows.indexOf(id) + 1 : undefined));
const run = (values: Record<string, string>, rows: string[]) =>
  liveEvaluator({ cols, rows, stored: (r, c) => values[`${r}|${c}`] ?? "", format: (v) => String(v) });

test("addresses are stored by column key and row id, and follow moves", () => {
  const enc = encodeFormula('=SUM(A1:B2)+[B]&"A1"', ctx(["j1", "r:x"]));
  expect(enc).toEqual({ ok: true, text: '=SUM(⟦a|j1⟧:⟦b|r:x⟧)+⟦b|j1⟧&"A1"' });
  const stored = (enc as { text: string }).text;
  expect(show(stored, cols, ["new", "j1", "r:x"])).toBe('=SUM(A2:B3)+B2&"A1"');
  expect(show(stored, ["b", "a", "c"], ["j1", "r:x"])).toBe('=SUM(B1:A2)+A1&"A1"');
  expect(show(stored, cols, ["j1"])).toBe('=SUM(A1:#REF!)+B1&"A1"');
});

test("hidden targets keep their token; unknown addresses are refused; sorted ranges are expanded", () => {
  expect(decodeFormula("=⟦a|j1⟧", () => "hidden", () => 1)).toBe("=⟦a|j1⟧");
  expect(encodeFormula("=⟦a|j1⟧+A1", ctx(["j1"]))).toEqual({ ok: true, text: "=⟦a|j1⟧+⟦a|j1⟧" });
  expect(encodeFormula("=Z1", ctx(["j1"])).ok).toBe(false);
  expect(encodeFormula("=SUM(A1:A2)", ctx(["j2", "j1"], true))).toEqual({ ok: true, text: "=SUM(⟦a|j2⟧,⟦a|j1⟧)" });
});

test("values are recalculated, ranges follow stored order, loops and lost cells are errors", () => {
  const values: Record<string, string> = { "j1|a": "1", "r:x|a": "2", "j1|c": "=SUM(⟦a|j1⟧:⟦a|r:x⟧)", "j1|b": "=⟦c|j1⟧*2" };
  const at = run(values, ["j1", "f:1", "r:x"]);
  expect(at("j1", "b")).toEqual({ text: "6" });
  expect(run({ "j1|a": "=⟦a|j2⟧", "j2|a": "=⟦a|j1⟧" }, ["j1", "j2"])("j1", "a").error).toContain("자기 자신");
  // 같은 열의 다른 행은 도는 것이 아니다
  expect(run({ "j1|a": "=⟦a|j2⟧+1", "j2|a": "4" }, ["j1", "j2"])("j1", "a")).toEqual({ text: "5" });
  expect(run({ "j1|a": "=⟦a|gone⟧" }, ["j1"])("j1", "a").error).toContain("#REF!");
});

test("an empty row a formula points at keeps its id: it survives, moves, and is not reused for a new job", () => {
  const rows = [{ pos: 0, values: {}, rid: "x" }];
  expect(liveFreeRows(rows)).toHaveLength(1);
  expect(setFreeValue(setFreeValue(rows, 0, "a", "1"), 0, "a", "")).toEqual(rows);
  expect(applySlots(insertSlots(["f:0"], 0), rows).freeRows).toEqual([{ pos: 1, values: {}, rid: "x" }]);
  expect(placeInBlanks(["f:0", "f:1"], ["job"], rows)).toEqual(["f:0", "job"]);
});

test("lost cells show #REF!, and ids nobody points at are removed", () => {
  const at = run({ "j1|a": "=⟦a|gone⟧", "j1|b": "=⟦a|j1⟧+1" }, ["j1"]);
  expect(at("j1", "a").text).toBe("#REF!");
  expect(at("j1", "b").text).toBe("#REF!");
  const rows = [{ pos: 0, values: {}, rid: "used" }, { pos: 1, values: {}, rid: "old" }];
  expect(dropUnusedRids(rows, ["=⟦a|r:used⟧"])).toEqual([rows[0], { pos: 1, values: {} }]);
  expect(dropUnusedRids([rows[0]!], ["=⟦a|r:used⟧"])).toBeNull();
});
