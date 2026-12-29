// SPDX-License-Identifier: MIT
//
// Two features from 팀장님 2026-12-29, pinned together because both are written once and then
// trusted for a long time - the first screen a new employee ever sees, and a write nothing undoes.
//
//   1. **회원가입 화면의 두 가지 추가** - 초기 비밀번호 안내, 그리고 선택 사항인 Hiworks 계정.
//   2. **프로젝트 일괄 완료처리** - ETL 이 전부 '진행' 으로 넘긴 프로젝트를 기준 날짜로 정리.
//
// The properties these keep true:
//
//   * The password notice reaches BOTH kinds of new user. An LPX administrator is approved on
//     submission and never sees this screen again, so hiding it behind `!bootstrapAdmin` would hide
//     it from the person who most needs it.
//   * Registration and the Hiworks save are two calls in one order, and the second failing does not
//     undo the first. Somebody who mistypes their company mail password must still end up with a
//     TMS account.
//   * The bulk complete touches only the caller's own live projects. Not `scopeClause` (which ORs
//     the sales manager in), not 견적/보류/취소, and never a row whose chosen date is NULL.
//   * The date column reaches SQL as one of two literals and never as a value from the body.
//   * The dry run and the write select the same rows, because the count is what the user confirms.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";

import {
  ProjectBulkCompleteOps,
  ProjectBulkCompletePreviewOps,
} from "../lambdas/neotms/nodejs/neotms/projects/NeotmsProject.dbops.js";
import {
  PROJECT_STATE_ACTIVE,
  PROJECT_STATE_DONE,
  PROJECT_STATE_IMC_DONE,
} from "../lambdas/neotms/nodejs/neotms/NeotmsProjectStates.js";
import type { NeotmsCaller } from "../lambdas/neotms/nodejs/auth/NeotmsAuthGuard.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const client = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "frontend", "src", ...segments), "utf8");
const lambda = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "lambdas", "neotms", "nodejs", ...segments), "utf8");
/** Comments stripped, for assertions that a module does NOT do something its comments discuss. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const caller = { staffId: "42", mgrId: "lee" } as unknown as NeotmsCaller;

describe("회원가입 화면 - 초기 비밀번호 안내와 선택 Hiworks (팀장님 2026-12-29)", () => {
  const view = () => client("features", "auth", "SignupView.tsx");

  test("the password notice is shown to administrators and to pending users alike", () => {
    /*
     * The sentence is 팀장님's, word for word, so it is asserted word for word.
     *
     * The important half is the second assertion. Everything else on this screen branches on
     * `bootstrapAdmin` - the lead paragraph, the button label, the receipt - so the natural thing
     * to do while editing nearby is to wrap this in the same condition. That would remove it for
     * exactly the person who cannot come back: an LPX administrator is active the moment they
     * submit, and this screen never renders for them again.
     */
    const text = view();
    expect(text).toContain(
      "만약 현재 사용중인 계정이 초기 비밀번호를 사용중일 경우, 반드시 다음 링크로 이동하시어",
    );
    expect(text).toContain("로그인 비밀번호를 변경해 주시기 바랍니다.");
    expect(text).toContain("계정관리시스템으로 이동");

    // The notice sits outside every `bootstrapAdmin ?` branch: the whole block contains no ternary.
    const block = /만약 현재 사용중인 계정이[\s\S]*?계정관리시스템으로 이동[\s\S]*?<\/div>/.exec(text);
    expect(block).not.toBeNull();
    expect(block![0]).not.toContain("bootstrapAdmin");
  });

  test("the notice links out rather than navigating, and shares one URL with 내 정보", () => {
    /*
     * Same rule as the 내 정보 button (neotms.hiworks.test.ts says why at length): an anchor, a new
     * tab, and `rel="noopener noreferrer"`. Here there is a second reason for the new tab - the
     * person may be part-way through the sign-up form, and the same tab would discard it.
     *
     * The URL itself is imported, never retyped. Two copies drift, and a drifted copy of a domain
     * is not a dead link - it can be somebody else's site.
     */
    const text = view();
    expect(text).toContain("import { LPX_ACCOUNTS_URL } from '@/shared/lpxAccounts'");
    expect(text).not.toContain("https://accounts.");
    expect(text).toMatch(
      /href=\{LPX_ACCOUNTS_URL\}\s*\n\s*target="_blank"\s*\n\s*rel="noopener noreferrer"/,
    );
    expect(code(text)).not.toMatch(/location\.href|window\.open/);
  });

  test("Hiworks is saved AFTER registration, and its failure does not undo the sign-up", () => {
    /*
     * The order is forced and not a preference. `PUT .../hiworks/credential` is an `anyStaff`
     * route, so it needs a staff row; `POST /api/v0/registration` is what creates one. The two
     * cannot be merged into one call without widening the only write path an unapproved account
     * can reach, which this codebase deliberately keeps narrow.
     *
     * The `catch` is the load-bearing half. The server verifies the Hiworks login before storing,
     * so a mistyped company-mail password rejects the save - and if that propagated, the person
     * would have no TMS account because of a password belonging to a different system.
     */
    const body = code(view());
    const submit = /const submit = async \(\)[\s\S]*?\n  \}/.exec(body);
    expect(submit).not.toBeNull();
    const text = submit![0];

    // Registration first, Hiworks second.
    expect(text.indexOf("register.mutateAsync")).toBeGreaterThan(-1);
    expect(text.indexOf("saveHiworks.mutateAsync")).toBeGreaterThan(
      text.indexOf("register.mutateAsync"),
    );
    // The Hiworks half is wrapped, so its rejection cannot reach the caller.
    expect(text).toMatch(/try \{[\s\S]*saveHiworks\.mutateAsync[\s\S]*\} catch \{/);
  });

  test("both Hiworks fields are required together, and neither is required at all", () => {
    /*
     * Half a credential is not a credential: an id with no password would reach a server that
     * refuses it, and the user would read the refusal as the sign-up having failed. So the save is
     * attempted only when both are present, and skipped entirely when they are not.
     */
    const body = code(view());
    expect(body).toMatch(
      /const wantsHiworks =\s*form\.hiworksId\.trim\(\) !== ''\s*&&\s*form\.hiworksPassword !== ''/,
    );
    expect(body).toContain("if (!wantsHiworks) return");
    // Not required: the submit button is gated on the NAME only, as it was before this feature.
    expect(body).toMatch(/disabled=\{!nameGiven \|\| busy\}/);
  });

  test("the browser is not invited to autofill the SSO password into the Hiworks box", () => {
    /*
     * The one place autofill reliably gets this wrong. With a single password input on a page the
     * user reached straight from a sign-in, browsers offer the password they just used - and the
     * user accepts it, which stores their SSO password as their Hiworks one. `new-password` is the
     * documented opt-out, and the id field takes `off` for the same reason.
     */
    const text = view();
    const field = /id="signup-hiworks-password"[\s\S]*?\/>/.exec(text);
    expect(field).not.toBeNull();
    expect(field![0]).toContain('type="password"');
    expect(field![0]).toContain('autoComplete="new-password"');
    // Never put into component state that outlives the screen, and never logged.
    expect(code(text)).not.toMatch(/localStorage|sessionStorage|console\.(log|warn|error)/);
  });
});

