import { readFileSync } from "node:fs";
import { L10N_FIELD_NAME } from "../frontend/src/features/projects/templates/templateRun";

/* 템플릿 프로젝트 생성이 찾는 프로젝트 대분류(PRJCAT 'L10N')가 씨드에 있는가 (팀장님 2026-12-21). */
describe("PRJCAT L10N 씨드", () => {
  const prjcatRows = (file: string) =>
    readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.includes("'PRJCAT'") && /\('PRJCAT_\d+'/.test(l));

  it("db/002 PRJCAT 목록에 템플릿이 찾는 이름이 있다", () => {
    expect(prjcatRows("db/002_initial_seeding.sql").some((l) => l.includes(`'${L10N_FIELD_NAME}'`))).toBe(true);
  });
  it("db/006 도 같은 값을 넣는다", () => {
    const s = readFileSync("db/006_prjcat_l10n.sql", "utf8");
    expect(s).toContain(`'${L10N_FIELD_NAME}'`);
    expect(s).toContain("ON CONFLICT (code) DO NOTHING");
  });
});
