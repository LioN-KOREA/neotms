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
    expect(form).toContain("defaultCorpPrefix(next !== 'translation')");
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

describe("IMC·MICE form: 법인 lines up with 영업담당", () => {
  it("name row uses the same three columns as the aligned rows", () => {
    expect(form).toContain("? { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', columnGap: 14, alignItems: 'end' }");
    expect(form).toContain("gridColumn: '1 / 3'");
  });
});

describe("new IMC·MICE projects start as 진행", () => {
  it("defaultStateFor", () => {
    expect(form).toContain("kind === 'imc' || kind === 'mice' || l10n ? PROJECT_STATE_ACTIVE : PROJECT_STATE_QUOTE");
  });
});

describe("after registering a project", () => {
  it("opens that project's detail screen", () => {
    expect(form).toContain("void navigate(`/projects/${created.id}`)");
  });
});

describe("MICE job form follows the IMC job form", () => {
  const job = readFileSync(path.join(__dirname, "../frontend/src/features/jobs/JobFormModal.tsx"), "utf8");
  it("MICE users get the IMC-style form with 업무 구분 MICE and MICE-only PMs", () => {
    expect(job).toContain("const miceUser = !imcUser && (isMiceRole(profile?.roleName) || isMiceUser(profile))");
    expect(job).toContain("const imcForm = (imc || mice) && !isGroup");
    expect(job).toContain("jobType: job?.jobType ?? startType,");
    expect(job).toContain("filter={mice ? (row) => row.roleName === MICE_ROLE_NAME : undefined}");
  });
});

describe("업무 분류 lists for IMC and MICE job forms", () => {
  const { jobCategoriesFor } = require("../frontend/src/features/jobs/jobCategories");
  const sql = readFileSync(path.join(__dirname, "../db/002_initial_seeding.sql"), "utf8");
  it("MICE shows 수출·연수·행사·홍보·회의, IMC keeps the old four", () => {
    /*
     * CODES, not names. The two used to be the same string (`mice_export`), and the 2026-12-21 code
     * tidy-up made them different - so this list and the seed can now disagree, and the symptom is
     * an EMPTY 업무 분류 dropdown with nothing logged. Each code is checked against the seed, and
     * each is checked to sit in JOBCAT and to carry the Korean label the form is meant to show -
     * a code that exists under the wrong parent, or with the wrong label, fails here rather than on
     * the screen.
     */
    expect(jobCategoriesFor(true)).toEqual([
      "JOBCAT_000005",
      "JOBCAT_000006",
      "JOBCAT_000007",
      "JOBCAT_000008",
      "JOBCAT_000009",
    ]);
    expect(jobCategoriesFor(false)).toHaveLength(4);
    const seeded = (code: string): string => {
      const row = new RegExp(`\\('${code}'\\s*,([^\\n]*)`).exec(sql);
      expect(row).not.toBeNull();
      return row![1]!;
    };
    for (const c of [...jobCategoriesFor(true), ...jobCategoriesFor(false)]) {
      expect(seeded(c)).toContain("'JOBCAT'");
    }
    const labels = ["수출", "연수", "행사", "홍보", "회의"];
    jobCategoriesFor(true).forEach((c: string, i: number) => {
      expect(seeded(c)).toContain(`'${labels[i]}'`);
    });
  });
  it("the job form passes the list to CodeSelect", () => {
    const job = readFileSync(path.join(__dirname, "../frontend/src/features/jobs/JobFormModal.tsx"), "utf8");
    expect(job).toContain("only={jobCategoriesFor(mice)}");
  });
});

describe("MICE job 담당 PM default", () => {
  it("uses the project's 담당PM, not the 총괄PM", () => {
    const job = readFileSync(path.join(__dirname, "../frontend/src/features/jobs/JobFormModal.tsx"), "utf8");
    expect(job).toContain("return extras.length > 0 ? extras : pm ? [pm] : []");
  });
});

describe("MICE job form opens for MICE projects and MICE jobs, whoever opens it", () => {
  const job = readFileSync(path.join(__dirname, "../frontend/src/features/jobs/JobFormModal.tsx"), "utf8");
  const detail = readFileSync(path.join(__dirname, "../frontend/src/features/projects/ProjectDetailView.tsx"), "utf8");
  it("project kind or job type decides, not only the user's role", () => {
    // 기본 = 역할, 그다음 프로젝트 분야; 창 모양은 업무 구분(토글)이 정한다 (팀장님 2026-12-14).
    expect(job).toContain("const startType = imcUser ? 'IMC' : miceUser ? 'MICE' : projectKind === 'mice' ? 'MICE' : projectKind === 'imc' ? 'IMC' : JOB_TYPE_LINGUISTIC");
    expect(job).toContain("const mice = form.jobType === 'MICE'");
    expect(job).toContain("const imc = form.jobType === 'IMC'");
    expect(detail).toContain("projectKind={project ? kindOfField(project.prjField, codesAll) : undefined}");
  });
});

describe("IMC·MICE 작업은 진행 상태 '진행'으로 시작 (팀장님 2026-12-10)", () => {
  const job = readFileSync(path.join(__dirname, "../frontend/src/features/jobs/JobFormModal.tsx"), "utf8");
  it("새 IMC·MICE 작업 기본 진행 상태 = 진행, 번역 작업은 대기", () => {
    expect(job).toContain("jobState: job?.jobState ?? (startNonLing ? JOB_STATE_IN_PROGRESS : JOB_STATE_WAITING)");
    expect(job).toContain("jobState: prev.jobState === JOB_STATE_WAITING ? JOB_STATE_IN_PROGRESS : prev.jobState");
  });
});
