import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";
import { STAFF_POSITIONS, joinTeams, splitTeams, staffRank } from "../lambdas/neotms/nodejs/neotms/neotms.schemas";
import { STAFF_POSITIONS as FRONT_POSITIONS } from "../frontend/src/apis/neotms.types";
import { mayEditImcSheet } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcSheet";
import { inTeam } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcDashboard.dbops";
import { completeTeam, splitTeams as frontSplitTeams, teamLists, typingTeam } from "../frontend/src/features/staff/teamSuggest";
import { teamLeadOf } from "../frontend/src/features/projects/miceForm";
import { l10nMailBody } from "../frontend/src/features/projects/billingRequestMail";

const source = (relative: string) => readFileSync(path.join(__dirname, "..", relative), "utf8");

/*
 * 국장 (팀장님 2026-12-31) and the comma-separated staff.mgr_team that came with it.
 *
 * Both halves of this are makeshifts with a planned replacement (L1..L6 codes for the ranks, real
 * team/국/사업부 tables for the teams), so what these tests pin is the part that must not break on
 * the way there: the two position lists stay identical and in the same order, seniority is read by
 * rank rather than by name, and one comma means the same thing to the screen, the API and the SQL.
 */

describe("직위 목록", () => {
  it("국장 is between 팀장 and 이사", () => {
    expect([...STAFF_POSITIONS]).toEqual(["매니저", "파트장", "팀장", "국장", "이사", "대표"]);
    expect(staffRank("팀장")).toBeLessThan(staffRank("국장"));
    expect(staffRank("국장")).toBeLessThan(staffRank("이사"));
  });

  // The frontend keeps its own copy (it has no import path into lambdas/). A list that drifts shows
  // up as a rank missing from one dropdown, which is exactly how 국장 arrived: backend first.
  it("the frontend list is the same list, in the same order", () => {
    expect([...FRONT_POSITIONS]).toEqual([...STAFF_POSITIONS]);
  });

  // TEAM_LEADER_RANK is derived from the list, so inserting 국장 above 팀장 must not have promoted
  // or demoted anybody. A literal 2 would have gone on passing this file and failing in production.
  it("'팀장 이상' still starts at 팀장, and 국장 clears it", () => {
    const imc = { admin: false, imc: true, involved: false };
    expect(mayEditImcSheet({ ...imc, position: "파트장" })).toBe(false);
    expect(mayEditImcSheet({ ...imc, position: "팀장" })).toBe(true);
    expect(mayEditImcSheet({ ...imc, position: "국장" })).toBe(true);
    expect(mayEditImcSheet({ ...imc, position: "이사" })).toBe(true);
  });

  it("an older free-text title is still rank -1, not rank 0", () => {
    expect(staffRank("PM")).toBe(-1);
    expect(staffRank(null)).toBe(-1);
    expect(mayEditImcSheet({ admin: false, imc: true, involved: false, position: "PM" })).toBe(false);
  });

  // The L1..L6 migration is planned, not done. These two places are where it lands; the test is
  // here so the plan is findable from the code rather than only from a commit message.
  it("the L1..L6 plan is written down where the list is", () => {
    expect(source("lambdas/neotms/nodejs/neotms/neotms.schemas.ts")).toContain("L1..L6");
    expect(source("lambdas/neotms/nodejs/auth/NeotmsAuthorities.ts")).toContain('"L3"');
  });
});

describe("팀 — 쉼표로 이은 여러 팀", () => {
  it("splits, trims, drops blanks and repeats", () => {
    expect(splitTeams("MICE 1팀, MICE 2팀")).toEqual(["MICE 1팀", "MICE 2팀"]);
    expect(splitTeams("  MICE 1팀 ,,MICE 2팀 , MICE 1팀 ")).toEqual(["MICE 1팀", "MICE 2팀"]);
    expect(splitTeams("PM1팀")).toEqual(["PM1팀"]);
    expect(splitTeams("")).toEqual([]);
    expect(splitTeams(null)).toEqual([]);
    expect(splitTeams(" , ")).toEqual([]);
  });

  it("joins back to the stored spelling, and no teams is null", () => {
    expect(joinTeams(["MICE 1팀", "MICE 2팀"])).toBe("MICE 1팀, MICE 2팀");
    expect(joinTeams([])).toBeNull();
    // What the 사용자 관리 screen stores is the normalised round trip, so two spellings of one fact
    // cannot both reach the database and show up twice in the administrator's team picker.
    expect(joinTeams(splitTeams("MICE 1팀 ,MICE 2팀"))).toBe("MICE 1팀, MICE 2팀");
    expect(joinTeams(splitTeams("  "))).toBeNull();
  });

  it("the screen's own copy of the rule agrees with the server's", () => {
    for (const raw of ["MICE 1팀, MICE 2팀", " A ,, B , A ", "PM1팀", "", " , "]) {
      expect(frontSplitTeams(raw)).toEqual(splitTeams(raw));
    }
  });

  it("the staff screen writes the normalised value", () => {
    expect(source("lambdas/neotms/nodejs/neotms/staff/NeotmsStaffAdmin.dbops.ts")).toContain("joinTeams(splitTeams(i.team))");
  });
});

