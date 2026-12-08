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
    expect(deduct(won(100000), "none")).toMatchObject({ tax: 0n, after: won(100000) });
  });
  test("부가세 공제: 공급가 = 지출÷1.1 원 미만 반올림, 세액 = 나머지", () => {
    expect(deduct(won(110000), "vat")).toMatchObject({ tax: won(10000), after: won(100000) });
    expect(deduct(won(10000), "vat")).toMatchObject({ tax: won(909), after: won(9091) });
  });
  test("3.3%: 소득세 3%·지방소득세 0.3% 각각 10원 미만 절사", () => {
    // 1,234,567 → 소득세 37,037.01 → 37,030 / 지방 3,703 → 3,700
    expect(deduct(won(1234567), "wht")).toMatchObject({ incomeTax: won(37030), localTax: won(3700), tax: won(40730), after: won(1193837) });
    expect(deduct(won(1000000), "wht")).toMatchObject({ tax: won(33000), after: won(967000) });
  });
  test("3.3%: 소득세가 1,000원 미만이면 떼지 않는다 (소액부징수)", () => {
    expect(deduct(won(33000), "wht")).toMatchObject({ tax: 0n, after: won(33000) });
    expect(deduct(won(33334), "wht")).toMatchObject({ incomeTax: won(1000), localTax: won(100), tax: won(1100) });
  });
  test("저장된 율 → 공제 분류", () => {
    expect(deductFromRate("10")).toBe("vat");
    expect(deductFromRate("3.300")).toBe("wht");
    expect(deductFromRate(null)).toBe("none");
  });
});

describe("IMC — 추가 PM 은 대표 PM 과 동등 (db/031)", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
  test("범위·수락·시트·나의 업무가 추가 PM 배열을 본다", () => {
    expect(read("lambdas/neotms/nodejs/neotms/projects/NeotmsProject.dbops.ts")).toContain('"ANY(p.prj_pm_extra)"');
    expect(read("lambdas/neotms/nodejs/neotms/jobs/NeotmsJob.dbops.ts")).toContain('"ANY(j.job_pm_extra)"');
    expect(read("lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops.ts")).toContain(":staff_id = ANY(j.job_pm_extra)");
    expect(read("lambdas/neotms/nodejs/neotms/workspace/NeotmsWorkspace.dbops.ts")).toContain(":pm_id = ANY(p.prj_pm_extra)");
  });
  test("db/031 은 다시 실행해도 안전하다", () => {
    const sql = read("db/031_imc_forms.sql");
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS prj_pm_extra/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS job_subtasks/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS po_subtask/);
  });
});
