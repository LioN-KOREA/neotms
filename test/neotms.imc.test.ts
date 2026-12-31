import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  centsToText,
  deduct,
  deductFromRate,
  faceSupply,
  imcFieldCode,
  isBlankSubtask,
  isImcProject,
  kindFieldCode,
  kindOfField,
  realSupply,
  nextProjectKind,
  subtaskDiff,
  subtaskTotals,
  toCents,
  withVat,
} from "../frontend/src/features/imc/imc";

/* IMC 사용자 화면 (팀장님 2026-12-07, db/031). */

const won = (n: number) => BigInt(Math.round(n * 100));

describe("IMC — 프로젝트 분야", () => {
  const codes = [
    { code: "F1", codeName: "번역", codeParent: "PRJCAT" },
    { code: "F4", codeName: "IMC", codeParent: "PRJCAT" },
    { code: "IMC", codeName: "IMC", codeParent: "JOBTYPE" },
  ] as never[];
  test("PRJCAT 안에서 이름이 IMC 인 코드를 찾는다 (환경마다 코드가 달라도)", () => {
    expect(imcFieldCode(codes)).toBe("F4");
    expect(isImcProject("F4", codes)).toBe(true);
    expect(isImcProject("F1", codes)).toBe(false);
    expect(isImcProject(null, codes)).toBe(false);
  });
});

describe("프로젝트 창 모양 토글 (팀장님 2026-12-08)", () => {
  const codes = [
    { code: "F1", codeName: "번역", codeParent: "PRJCAT" },
    { code: "F4", codeName: "IMC", codeParent: "PRJCAT" },
    { code: "F5", codeName: "MICE", codeParent: "PRJCAT" },
  ] as never[];
  test("번역 → IMC → MICE → 번역 순서로 돈다", () => {
    expect(nextProjectKind("translation")).toBe("imc");
    expect(nextProjectKind("imc")).toBe("mice");
    expect(nextProjectKind("mice")).toBe("translation");
  });
  test("모양마다 같은 이름의 분야 코드가 기본값", () => {
    expect(kindFieldCode("translation", codes)).toBe("F1");
    expect(kindFieldCode("imc", codes)).toBe("F4");
    expect(kindFieldCode("mice", codes)).toBe("F5");
    expect(kindFieldCode("mice", [] as never[])).toBeNull();
  });
  test("수정 창은 저장된 분야로 처음 모양을 정한다", () => {
    expect(kindOfField("F4", codes)).toBe("imc");
    expect(kindOfField("F5", codes)).toBe("mice");
    expect(kindOfField("F1", codes)).toBe("translation");
    expect(kindOfField("기술·공학", codes)).toBe("translation");
    expect(kindOfField(null, codes)).toBe("translation");
  });
});

describe("IMC — 세부작업 계산", () => {
  test("실 예산도 포함가로 넣으면 공급가로 바꿔 차액·합계를 낸다 (2026-12-08)", () => {
    expect(realSupply({ real: "11000", realVatIncl: true })).toBe(won(10000));
    expect(realSupply({ real: "5000" })).toBe(won(5000));
    const row = { major: "a", minor: "b", face: "22000", faceVatIncl: true, real: "11000", realVatIncl: true };
    expect(subtaskDiff(row)).toBe(won(10000));
    expect(subtaskTotals([row]).real).toBe(won(10000));
  });
  test("액면 예산 포함가는 홈택스 방식으로 공급가가 된다", () => {
    expect(faceSupply({ face: "11000", faceVatIncl: true })).toBe(won(10000));
    expect(faceSupply({ face: "10000", faceVatIncl: true })).toBe(won(9091));
    expect(faceSupply({ face: "5000", faceVatIncl: false })).toBe(won(5000));
    expect(faceSupply({ face: "", faceVatIncl: false })).toBeNull();
  });
  test("차액 = 액면(공급가) − 실 예산, 합계", () => {
    const rows = [
      { major: "온라인", minor: "배너", face: "1,100,000", faceVatIncl: true, real: "800000" },
      { major: "오프라인", minor: "인쇄", face: "500000", faceVatIncl: false, real: "600000" },
    ];
    expect(subtaskDiff(rows[0]!)).toBe(won(200000));
    expect(subtaskDiff(rows[1]!)).toBe(won(-100000));
    expect(subtaskTotals(rows)).toEqual({ face: won(1500000), real: won(1400000), diff: won(100000) });
    expect(withVat(won(1500000))).toBe(won(1650000));
  });
  test("빈 줄은 저장하지 않는다", () => {
    expect(isBlankSubtask({ major: " ", minor: "", face: "", faceVatIncl: false, real: null })).toBe(true);
    expect(isBlankSubtask({ major: "", minor: "", face: "1", faceVatIncl: false, real: null })).toBe(false);
  });
  test("금액 글자 ↔ 센트", () => {
    expect(toCents("1,234.5")).toBe(123450n);
    expect(centsToText(123450n)).toBe("1234.5");
    expect(centsToText(-500n)).toBe("-5");
    expect(toCents("abc")).toBeNull();
  });
});

