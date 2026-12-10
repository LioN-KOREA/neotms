import { describe, expect, it } from "@jest/globals";
import { bestTeam, teamLists } from "../frontend/src/features/staff/teamSuggest";

const rows = [
  { team: "PM1팀", roleId: "pm" },
  { team: "PM2팀", roleId: "pm" },
  { team: " PM1팀 ", roleId: "pm" },
  { team: "마케팅팀", roleId: "sales" },
  { team: "IMC 2팀", roleId: "imc" },
  { team: "", roleId: "pm" },
  { team: null, roleId: null },
];

describe("team lists by role", () => {
  it("puts teams of the same role first, others apart, no duplicates or blanks", () => {
    expect(teamLists(rows, "pm")).toEqual({ sameRole: ["PM1팀", "PM2팀"], others: ["마케팅팀", "IMC 2팀"] });
  });
  it("lists every team as others when there is no role", () => {
    expect(teamLists(rows, null).sameRole).toEqual([]);
    expect(teamLists(rows, null).others).toHaveLength(4);
  });
});

describe("gray completion", () => {
  const lists = teamLists(rows, "pm");
  it("completes the rest of a prefix", () => {
    expect(bestTeam("PM", lists)).toEqual({ team: "PM1팀", ghost: "1팀" });
    expect(bestTeam("마", lists)).toEqual({ team: "마케팅팀", ghost: "케팅팀" });
  });
  it("ignores case and spaces", () => {
    expect(bestTeam("imc2", lists)?.team).toBe("IMC 2팀");
    expect(bestTeam("pm2", lists)?.team).toBe("PM2팀");
  });
  it("matches a Hangul syllable still being composed", () => {
    expect(bestTeam("맠", lists)).toEqual({ team: "마케팅팀", ghost: "케팅팀" });
    expect(bestTeam("PM1티", lists)?.team).toBe("PM1팀");
  });
  it("shows an arrow when the match is in the middle", () => {
    expect(bestTeam("케팅", lists)).toEqual({ team: "마케팅팀", ghost: " → 마케팅팀" });
  });
  it("prefers the same role's team", () => {
    const l = teamLists([{ team: "가A", roleId: "x" }, { team: "가B", roleId: "y" }], "y");
    expect(bestTeam("가", l)?.team).toBe("가B");
  });
  it("shows nothing when empty, unmatched or already exact", () => {
    expect(bestTeam("", lists)).toBeNull();
    expect(bestTeam("zzz", lists)).toBeNull();
    expect(bestTeam("PM1팀", lists)).toBeNull();
  });
});
