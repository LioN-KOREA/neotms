// SPDX-License-Identifier: MIT
//
// 최초 1회 정보 입력 (팀장님 2026-12-31) - the sign-up screen, shown a second time to somebody who is
// ALREADY APPROVED and whose profile was never filled in.
//
// Why it exists: the accounts provisioned around the ETL never went through the sign-up form, so
// their 이름 / 영문 이름 / 연락처 / Hiworks are empty. Those columns are printed on POs and invoices,
// which makes an empty one a defect in a document that goes to a customer rather than a blank on a
// screen. These people are approved, so filling the form in takes them straight into 업무.
//
// The properties this file keeps true, each of which is a bug somebody would otherwise reintroduce:
//
//   1. **The screen cannot grant 직위.** staffRank >= 팀장 is what lets somebody edit ANOTHER
//      person's IMC 업무 워크시트, and REPORT_POSITIONS opens the company report for a MICE role.
//      On the sign-up form a 직위 field is safe because the form is a request an administrator
//      reads; here the submit is final, so the field is read-only and - the part that actually
//      enforces it - the request schema has no `position` at all.
//   2. **"Nobody has filled this in" is TWO conditions, not one.** staff_self_register() does not
//      set `updated_at`, so `updated_at IS NULL` alone also describes somebody who signed up thirty
//      seconds ago. Without the second half an LPX administrator - approved on the spot - would
//      submit the sign-up form and be handed it again immediately, asking for what they just typed.
//   3. **Submitting ends the state.** The write stamps `updated_at`, which is half of the test, so
//      the screen shows once rather than on every sign-in.
//   4. **It is not a fourth registration state.** These people are `active`, with a role and a full
//      menu tree; a flag keeps that true. Ordering it after `pending` keeps one screen per state.
//   5. **The form posts to the right endpoint.** Sending it through POST /api/v0/registration would
//      earn a 409 - they already have a staff row, which is why they are here.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";
import * as v from "valibot";

import { SelfProfileCompleteSchema, SelfProfileSchema } from "../lambdas/neotms/nodejs/neotms/neotms.schemas.js";
import { ProfileMoreOps, SelfProfileCompleteOps } from "../lambdas/neotms/nodejs/neotms/profile/NeotmsProfile.dbops.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const client = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "frontend", "src", ...segments), "utf8");
const lambda = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "lambdas", "neotms", "nodejs", ...segments), "utf8");
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

