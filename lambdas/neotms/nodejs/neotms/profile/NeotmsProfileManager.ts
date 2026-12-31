// SPDX-License-Identifier: MIT
//
// `/api/v0/me` - who the caller is inside NEOTMS, and what their role lets them do.
//
// This is the endpoint the UI builds its navigation and its buttons from, and it is deliberately
// NOT part of `SessionView`. Two reasons, and the second is the expensive one:
//
//   * A session is about identity; this is about authorization. They change for different reasons -
//     a role edited by an administrator should take effect without the browser signing in again.
//   * `/api/auth/refresh` runs on a timer in every open tab, all day. If it carried the permission
//     matrix it would have to read Postgres, which means taking a Supavisor connection for every
//     idle tab in the building. On the Aurora variant that traffic would also have kept the cluster
//     from ever pausing, which was the single largest saving in the project; Supabase bills flat
//     compute so that part no longer applies, but the connection budget does - see
//     NeotmsSession.dbops.ts. A refresh that reads nothing from Postgres costs nothing to scale.
//
// Nothing here is a permission check. The guard has already decided the caller may be here at all;
// this just reports what it found. The UI uses it to hide what cannot be used, and every route
// checks for itself regardless - a hidden button is a courtesy, not a control.
//
// THIS IS THE ONE ROUTE THAT RUNS WITHOUT A STAFF ROW, and the reason is a deadlock the earlier
// version of this file had. Behind the full guard, an employee with no staff row got a bare 403
// from every endpoint including this one - so the SPA had nothing to render but "not registered,
// contact an administrator", on a system where self-registration is the way to become registered.
// The person able to fix it was shown the one screen that did not mention the fix. So this route
// takes the account-only tier (`requireLpxAccountOnly`) and does the staff lookup itself, which
// lets it answer "you are not registered yet" as a 200 the UI can act on instead of a 403 it can
// only display.

import { pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { actAsTarget, holdsBootstrapAuthority, mayActAs, resolveActAs, resolveRegistration, type LpxIdentity } from "../../auth/NeotmsAuthGuard.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { ok, runDb } from "../NeotmsResult.js";
import { MenuTreeOps, ProfileMoreOps, SelfProfileCompleteOps, type MenuNode } from "./NeotmsProfile.dbops.js";
import type { SelfProfileComplete } from "../neotms.schemas.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import { NEOTMS_PERMISSIONS } from "../../auth/NeotmsAuthorities.js";

/**
 * One menu as the console needs it: where it sits in the tree.
 *
 * It used to carry this caller's five action flags as well. Rights are a flat permission list
 * now, sent once on the profile rather than repeated per menu - so a menu is navigation and
 * nothing else, and there is no second place that can disagree about whether a screen is usable.
 */
export type MenuGrant = MenuNode;

/**
 * How far this identity has got into NEOTMS. The SPA renders a different screen for each.
 *
 *   * `unregistered` - a verified LPX account with no staff row. Gets the sign-up form, prefilled
 *     from `prefill` below.
 *   * `pending` - a staff row exists and `role_id IS NULL`. Gets the waiting notice. There is no
 *     mail in this system, so the only thing that moves this forward is an administrator seeing the
 *     request at the top of the staff administration screen.
 *   * `active` - a role is assigned. Gets the application.
 *
 * `inactive` is deliberately not in this list. A deactivated row is a refusal (403), not a state
 * with a screen: offering it the sign-up form would let somebody an administrator switched off mint
 * a second staff row and walk back in under a new `mgr_id`.
 */
export type RegistrationStatus = "unregistered" | "pending" | "active";

/**
 * What the sign-up form starts with, straight from LPX's `/userInfo`.
 *
 * Sent on every response, not only the unregistered one, so the form can be reached from the
 * waiting screen too - the most likely correction somebody makes while waiting is their own name.
 * Empty strings rather than nulls when `/userInfo` omitted them, because these land in text inputs
 * and `value={null}` makes a React input uncontrolled.
 */
export type ProfilePrefill = {
  name: string;
  email: string;
};

/**
 * `/api/v0/me`.
 *
 * `registration` is the discriminator, and everything below `sub` is absent when there is no staff
 * row to read it from. Optional rather than zero-valued: `staffId: ""` would be a value that looks
 * like an id and is not one, and it would flow into `created_by` comparisons on the client as a
 * silent never-match. Absent makes the consumer handle it.
 */
export type ProfileView = {
  registration: RegistrationStatus;
  prefill: ProfilePrefill;
  /** The OIDC subject. The one field that is known before registration. */
  sub: string;
  /**
   * Whether submitting the sign-up form will be approved on the spot.
   *
   * True for a holder of the LPX bootstrap authority, and only sent with `unregistered`, which is
   * the one state in which the answer changes what the screen should say. See
   * `staff_self_register_bootstrap()` in db/001 for what "approved" means here.
   */
  bootstrapAdmin?: boolean;
  /**
   * Whether this person still owes the one-time onboarding screen (팀장님 2026-12-31).
   *
   * Only sent with `active`. It is NOT a fourth `registration` value, because these people ARE
   * active - approved, with a role and a full menu tree, and one submit away from using all of it.
   * What they are missing is a profile nobody ever filled in: the ETL-era accounts that were
   * provisioned rather than self-registered. The condition is in ProfileMoreOps.
   *
   * A label, like `bootstrapAdmin`. A client that clears it skips a form and gains nothing; a
   * client that sets it gets a form whose submit route it was entitled to call anyway
   * (`PATCH /api/v0/me`, `anyStaff`, and it can only ever write the caller's own four columns).
   */
  profileSetup?: boolean;
  staffId?: string;
  /** Legacy `MGR_ID`. Shown because it is the identifier colleagues and old documents use. */
  mgrId?: string;
  name?: string;
  email?: string;
  /** 내 정보 화면 (팀장님 2026-12-09) — 영문 이름·전화·팀·직위. 팀·직위는 시스템관리자가 사용자 관리에서 정한다. */
  nameEng?: string | null;
  phone?: string | null;
  team?: string | null;
  position?: string | null;
  corpCode?: string | null;
  roleCode?: string | null;
  roleName?: string | null;
  /**
   * Whether this person sees every row or only their own.
   *
   * Sent so the UI can say "showing your projects" rather than leaving a PM to wonder why the list
   * is short. It is reported, not obeyed: the scope is applied inside every query on the server.
   */
  seesEveryRow?: boolean;
  /**
   * Every menu, for navigation: its label, its parent and its order.
   *
   * Rights are NOT on these any more. The console decides whether to show a menu by asking whether
   * the matching read permission is held, so there is no longer a second answer to "is this screen
   * reachable" that could disagree with the first.
   */
  menus: MenuGrant[];
  /**
   * The permission names this caller holds.
   *
   * Always present, and `[]` for the two pre-approval states - no role, therefore no grants. The
   * field being present either way means the console's permission helper needs no special case to
   * fail closed.
   *
   * A SUPERUSER IS SENT THE WHOLE LIST rather than a flag. The console would otherwise need the
   * override rule as well, in a second implementation that could drift from the server's; sending
   * what they can actually do keeps one answer to the question.
   */
  permissions: string[];
  /**
   * What this person may be named as: the attributes on their staff row.
   *
   * Sent so the project form can tell somebody they are not selectable as a PM, rather than
   * leaving them to wonder why their own name is missing from the picker.
   */
  attributes: string[];
  /** 계정 전환 중이면 진짜 시스템관리자 (팀장님 2026-12-08). */
  actingAs?: { staffId: string; name: string };
  /** 계정 전환을 요청했지만 거절된 까닭 — 화면이 전환을 풀고 알려 준다. */
  actAsRefused?: string;
  /** [계정 전환]·[계정 복귀] 단추를 보일까. */
  mayActAs?: boolean;
};

/** The navigation tree. Order and labels only - what may be done is the permission list. */
async function menuTree(): Promise<MenuGrant[]> {
  return (await pgQuery(MenuTreeOps())).data;
}

/**
 * The caller's registration state, and - once approved - their profile and permission matrix.
 *
 * Takes an `LpxIdentity` rather than a `NeotmsCaller` because there may not be a caller yet; see
 * the file header. The staff lookup it does is the same one the full guard does, through the same
 * function and the same cache, so an answer here and a refusal on the next request cannot disagree.
 *
 * The menu tree is read only for an approved caller. Not an optimisation worth much on its own - it
 * is 48 small rows - but it is the difference between an unapproved employee's open browser tab
 * costing a Supavisor connection per poll and costing none, and the whole company is unapproved on
 * the first morning.
 */
export async function getProfile(
  identity: LpxIdentity,
  headers?: Record<string, string>,
): Promise<ResponseData<ProfileView | string>> {
  return runDb("read profile", async () => {
    const state = await resolveRegistration(identity);
    const prefill: ProfilePrefill = {
      name: identity.account.name.trim(),
      email: identity.account.email.trim(),
    };

    if (state.kind === "inactive") {
      /*
       * A 403 and not a described state, which is why it is handled before the `ok` cases.
       *
       * Worth saying what happened, though - unlike "not registered", a deactivated account is a
       * decision somebody made, and the person affected can usefully be told that rather than left
       * to conclude the system is broken. Nothing here says who deactivated it or when.
       */
      return {
        status: 403,
        body: "This account has been deactivated in NEOTMS. Please contact an administrator.",
      } satisfies ResponseData<string>;
    }

    if (state.kind === "unregistered") {
      return ok<ProfileView>({
        registration: "unregistered",
        prefill,
        sub: identity.sub,
        /*
         * Sent so the sign-up form can tell the truth about what submitting it will do.
         *
         * Without this the form promises "관리자 승인 후 사용할 수 있습니다" to somebody who will be
         * using the system a second later, and the confirmation screen says their request has been
         * queued for a review that is not going to happen. Neither sentence is harmful; both are
         * wrong, and being told you are waiting when you are not is how somebody concludes the
         * screen is broken and signs up again.
         *
         * It is a label, not a capability. It says what the account system already says about this
         * account, the approval itself is decided again on the server when the form is submitted,
         * and a client that sets it on itself gains nothing.
         */
        bootstrapAdmin: holdsBootstrapAuthority(identity.account),
        menus: [],
        permissions: [],
        attributes: [],
      });
    }

    /*
     * 계정 전환 (팀장님 2026-12-08). The profile is the switched-to person's, so every screen is
     * that person's, plus `actingAs` for the banner and the [계정 복귀] button. A refused switch (the
     * target was deactivated meanwhile) answers with the real profile and the reason, so the SPA can
     * drop the switch instead of being stuck behind a 403 on its very first call.
     */
    let caller = state.caller;
    let actAsRefused: string | undefined;
    const target = actAsTarget(headers);
    if (target) {
      const acted = await resolveActAs(caller, target);
      if (acted.ok) caller = acted.caller;
      else actAsRefused = typeof acted.response.body === "string" ? acted.response.body : "계정 전환이 거절됐습니다.";
    }
    const approved = caller.roleId !== null;
    const more = caller.staffId ? (await pgQuery(ProfileMoreOps(caller.staffId))).data : null;
    return ok<ProfileView>({
      registration: approved ? "active" : "pending",
      /*
       * Gated on `approved` rather than sent straight from `more`.
       *
       * An unapproved row satisfies the same condition the moment an administrator stamps nothing
       * on it, and for that person the waiting notice is the right screen - being asked to complete
       * a profile and then shown "승인 후 사용할 수 있습니다" anyway would read as a form that did
       * not save. One screen per state.
       */
      profileSetup: approved && more?.profileSetup === true,
      prefill,
      sub: caller.sub,
      staffId: caller.staffId,
      mgrId: caller.mgrId,
      name: caller.name,
      email: caller.email,
      ...(more ?? {}),
      corpCode: caller.corpCode,
      roleCode: caller.roleCode,
      roleName: caller.roleName,
      seesEveryRow: caller.seesEveryRow,
      menus: approved ? await menuTree() : [],
      /*
       * A superuser is sent every permission rather than a flag - see the field's comment. Sorted,
       * so two calls by the same person produce the same response and a diff of two profiles is
       * about what changed rather than about set iteration order.
       */
      permissions: approved
        ? [...(caller.isSuperuser ? NEOTMS_PERMISSIONS : caller.permissions)].sort()
        : [],
      attributes: [...caller.attributes].sort(),
      ...(caller.actingAs ? { actingAs: { staffId: caller.actingAs.staffId, name: caller.actingAs.name } } : {}),
      ...(actAsRefused ? { actAsRefused } : {}),
      /** 계정 전환 단추를 보일까 — 진짜 사람이 시스템관리자일 때. */
      mayActAs: caller.actingAs ? true : mayActAs(state.caller),
    });
  });
}

/**
 * `PATCH /api/v0/me` - the one-time onboarding form's submit.
 *
 * Separate from `registerSelf` because the two do opposite things to opposite people.
 * `registerSelf` CREATES a staff row for somebody who has none and leaves `role_id` NULL, so what
 * it produces is a request. This one UPDATES the caller's existing row and changes no permission
 * column at all - the caller is already approved, which is why this screen can hand them straight
 * into the application.
 *
 * There is no ownership check to make: the row is chosen by `caller.staffId`, which the guard
 * resolved from the verified token, and the statement has no other way to name a row. Nor is there
 * a "have they already done this?" check - re-submitting writes the same four columns again, which
 * is what any save does. Not gating on `profileSetup` keeps this usable as the plain self-service
 * profile save the schema's comment has always described, if [내 정보] ever grows one.
 */
export async function completeProfile(
  caller: NeotmsCaller,
  input: SelfProfileComplete,
): Promise<ResponseData<{ ok: true } | string>> {
  return runDb("complete profile", async () => {
    if (!caller.staffId) {
      // Unreachable through the route table - `anyStaff` is what a staff row IS - but a 500 from a
      // null parameter would be a worse way to find that out.
      return { status: 403, body: "No staff record for this account." } satisfies ResponseData<string>;
    }
    const written = (await pgQuery(SelfProfileCompleteOps(caller.staffId, input))).data;
    return written
      ? ok<{ ok: true }>({ ok: true })
      : ({ status: 404, body: "Staff record not found." } satisfies ResponseData<string>);
  });
}
