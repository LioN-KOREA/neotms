// MICE 프로젝트 등록·수정창 (팀장님 2026-12-10).
import { readFileSync } from "node:fs";
import path from "node:path";
import { contactGhost, isMiceRole, teamLeadOf } from "../frontend/src/features/projects/miceForm";

const form = readFileSync(path.join(__dirname, "../frontend/src/features/projects/ProjectFormModal.tsx"), "utf8");
const people = [
  { id: "16", name: "김재윤-MICE", mgrId: "m0", roleName: "MICE", team: "MICE9팀", position: "팀장" },
  { id: "17", name: "김재윤-M1", mgrId: "m1", roleName: "MICE", team: "마이신9팀", position: "팀장" },
  { id: "18", name: "김재윤-M2", mgrId: "m2", roleName: "MICE", team: "마이신9팀", position: "매니저" },
  { id: "15", name: "김재윤-IMC", mgrId: "i1", roleName: "IMC", team: "마이신9팀", position: "팀장" },
];

describe("MICE project form", () => {
  it("MICE role = role name 'MICE'", () => {
    expect(isMiceRole("MICE")).toBe(true);
    expect(isMiceRole("IMC")).toBe(false);
    expect(isMiceRole(null)).toBe(false);
  });

  it("defaults 총괄PM to the MICE 팀장 of my team, or nothing", () => {
    expect(teamLeadOf(people, "마이신9팀")?.id).toBe("17");
    expect(teamLeadOf(people, "없는팀")).toBeNull();
    expect(teamLeadOf(people, null)).toBeNull();
    expect(teamLeadOf(undefined, "마이신9팀")).toBeNull();
  });

  it("suggests the contact whose name starts with what was typed", () => {
    expect(contactGhost("홍", ["김철수", "홍길동"])).toBe("홍길동");
    expect(contactGhost("홍길동", ["홍길동", "홍길동2"])).toBeNull();
    expect(contactGhost("", ["홍길동"])).toBeNull();
    expect(contactGhost("j", ["John"])).toBe("John");
  });

  it("MICE users always open MICE, and 법인 follows the kind until chosen by hand", () => {
    expect(form).toContain("isMiceRole(profile?.roleName)\n        ? 'mice'");
    expect(form).toContain("if (!isEdit && !corpTouched) setCorpPrefix(defaultCorpPrefix(next !== 'translation'))");
  });

  it("MICE layout: 영업담당 beside 업체 담당자, 총괄PM·담당PM one row, 진행 상태·통화·분야 one row, all aligned", () => {
    expect(form).toContain("{imc ? stateField : mice ? salesField : null}");
    expect(form).toContain("{mice ? null : salesField}");
    expect(form).toContain("{mice ? stateField : null}\n        {aligned ? coinField : null}");
    expect(form).toContain("const aligned = imc || mice");
  });

  it("MICE 담당PM is chosen apart from 총괄PM (no automatic lead), MICE role only", () => {
    expect(form).toContain("filter={mice ? onlyMice : undefined}");
    expect(form).toContain("filter={onlyMice}");
    expect(form).toContain("prjPmExtra: [...new Set((mice ? pms : pms.filter((o) => o.id !== lead?.id)).map((o) => o.id))]");
    expect(form).toContain("if (imc) setPms((list) => withLead(list, lead, option))");
  });

  it("업체 담당자 gray suggestion with Tab", () => {
    expect(form).toContain("if (e.key === 'Tab' && !e.shiftKey && mgrGhost)");
  });
});