describe("직위는 이 화면에서 바뀌지 않는다", () => {
  test("the request schema has no `position`, and drops one that is sent anyway", () => {
    /*
     * The enforcement, and the reason the two schemas are separate objects rather than one with a
     * flag. A client that adds the field gains nothing: valibot's object strips what it does not
     * declare, so the value never reaches a parameter, and the UPDATE has no such column either.
     */
    const parsed = v.parse(SelfProfileCompleteSchema, {
      name: "홍길동",
      position: "대표",
      roleId: "1",
    } as never);
    expect(parsed).not.toHaveProperty("position");
    expect(parsed).not.toHaveProperty("roleId");
    expect(parsed.name).toBe("홍길동");

    // The sign-up form's schema still has it - that path IS reviewed before a role is granted.
    expect(v.parse(SelfProfileSchema, { name: "홍길동", position: "팀장" })).toHaveProperty("position", "팀장");
  });

  test("the UPDATE writes four columns and never mgr_position or a permission column", () => {
    const { sql } = SelfProfileCompleteOps("42", { name: "홍길동", nameEng: null, email: null, phone: null });
    expect(sql).toContain("mgr_name");
    expect(sql).toContain("mgr_name_eng");
    expect(sql).toContain("mgr_email");
    expect(sql).toContain("mgr_phone");
    expect(sql).not.toContain("mgr_position");
    for (const column of ["role_id", "view_scope", "active", "mgr_id", "corp_code", "lpx_sub"]) {
      expect(sql).not.toContain(column);
    }
  });

  test("the screen shows 직위 read-only in onboarding mode and a <select> otherwise", () => {
    const view = client("features", "auth", "SignupView.tsx");
    // One `readOnly`/`disabled` input behind `onboarding`, and the select on the other branch.
    expect(view).toMatch(/\{onboarding \? \(\s*<>\s*<input[\s\S]*?readOnly[\s\S]*?disabled/);
    expect(view).toMatch(/\) : \(\s*<select id="signup-position"/);
    // And the submit's onboarding branch carries no position.
    const patch = /const patch: SelfProfileCompleteInput = \{[\s\S]*?\}/.exec(view);
    expect(patch).not.toBeNull();
    expect(patch![0]).not.toContain("position");
  });
});

describe("누구에게 보이는가", () => {
  const moreSql = ProfileMoreOps("42").sql;

  test("BOTH halves of the condition are in the query", () => {
    /*
     * The second half is the one a future edit drops as redundant. It is not: it is what keeps a
     * brand-new self-registrant - including an LPX administrator, approved on submission with no
     * administrative edit in between - from being handed the form they have just filled in.
     */
    expect(moreSql).toContain("updated_at IS NULL");
    expect(code(moreSql)).toContain("created_by IS DISTINCT FROM 'self-registration'");
    expect(moreSql).toContain("profile_setup");
  });

  test("the marker it excludes is the one staff_self_register actually writes", () => {
    // Two copies of a literal drift, and a drifted copy here shows the form to everybody.
    const schema = readFileSync(path.join(here, "..", "db", "001_schemas.sql"), "utf8");
    expect(schema).toContain("'self-registration',");
  });

  test("all three reserved created_by markers land where they should", () => {
    /*
     * staff.created_by reserves three "no administrator was involved" markers, and only one is
     * named in the query. The other two are sorted by the `updated_at` half, so this checks the
     * DDL still behaves the way the query assumes:
     *
     *   'lpx-bootstrap-signup' - staff_self_register_bootstrap() STAMPS updated_at when it grants
     *                            the role, so that person is excluded without being named. If that
     *                            stamp is ever removed, an LPX administrator who signed up through
     *                            the form gets handed it again, and this test is what says so.
     *   'lpx-bootstrap'        - minted silently at sign-in with only a name and an email, no
     *                            updated_at, and INCLUDED on purpose: nobody ever typed a phone
     *                            number, an 영문 이름 or a 직위 for that row.
     */
    const schema = readFileSync(path.join(here, "..", "db", "001_schemas.sql"), "utf8");

    const signupBootstrap = /created_by = 'lpx-bootstrap-signup',\s*\n\s*updated_at = now\(\)/.exec(schema);
    expect(signupBootstrap).not.toBeNull();

    // The silent mint lists its columns explicitly and updated_at is not among them.
    const silent = /INSERT INTO staff \(mgr_id, lpx_sub, mgr_name, mgr_email,[\s\S]*?'lpx-bootstrap'\)/.exec(schema);
    expect(silent).not.toBeNull();
    expect(silent![0]).not.toContain("updated_at");
    expect(silent![0]).not.toContain("mgr_phone");

    // And the column itself records that it is no longer just an audit stamp.
    expect(schema).toContain("COMMENT ON COLUMN staff.updated_at IS");
    expect(schema).toContain("NOT INERT since 2026-12-31");
  });

  test("submitting ends the state, because the write stamps the column the test reads", () => {
    expect(SelfProfileCompleteOps("42", { name: "홍길동" } as never).sql).toContain("updated_at   = now()");
  });

  test("the flag is gated on approval, so a pending user gets the waiting screen instead", () => {
    const manager = lambda("neotms", "profile", "NeotmsProfileManager.ts");
    expect(manager).toContain("profileSetup: approved && more?.profileSetup === true");
  });
});

describe("셸의 분기와 경로", () => {
  const app = client("NeotmsApp.tsx");

  test("it comes after `pending` and before NoMenusView", () => {
    /*
     * Comments stripped first: the registration branch's own comment EXPLAINS why it has to precede
     * `nav.length === 0`, so the phrase appears above the code it is about and an index taken from
     * the raw text points at the explanation rather than at the branch.
     */
    const bare = code(app);
    const setup = bare.indexOf("profile?.profileSetup === true");
    const pending = bare.indexOf("profile?.registration === 'pending'");
    const noMenus = bare.indexOf("nav.length === 0");
    expect(pending).toBeGreaterThan(-1);
    expect(setup).toBeGreaterThan(pending);
    expect(noMenus).toBeGreaterThan(setup);
  });

  test("the prefill prefers the stored staff row over LPX's /userInfo", () => {
    /*
     * `profile.name` first. The form is for CORRECTING what is stored, and showing the SSO name
     * instead would hide the value the person is there to fix - and silently overwrite it on save.
     */
    expect(app).toContain("name: profile.name ?? profile.prefill.name");
    expect(app).toContain("email: profile.email ?? profile.prefill.email");
  });

  test("the save is PATCH /api/v0/me behind anyStaff, not the registration POST", () => {
    const api = client("apis", "neotms.api.ts");
    expect(api).toMatch(/completeProfile = \(input: SelfProfileCompleteInput\) =>\s*\n\s*neotmsApi<\{ ok: true \}>\('\/api\/v0\/me', \{ method: 'PATCH'/);

    const handler = lambda("neotms", "neotms.handler.ts");
    expect(handler).toContain('{ path: "/api/v0/me", method: "PATCH", handler: handleCompleteProfile, anyStaff: true }');
    // And the sign-up route is untouched - still `account`, because it is what creates the row.
    expect(handler).toContain('{ path: "/api/v0/registration", method: "POST", handler: handleRegisterSelf, account: true }');
  });

  test("the screen picks its mutation by mode, so neither call is made twice", () => {
    const view = code(client("features", "auth", "SignupView.tsx"));
    expect(view).toMatch(/if \(onboarding\) \{[\s\S]*?complete\.mutateAsync\(patch\)[\s\S]*?\} else \{[\s\S]*?register\.mutateAsync\(input\)/);
    // Hiworks is still saved after either one, and still only when both of its boxes are filled.
    expect(view).toContain("if (!wantsHiworks) return");
  });
});