describe("팀 소속 검사 SQL", () => {
  // inTeam is the one restatement of the comma rule in SQL. It has to be a membership test: an
  // equality test on the whole column returns nothing - silently - the day somebody gets a second team.
  it("tests membership, not equality, and takes the alias it is given", () => {
    const sql = inTeam("t");
    expect(sql).toContain("string_to_array");
    expect(sql).toContain("unnest");
    expect(sql).toContain("t.mgr_team");
    expect(sql).toContain("btrim(mt.name) = :team");
    expect(inTeam("s")).toContain("s.mgr_team");
    expect(sql).not.toMatch(/btrim\(t\.mgr_team\)\s*=\s*:team/);
  });

  it("every place that filters staff by team goes through it", () => {
    const dbops = source("lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcDashboard.dbops.ts");
    expect(dbops).not.toMatch(/btrim\([a-z]+\.mgr_team\)\s*=\s*:team/);
    expect(dbops.match(/\$\{inTeam\("[a-z]+"\)\}/g)).toHaveLength(2);
  });
});

describe("팀 칸 — 마지막 조각만 고친다", () => {
  it("reads the segment after the last comma", () => {
    expect(typingTeam("MICE 1팀, MI")).toBe(" MI");
    expect(typingTeam("MI")).toBe("MI");
    expect(typingTeam("MICE 1팀,")).toBe("");
  });

  it("completes that segment and leaves what is already typed alone", () => {
    expect(completeTeam("MICE 1팀, MI", "MICE 2팀")).toBe("MICE 1팀, MICE 2팀");
    expect(completeTeam("MI", "MICE 1팀")).toBe("MICE 1팀");
    expect(completeTeam("MICE 1팀,", "MICE 2팀")).toBe("MICE 1팀, MICE 2팀");
  });

  it("offers one row per team, not one per spelling", () => {
    const rows = [
      { team: "MICE 1팀, MICE 2팀", roleId: "mice" },
      { team: "MICE 2팀", roleId: "mice" },
      { team: "PM1팀", roleId: "pm" },
    ];
    expect(teamLists(rows, "mice").sameRole).toEqual(["MICE 1팀", "MICE 2팀"]);
    expect(teamLists(rows, "mice").others).toEqual(["PM1팀"]);
  });
});

describe("여러 팀일 때 나머지 화면", () => {
  const people = [
    { id: "1", name: "가", mgrId: "a", roleName: "MICE", team: "MICE 1팀", position: "팀장" },
    { id: "2", name: "나", mgrId: "b", roleName: "MICE", team: "MICE 2팀", position: "팀장" },
    { id: "3", name: "다", mgrId: "c", roleName: "MICE", team: "MICE 1팀", position: "매니저" },
  ];

  // MICE 프로젝트 창의 총괄PM 기본값. 두 칸을 그대로 비교하면 국장이 등록할 때만 조용히 빈칸이 된다.
  it("국장이 등록해도 총괄PM 기본값이 찾혀진다 — 적은 순서대로 첫 팀", () => {
    expect(teamLeadOf(people, "MICE 1팀")?.id).toBe("1");
    expect(teamLeadOf(people, "MICE 1팀, MICE 2팀")?.id).toBe("1");
    expect(teamLeadOf(people, "MICE 2팀, MICE 1팀")?.id).toBe("2");
    // 팀장이 없는 팀만 가지면 여전히 빈칸
    expect(teamLeadOf(people, "MICE 9팀")).toBeNull();
    expect(teamLeadOf(people, "MICE 9팀, MICE 2팀")?.id).toBe("2");
    expect(teamLeadOf(people, null)).toBeNull();
  });

  // 후보 쪽이 여러 팀에 걸쳐 있어도 마찬가지 — 국장이 팀장을 격하는 팀은 없지만 한 사람이 두 팀의 팀장일 수 있다.
  it("후보의 팀도 쉼표로 읽는다", () => {
    const both = [{ id: "9", name: "두팀장", mgrId: "z", roleName: "MICE", team: "MICE 3팀, MICE 4팀", position: "팀장" }];
    expect(teamLeadOf(both, "MICE 4팀")?.id).toBe("9");
  });

  // 고객에게 나가는 메일에는 한 팀만 — '… 1팀, … 2팀 홍길동입니다' 는 쓸 수 없다.
  it("청구 요청 메일 서명은 첫 팀만 쓴다", () => {
    const facts = {
      customer: "에이사",
      dueDay: "2026-12-31",
      today: "2026-12-31",
      basis: "supply" as const,
      amount: 1000,
      amountVat: 100,
      contactName: null,
      contactEmail: null,
      name: "홍길동",
      team: "MICE 1팀, MICE 2팀",
    };
    const html = l10nMailBody(facts);
    expect(html).toContain("MICE 1팀 홍길동입니다");
    expect(html).not.toContain("MICE 2팀");
    expect(l10nMailBody({ ...facts, team: "MICE 1팀" })).toContain("MICE 1팀 홍길동입니다");
    expect(l10nMailBody({ ...facts, team: null })).toContain("홍길동입니다");
  });
});