describe("IMC PO — 공제 (홈택스 방식)", () => {
  test("미공제는 그대로", () => {
    expect(deduct(won(100000), "none", "2026-12-31")).toMatchObject({ tax: 0n, after: won(100000) });
  });
  test("부가세 공제: 공급가 = 지출÷1.1 원 미만 반올림, 세액 = 나머지", () => {
    expect(deduct(won(110000), "vat", "2026-12-31")).toMatchObject({ tax: won(10000), after: won(100000) });
    expect(deduct(won(10000), "vat", "2026-12-31")).toMatchObject({ tax: won(909), after: won(9091) });
  });
  test("3.3%: 소득세 3%·지방소득세 0.3% 각각 10원 미만 절사", () => {
    // 1,234,567 → 소득세 37,037.01 → 37,030 / 지방 3,703 → 3,700
    expect(deduct(won(1234567), "wht", "2026-12-31")).toMatchObject({ incomeTax: won(37030), localTax: won(3700), tax: won(40730), after: won(1193837) });
    expect(deduct(won(1000000), "wht", "2026-12-31")).toMatchObject({ tax: won(33000), after: won(967000) });
  });
  test("3.3%: 소액부징수 없이 10원 미만만 절사 (2026-12-31)", () => {
    expect(deduct(won(33000), "wht", "2026-12-31")).toMatchObject({ incomeTax: won(990), localTax: won(90), tax: won(1080) });
    expect(deduct(won(300), "wht", "2026-12-31")).toMatchObject({ tax: 0n, after: won(300) });
  });
  test("저장된 율 → 공제 분류", () => {
    expect(deductFromRate("10")).toBe("vat");
    expect(deductFromRate("3.300")).toBe("wht");
    expect(deductFromRate(null)).toBe("none");
  });
});

describe("IMC — 추가 PM 은 대표 PM 과 동등 (db/031)", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
  /*
   * 네 번째로 PO 기준 워크시트(workspace/)도 확인했었다. 그 화면은 POC 였고 지금의 '나의 업무'
   * (pmsheet/)가 대신하게 되어 테이블·모듈과 함께 지웠으므로, 바로 아래 세 번째 줄이 '나의 업무'
   * 쪽 확인이다.
   */
  test("범위·수락·시트가 추가 PM 배열을 본다", () => {
    expect(read("lambdas/neotms/nodejs/neotms/projects/NeotmsProject.dbops.ts")).toContain('"ANY(p.prj_pm_extra)"');
    expect(read("lambdas/neotms/nodejs/neotms/jobs/NeotmsJob.dbops.ts")).toContain('"ANY(j.job_pm_extra)"');
    expect(read("lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops.ts")).toContain(":staff_id = ANY(j.job_pm_extra)");
  });
  test("세 칸이 스키마에 있고, 배열·JSON 쪽은 비어 있어도 NULL 이 아니다", () => {
    /*
     * db/031 이 세 칸을 ADD COLUMN IF NOT EXISTS 로 더했고 스쿼시가 001 로 접었다. 남겨야 할 것은
     * 기본값이다 — `prj_pm_extra` 와 `job_subtasks` 가 NULL 이 될 수 있으면 `= ANY(...)` 와
     * `jsonb_array_elements` 가 행을 조용히 빠뜨린다. 추가 PM 이 없는 프로젝트는 빈 배열이지
     * "모르는 값"이 아니다.
     */
    const sql = read("db/001_schemas.sql");
    expect(sql).toMatch(/prj_pm_extra\s+bigint\[\] NOT NULL DEFAULT '\{\}'::bigint\[\]/);
    expect(sql).toMatch(/job_subtasks\s+jsonb NOT NULL DEFAULT '\[\]'::jsonb/);
    // PO 쪽은 자유 텍스트 한 칸이라 비어 있는 것과 없는 것이 같은 뜻이다.
    expect(sql).toMatch(/po_subtask\s+text,/);
  });
});

/* 세부작업 엑셀 표 (팀장님 2026-12-08) — 붙여넣기·끌어서 복사(그대로). */
import { dayLabel, fillPoLines, lineIso, withDay } from "../frontend/src/features/imc/poGrid";
import { normalizeDay } from "../frontend/src/features/payment/settlePaste";
import { deleteSubtaskRows, fillSubtasks, fillTarget, insertSubtaskRows, isMultiCellPaste, pasteSubtasks } from "../frontend/src/features/imc/subtaskGrid";