describe("프로젝트 일괄 완료처리 (팀장님 2026-12-29)", () => {
  const ops = (basis: "start" | "end") =>
    ProjectBulkCompleteOps(caller, basis, "2026-01-01", { actor: "lee", ip: null });

  test("only the caller's OWN projects, by prj_pm_id and not the read scope", () => {
    /*
     * The distinction this pins is the one that would be quietly wrong.
     *
     * `scopeClause` - what every other project statement uses - ORs `prj_mgr_id`, because a sales
     * manager may legitimately READ a project somebody else delivers. Reusing it here would let one
     * press of this button close every project of every PM that manager sells for, from a screen
     * that never presented those rows as theirs to finish.
     *
     * So: `prj_pm_id` alone, and no `prj_mgr_id` anywhere in the statement.
     */
    const sql = ops("end").sql;
    expect(sql).toContain("p.prj_pm_id = :me");
    expect(sql).not.toContain("prj_mgr_id");
    expect(ops("end").parameters).toContainEqual({ name: "me", value: "42", kind: "id" });
  });

  test("only live projects, so 견적·보류·취소 and already-finished work are left alone", () => {
    /*
     * A 견적 is not won, a 보류 is parked on purpose, a 취소 is called off, and a project already
     * delivered needs no help. Equally: this is what makes a second run of the same cutoff a no-op
     * rather than a second sweep, because the rows it changed no longer match.
     */
    const sql = ops("end").sql;
    expect(sql).toContain("p.prj_state = :from_state");
    expect(ops("end").parameters).toContainEqual({
      name: "from_state",
      value: PROJECT_STATE_ACTIVE,
      kind: "text",
    });
  });

  test("a project with no date in the chosen column is never swept", () => {
    /*
     * NULL is unknown, not "long ago", and the ETL leaves both date columns empty on plenty of
     * rows. In SQL `NULL < date` is NULL and therefore not true, so the IS NOT NULL test is
     * strictly redundant - it is written anyway, because the day somebody rewrites this with a
     * COALESCE or an OR the redundancy is the thing that was protecting those rows.
     */
    for (const basis of ["start", "end"] as const) {
      const column = basis === "start" ? "p.prj_sday" : "p.prj_eday";
      expect(ops(basis).sql).toContain(`${column} IS NOT NULL`);
      expect(ops(basis).sql).toContain(`${column} < :before`);
      // Strictly before: the date the user typed is outside the range, as the modal says.
      expect(ops(basis).sql).not.toContain(`${column} <= :before`);
    }
  });

  test("the date column is one of two literals, never a value from the request", () => {
    /*
     * This is the only identifier in the statement that varies, so it is the only place an
     * injection could live. The parameter is a `picklist` at the edge and a two-literal union in
     * TypeScript, and the two branches are written out in full rather than built from the value.
     *
     * Asserted as mutual exclusion: each basis names its own column and NOT the other one. A
     * version that interpolated the raw word would still pass "contains prj_sday" on one branch,
     * so containment alone is not the test.
     */
    expect(ops("start").sql).toContain("p.prj_sday");
    expect(ops("start").sql).not.toContain("p.prj_eday");
    expect(ops("end").sql).toContain("p.prj_eday");
    expect(ops("end").sql).not.toContain("p.prj_sday");

    const manager = lambda("neotms", "projects", "NeotmsProjectManager.ts");
    expect(manager).toContain('basis: v.picklist(["start", "end"])');
  });

  test("IMC and MICE projects get 완료, everything else 납품 - matched by NAME not by code id", () => {
    /*
     * The ids must not appear here. PRJCAT has been renumbered once already - the relist moved L10N
     * from PRJCAT_000010 to PRJCAT_000005, and PRJCAT_000010 now means 일반 - so a pinned id would
     * silently start selecting the wrong projects after the next one. The code NAME is the stable
     * half, which is also what KIND_OF_PROJECT resolves.
     */
    const { sql, parameters } = ops("end");
    expect(sql).toContain("code_parent = 'PRJCAT'");
    expect(sql).not.toMatch(/PRJCAT_\d+/);
    expect(sql).toMatch(/CASE WHEN[\s\S]*?= ANY\(:imc_kinds\)[\s\S]*?THEN :imc_state[\s\S]*?ELSE :done_state/);
    expect(parameters).toContainEqual({ name: "imc_kinds", value: ["IMC", "MICE"], kind: "textArray" });
    expect(parameters).toContainEqual({ name: "imc_state", value: PROJECT_STATE_IMC_DONE, kind: "text" });
    expect(parameters).toContainEqual({ name: "done_state", value: PROJECT_STATE_DONE, kind: "text" });
  });

  test("the dry run selects exactly the rows the write would change", () => {
    /*
     * The modal puts the count on the confirm button, so the user approves a NUMBER. That is only
     * honest if the number came from the same WHERE clause as the write - a preview computed a
     * different way is a preview of something else. Both are built from one `bulkCompleteTargets`,
     * and this compares the generated text rather than trusting that.
     */
    /*
     * Balanced-paren scan rather than a regex. The two statements wrap the shared fragment
     * differently - the preview closes it on the same line, the write continues into a second CTE -
     * so a regex anchored on either one's layout would pass by matching nothing on the other.
     */
    const target = (sql: string): string => {
      const open = sql.indexOf("WITH target AS (");
      if (open < 0) return "";
      let depth = 0;
      for (let i = open + "WITH target AS ".length; i < sql.length; i += 1) {
        if (sql[i] === "(") depth += 1;
        else if (sql[i] === ")") {
          depth -= 1;
          if (depth === 0) return sql.slice(open + "WITH target AS (".length, i);
        }
      }
      return "";
    };
    for (const basis of ["start", "end"] as const) {
      const preview = ProjectBulkCompletePreviewOps(caller, basis, "2026-01-01");
      const write = ops(basis);
      expect(target(preview.sql).trim()).not.toBe("");
      expect(target(preview.sql).trim()).toBe(target(write.sql).trim());
      // And the same bound values, except the actor the write stamps.
      expect(preview.parameters).toEqual(
        (write.parameters ?? []).filter((p) => p.name !== "created_by"),
      );
    }
  });

  test("the write stamps who did it, and soft-deleted rows stay out", () => {
    const { sql, parameters } = ops("end");
    expect(sql).toContain("p.deleted = false");
    expect(sql).toContain("updated_at = now()");
    expect(sql).toContain("created_by = :created_by");
    expect(parameters).toContainEqual({ name: "created_by", value: "lee", kind: "text" });
  });

  test("the route needs PROJECT_UPDATE, and the manager logs a real run", () => {
    /*
     * Two halves of the same authorisation. The permission says the caller may change a project at
     * all; the statement's `prj_pm_id` says which ones. Neither substitutes for the other.
     *
     * The `console.warn` is the only trace of a bulk run beyond `created_by` on each row. The
     * question asked afterwards is "who closed all of these, and with what cutoff", and the row
     * count alone cannot answer it.
     */
    const handler = lambda("neotms", "neotms.handler.ts");
    expect(handler).toMatch(
      /path: `\$\{PROJECTS\}\/bulk-complete`[\s\S]{0,160}?permission: NEOTMS_PERMISSION_PROJECT_UPDATE/,
    );
    const manager = lambda("neotms", "projects", "NeotmsProjectManager.ts");
    expect(manager).toContain("NEOTMS BULK COMPLETE:");
    expect(manager).toMatch(/if \(!dryRun && count > 0\)/);
  });

  test("the modal makes the user confirm a number, and forgets it when the basis changes", () => {
    /*
     * The hazard this closes: pick a date, press 대상 확인, see "12건", change the date, press the
     * button that still says "12건". The count must be invalidated by any change to what it counted
     * - which is why both setters go through `change()` rather than being wired directly.
     */
    const modal = client("features", "projects", "BulkCompleteProjectsModal.tsx");
    expect(code(modal)).toMatch(/const change =[\s\S]*?setCounted\(null\)/);
    expect(modal).toContain("onChange={change(setBefore)}");
    expect(modal).toContain("change(setBasis)('end')");
    expect(modal).toContain("change(setBasis)('start')");
    // The confirm button only exists once a count has been taken, and never for a count of zero.
    expect(modal).toMatch(/counted === null \?[\s\S]*?대상 확인/);
    expect(modal).toContain("disabled={counted === 0 || busy}");
    expect(modal).toContain("되돌릴 수 없");
  });

  test("the button is on all three dashboards, and on the PM tab only", () => {
    /*
     * 팀장님 2026-12-29: 대시보드(PM)·대시보드(IMC)·대시보드(MICE). Not the 업무 워크시트 -
     * that screen's own [일괄 완료] is a different thing (sheet rows, not project rows) and the two
     * must not sit side by side.
     *
     * ## The PM-tab condition is the one that would go wrong silently
     *
     * DashboardView serves BOTH 영업 and PM from one component - the only difference is whether
     * "my projects" means `prj_mgr_id` or `prj_pm_id`. The server scopes this sweep to `prj_pm_id`
     * alone, so on the 영업 tab the button would change rows the screen is not counting: a sales
     * manager presses it and projects they happen to PM are closed, none of which that dashboard
     * ever showed them. Nothing errors, which is what makes it worth a test.
     */
    const pm = client("features", "dashboard", "DashboardView.tsx");
    expect(pm).toContain(
      "import { BulkCompleteProjectsButton } from '@/features/projects/BulkCompleteProjectsModal'",
    );
    expect(pm).toMatch(/role === 'pm' \?[\s\S]{0,400}?<BulkCompleteProjectsButton/);

    for (const [folder, file] of [
      ["imcdash", "ImcDashboardView.tsx"],
      ["micedash", "MiceDashboardView.tsx"],
    ] as const) {
      const view = client("features", folder, file);
      expect(view).toContain(
        "import { BulkCompleteProjectsButton } from '@/features/projects/BulkCompleteProjectsModal'",
      );
      expect(view).toContain("<BulkCompleteProjectsButton");
      // 끝나면 그 화면의 숫자를 다시 읽는다 — 안 하면 방금 바꾼 것이 타일에 비치지 않는다.
      expect(view).toMatch(/onDone=\{\(\) => q\.refetch\(\)/);
    }

    // 업무 워크시트에서는 빠졌다 (팀장님 2026-12-29).
    expect(client("features", "pmsheet", "PmSheet.tsx")).not.toContain("BulkCompleteProjects");
  });

  test("one button component, so three screens cannot drift apart", () => {
    /*
     * The modal state and the two API calls live in `BulkCompleteProjectsButton`, not in each
     * dashboard. Three copies of an irreversible write is three places for one of them to stop
     * asking for the count first.
     *
     * So no dashboard calls the API itself, and none holds the modal open/closed.
     */
    for (const [folder, file] of [
      ["dashboard", "DashboardView.tsx"],
      ["imcdash", "ImcDashboardView.tsx"],
      ["micedash", "MiceDashboardView.tsx"],
    ] as const) {
      const view = code(client("features", folder, file));
      expect(view).not.toContain("bulkCompleteProjects(");
      expect(view).not.toContain("BulkCompleteProjectsModal onClose");
    }
    const modal = client("features", "projects", "BulkCompleteProjectsModal.tsx");
    expect(modal).toContain("export function BulkCompleteProjectsButton");
    expect(modal).toContain("bulkCompleteProjects(basis, before, true)");
    expect(modal).toContain("bulkCompleteProjects(basis, before, false)");
  });

  test("the result is reported inside the modal, because two of the three hosts cannot", () => {
    /*
     * 대시보드(IMC)·(MICE) have no notice area - their header is a full-width row of title, year
     * and the 공급가/부·포 toggle. Handing the result to the host would mean those two DISCARD it,
     * and the user would see a modal close with no confirmation that anything happened.
     *
     * So the modal keeps `done` and shows the count until the user closes it. Same behaviour on all
     * three screens, which is the point.
     */
    const modal = client("features", "projects", "BulkCompleteProjectsModal.tsx");
    expect(modal).toMatch(/if \(done !== null\) \{/);
    expect(modal).toContain("프로젝트를 완료 처리했습니다.");
    expect(modal).toContain("ui.alertSuccess");
  });
});
