// MICE 매니저도 프로젝트 PM 칸(총괄PM·담당PM)에 둘 수 있다 (팀장님 2026-12-10 — 김재윤-M1 총괄PM 입력 안 되던 문제).
import { readFileSync } from "node:fs";
import path from "node:path";

const dbops = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/staff/NeotmsAssignable.dbops.ts"), "utf8");

describe("MICE managers in the PM seats", () => {
  it("lists MICE managers among the PM candidates", () => {
    expect(dbops).toContain("OR (:attribute = :pm_attribute AND a.attribute IN (:imc_attribute, :mice_attribute))");
  });

  it("accepts a MICE manager as 총괄PM and as 담당PM on save", () => {
    expect(dbops.match(/a\.attribute IN \(:pm_attribute, :imc_attribute, :mice_attribute\)/g)).toHaveLength(2);
    expect(dbops.match(/param\("mice_attribute", NEOTMS_USER_ATTRIBUTE_MICE, "text"\)/g)).toHaveLength(3);
  });
});
