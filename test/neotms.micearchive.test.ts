// MICE 도 IMC 처럼 '완료' → [아카이빙] → '종료' (팀장님 2026-12-31).
import { buildMiceEstGrid, buildMiceSpendGrid } from "../frontend/src/features/imcsheet/miceGridModel";
import { buildMiceCostGrid } from "../frontend/src/features/imcsheet/costGridModel";
import { projectStatesFor } from "../frontend/src/apis/neotms.codes";
import { PmProjectStateSyncOps } from "../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops";

const base = { projectName: "컨퍼런스", sday: null, eday: null, today: "2026-12-31", jobs: [], subs: {}, mayEdit: true };
const meta = (archiveActive: boolean) => ({ code: "WPJ_1", rest: "총괄PM 김", state: archiveActive ? "완료" : "진행", archiveActive });

const grids = (on: boolean) => {
  const spendInput = { ...base, meta: meta(on), info: undefined, spend: [], budgetIncl: 0n, viewIncl: true, readAmount: (t: string) => t, readDay: () => null } as unknown as Parameters<typeof buildMiceSpendGrid>[0];
  return [
    buildMiceEstGrid({ ...base, meta: meta(on), info: undefined } as unknown as Parameters<typeof buildMiceEstGrid>[0]).rows,
    buildMiceSpendGrid(spendInput),
    buildMiceCostGrid({ ...base, meta: meta(on), spend: [], groups: [], signers: [] } as unknown as Parameters<typeof buildMiceCostGrid>[0]).rows,
  ];
};
const cellsOf = (rows: ReturnType<typeof buildMiceSpendGrid>) => Object.values(rows.find((r) => r.kind === "meta")!.cells);

describe("MICE 아카이빙", () => {
  it("완료·종료일 때만 시트 3장의 머리 행에 아카이빙 자리가 있고 진행 상태 칸은 남는다", () => {
    for (const rows of grids(true)) {
      expect(cellsOf(rows).filter((c) => c.role === "archive")).toHaveLength(1);
      expect(cellsOf(rows).filter((c) => c.role === "state")).toHaveLength(1);
    }
    for (const rows of grids(false)) expect(cellsOf(rows).some((c) => c.role === "archive")).toBe(false);
  });

  it("MICE 진행 상태 목록은 IMC 와 같다", () => {
    expect(projectStatesFor(true).map((o) => o.value)).toEqual(["견적", "진행", "완료", "보류", "취소", "종료"]);
  });
});

describe("PM 시트의 상태 반영은 IMC·MICE 의 완료·종료를 납품으로 되돌리지 않는다", () => {
  const op = PmProjectStateSyncOps("1", "me");
  const value = (name: string) => JSON.stringify(op.parameters!.find((p) => p.name === name));

  it("IMC·MICE 에는 완료를 적고, 이미 완료·종료면 끝난 상태를 다시 쓰지 않는다", () => {
    expect(op.sql).toContain("IN ('IMC', 'MICE') THEN :st_imc_done ELSE d.s END");
    expect(op.sql).toContain("NOT (d.s = :st_done AND COALESCE(p.prj_state, '') IN (:st_imc_done, :st_imc_ended))");
    expect(value("st_imc_done")).toContain("완료");
    expect(value("st_imc_ended")).toContain("종료");
  });
});
