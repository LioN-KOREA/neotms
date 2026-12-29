import { FORMULA_FUNCTIONS, callAt, suggestAt } from "../frontend/src/shared/formulaHelp";
import { evaluateImcFormula } from "../frontend/src/features/imcsheet/imcFormula";

/* 수식 안내와 VLOOKUP (팀장님 2026-12-29). */
test("함수 이름 후보", () => {
  expect(suggestAt("=SU", 3)).toEqual({ from: 1, names: ["SUM"] });
  expect(suggestAt("=IF(A1>0,ro", 11)?.names).toEqual(["ROUND", "ROUNDDOWN", "ROUNDUP"]);
  expect(suggestAt('="su', 4)).toBeNull();
  expect(suggestAt("=A1", 3)).toBeNull();
  expect(suggestAt("SU", 2)).toBeNull();
});

test("지금 적는 자리", () => {
  expect(callAt("=VLOOKUP(", 9)).toEqual({ name: "VLOOKUP", arg: 0 });
  expect(callAt('=IF(SUM(A1,B1)>0,"a,b",', 23)).toEqual({ name: "IF", arg: 2 });
  expect(callAt("=IF((A1+1)>0,", 13)).toEqual({ name: "IF", arg: 1 });
  expect(callAt("=SUM(A1)", 8)).toBeNull();
});

/* A1:B3 = 10 가 / 20 나 / 30 다 */
const cells = [[10, "가"], [20, "나"], [30, "다"]];
const run = (f: string) => evaluateImcFormula(f, { cell: (c, r) => cells[r]?.[c] ?? "" });

test("VLOOKUP", () => {
  expect(run("=VLOOKUP(20,A1:B3,2,FALSE)")).toEqual({ ok: true, value: "나" });
  expect(run("=VLOOKUP(25,A1:B3,2)")).toEqual({ ok: true, value: "나" });
  expect(run("=VLOOKUP(25,A1:B3,2,FALSE)").ok).toBe(false);
  expect(run("=VLOOKUP(5,A1:B3,2)").ok).toBe(false);
  expect(run("=VLOOKUP(20,A1:B3,3)").ok).toBe(false);
  expect(run('=IFERROR(VLOOKUP(99,A1:B3,2,FALSE),"없음")')).toEqual({ ok: true, value: "없음" });
});

test("안내하는 함수는 모두 계산기가 안다", () => {
  for (const name of Object.keys(FORMULA_FUNCTIONS)) {
    const r = run(`=${name}(A1,A1:B3,1)`);
    expect(r.ok ? "" : r.reason).not.toContain("모르는 함수");
  }
});

test("겹쳐 쓴 수식 — IF 는 고른 쪽만 계산", () => {
  expect(run('=IF(AND(A1>5,OR(B1="가",B2="x")),"맞음","아님")')).toEqual({ ok: true, value: "맞음" });
  expect(run('=IF(OR(A1>50,A2>50),1,IF(A3>25,2,3))')).toEqual({ ok: true, value: 2 });
  expect(run('=IF(A1=10,0,100/0)')).toEqual({ ok: true, value: 0 });
  expect(run('=IF(A1=0,100/0,VLOOKUP(20,A1:B3,2,FALSE))')).toEqual({ ok: true, value: "나" });
  expect(run('=IF(A1>0,SUM(A1:A3)+MAX(A1,A2),VLOOKUP(99,A1:B3,2,FALSE))')).toEqual({ ok: true, value: 80 });
});