describe("IMC — 세부작업 엑셀 표", () => {
  const row = (major: string, face = "") => ({ major, minor: "", face, faceVatIncl: false, real: "", realVatIncl: false });
  test("엑셀에서 복사한 칸들을 고른 칸부터 그대로 넣고, 모자란 줄은 늘린다", () => {
    const out = pasteSubtasks([row("")], 0, 0, "인쇄\t포스터\t1,100,000\t₩900,000\n행사\t부스\t2000000원\t\n", { face: true, real: false });
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ major: "인쇄", minor: "포스터", face: "1100000", real: "900000" });
    expect(out[1]).toMatchObject({ major: "행사", minor: "부스", face: "2000000", faceVatIncl: true });
  });
  test("넘치는 열은 버리고, 금액이 아닌 글은 금액 칸에 넣지 않는다", () => {
    const out = pasteSubtasks([row("a", "5")], 0, 2, "협의\t100\t남는 칸", { face: false, real: false });
    expect(out[0]).toMatchObject({ major: "a", face: "5", real: "100" });
  });
  test("한 칸짜리 붙여넣기는 보통 입력으로 둔다", () => {
    expect(isMultiCellPaste("1,000\n")).toBe(false);
    expect(isMultiCellPaste("a\tb")).toBe(true);
  });
  test("끌어서 복사는 같은 값을 그대로 (번호가 늘지 않음)", () => {
    const rows = [row("인쇄", "100"), row(""), row("")];
    const out = fillSubtasks(rows, { r: 0, c: 2 }, { r: 2, c: 2 });
    expect(out.map((r) => r.face)).toEqual(["100", "100", "100"]);
    expect(out.map((r) => r.major)).toEqual(["인쇄", "", ""]);
    expect(fillTarget({ r: 0, c: 0 }, { r: 3, c: 1 })).toEqual({ r: 3, c: 0 });
    expect(fillTarget({ r: 0, c: 0 }, { r: 0, c: 2 })).toEqual({ r: 0, c: 2 });
  });
  test("우클릭 행 삽입·삭제 (고른 행 수만큼)", () => {
    const rows = [row("a"), row("b"), row("c")];
    const ins = insertSubtaskRows(rows, 1, 2, { face: true, real: true });
    expect(ins.map((r) => r.major)).toEqual(["a", "", "", "b", "c"]);
    expect(ins[1]).toMatchObject({ faceVatIncl: true, realVatIncl: true });
    expect(insertSubtaskRows(rows, 3, 1, { face: false, real: false }).map((r) => r.major)).toEqual(["a", "b", "c", ""]);
    expect(deleteSubtaskRows(rows, new Set([0, 2])).map((r) => r.major)).toEqual(["b"]);
  });
});

describe("IMC PO 표 끌어서 복사", () => {
  const L = (jobId: string, subtask = "", amount = "") => ({ jobId, subtask, day: "", amount, kind: "none" as const });
  test("같은 열 위·아래로 그대로, 작업은 소분류와 같이", () => {
    const lines = [L("j1", "s1", "100"), L("j2"), L("j3")];
    // 열: 작업 0 · 소분류 1 · 지출일자 2 · 지출내역 3 (2026-12-08 추가) · 지출금액 4 · 공제 분류 5
    expect(fillPoLines(lines, { r: 0, c: 4 }, 2).map((l) => l.amount)).toEqual(["100", "100", "100"]);
    expect(fillPoLines([{ ...lines[0]!, memo: "점심" }, L("j2")], { r: 0, c: 3 }, 1).map((l) => l.memo)).toEqual(["점심", "점심"]);
    const j = fillPoLines(lines, { r: 0, c: 0 }, 1);
    expect(j[1]).toMatchObject({ jobId: "j1", subtask: "s1" });
    expect(j[2]!.jobId).toBe("j3");
    expect(fillPoLines(lines, { r: 2, c: 0 }, 0).map((l) => l.jobId)).toEqual(["j3", "j3", "j3"]);
  });
});

describe("IMC PO 지출일자 — 칸을 떠나면 mm월 dd일", () => {
  const read = (t: string) => normalizeDay(t, 2026);
  const L = { jobId: "", subtask: "", day: "", amount: "", kind: "vat" as const };
  test("여러 모양 → 12월 07일, 해는 iso 에", () => {
    for (const t of ["20261207", "1207", "12/07", "12/7", "2026-12-07", "2026.12.07", "12월 7일", "12월 07일", "2026년 12월 7일"]) {
      expect([t, withDay(L, t, read)]).toEqual([t, { ...L, day: "12월 07일", iso: "2026-12-07" }]);
    }
    expect(dayLabel("2025-01-05")).toBe("01월 05일");
    const past = withDay(L, "2025-12-30", read);
    expect(lineIso(past, read)).toBe("2025-12-30");
    expect(lineIso({ ...past, day: "12월 31일" }, read)).toBe("2026-12-31");
    expect(withDay(L, "아무거나", read)).toEqual({ ...L, day: "아무거나", iso: undefined });
    // 해까지 친 날짜는 칸을 다시 오가도(보이는 글 '12월 08일' 을 다시 읽어도) 그 해를 지킨다 (2026-12-08).
    const typed = withDay(L, "25-12-08", read);
    expect(typed).toEqual({ ...L, day: "12월 08일", iso: "2025-12-08" });
    expect(withDay(typed, typed.day, read).iso).toBe("2025-12-08");
    expect(withDay(typed, "12월 08일 ", read).iso).toBe("2025-12-08");
    expect(lineIso(withDay(typed, typed.day, read), read)).toBe("2025-12-08");
    // 다른 날을 해 없이 새로 치면 올해
    expect(withDay(typed, "12-09", read).iso).toBe("2026-12-09");
  });
});
