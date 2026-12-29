import { readFileSync } from "node:fs";
import { L10N_FIELD_NAME } from "../frontend/src/features/projects/templates/templateRun";

/* 템플릿 프로젝트 생성이 찾는 프로젝트 대분류(PRJCAT 'L10N')가 씨드에 있는가 (팀장님 2026-12-21). */
describe("PRJCAT L10N 씨드", () => {
  const prjcatRows = (file: string) =>
    readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.includes("'PRJCAT'") && /\('PRJCAT_\d+'/.test(l));

  it("db/004 PRJCAT 목록에 템플릿이 찾는 이름이 있다", () => {
    expect(prjcatRows("db/004_initial_seeding.sql").some((l) => l.includes(`'${L10N_FIELD_NAME}'`))).toBe(true);
  });

  /*
   * db/006_prjcat_l10n.sql 은 2026-12-29 스쿼시 때 접은 게 아니라 지웠다.
   *
   * 006 은 PRJCAT_000010 에 'L10N' 을 넣었다. 그런데 relist(옛 db/009) 뒤로 PRJCAT_000010 은
   * '일반' 이고 L10N 은 PRJCAT_000005 다. 006 이 사고를 안 낸 이유는 ON CONFLICT (code) DO
   * NOTHING 뿐 — 씨드가 먼저 돌아 그 코드가 이미 있으니 조용히 아무것도 안 했을 뿐이다.
   *
   * 그래서 여기서 지키는 것은 "006 이 같은 값을 넣는다" 가 아니라 "L10N 이름을 가진 PRJCAT 줄이
   * 하나뿐이다" 이다. 둘이 되면 템플릿이 어느 코드를 찾을지가 줄 순서에 달리게 된다.
   */
  it("L10N 이름을 가진 PRJCAT 줄은 하나뿐이다", () => {
    const l10n = prjcatRows("db/004_initial_seeding.sql").filter((l) => l.includes(`'${L10N_FIELD_NAME}'`));
    expect(l10n).toHaveLength(1);
    expect(l10n[0]).toContain("'PRJCAT_000005'");
  });
});
