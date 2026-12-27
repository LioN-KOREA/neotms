// SPDX-License-Identifier: MIT
//
// Access control for the NEOTMS API. Three questions, in this order, and none of them is skipped:
//
//   1. Is this token genuine, and was it issued to THIS app?
//      -> verified locally against the account system's public JWKS (NeotmsTokenVerifier). No AWS
//         credentials and no network call beyond the occasional key download.
//
//   2. May this LPX account open NEOTMS at all?
//      -> the coarse tier. The access token does not carry the authority list, so it is read from
//         /lpx/auth/userInfo and cached briefly. Holding the authority means "may open NEOTMS"; it
//         says nothing about which menus or which rows. Two authorities pass - the app authority,
//         and `lpx.admin.access`, which exists only so that a NEOTMS whose `staff` table is still
//         empty has a way in. See `mayOpenNeotms` and `bootstrapSuperuser`.
//
//   3. Who is this person inside NEOTMS, and what may they do?
//      -> the fine tier, and the one the legacy system got wrong. The staff row gives the role, the
//         role gives the 48-menu x 5-action matrix, and the staff row's view scope gives row-level
//         visibility. All three are read from the database on the server. There is no code path in
//         NEOTMS that accepts a role, a permission or a scope from a caller - in LKTMS all three
//         came from an unsigned cookie.
//
// A successful userInfo response is not on its own proof of anything: it says what an account may
// do, not that the token presented is genuine for this client. Step 1 is never skipped.

import { NeotmsEnv, isAuthConfigComplete } from "../env/NeotmsEnv.js";
import type { ResponseData } from "../../../common/layers/nodejs/reqres/RequestResponse.js";
import { exceptionToErrorResponse, pgQuery } from "../../../common/layers/nodejs/utils/PostgresUtils.js";
import { _resetTokenVerifier, verifyAccessToken } from "./NeotmsTokenVerifier.js";
import {
  RolePermissionsOps,
  StaffAttributesOps,
  StaffBootstrapSuperuserOps,
  StaffByIdOps,
  StaffByLpxSubOps,
  StaffClaimOps,
  StaffUnclaimedByEmailOps,
  type GrantedPermissions,
  type StaffRow,
} from "./NeotmsStaff.dbops.js";
import {
  NEOTMS_USER_ATTRIBUTE_SUPERUSER,
  withLeadReport,
  type NeotmsPermission,
} from "./NeotmsAuthorities.js";

/* -------------------------------------------------------------------------- */
/* What a permitted caller looks like                                         */
/* -------------------------------------------------------------------------- */

/**
 * Row-level visibility. **NOT ENFORCED AT PRESENT - everybody sees every row.**
 *
 * `seesEveryRow` below is a literal `true`, so `scopeClause()` contributes nothing to any
 * statement and whoever may open a screen sees all of it. That is a decision, taken because
 * row-level restriction is not wanted for now: access is decided by the permission on the screen,
 * not by who owns the row.
 *
 * ## What is deliberately still here
 *
 * `staff.view_scope` is still read onto the caller and still logged, the three scope column lists
 * (`JOB_SCOPE_COLUMNS` and the rest) are untouched, and every statement still calls
 * `scopeClause()`. None of that is dead code kept out of sentiment - it is what makes turning this
 * back on a one-line change here plus restoring the control on 사용자 관리, instead of
 * re-deriving which column means "mine" on six tables.
 *
 * `VIEW_SCOPE_ALL` is what the column USED to be read through, kept beside the switch so that
 * restoring it does not have to rediscover which values the legacy data uses.
 *
 * ## The direction this is wrong in, if it is wrong
 *
 * The previous rule failed CLOSED: an unrecognised value meant "own rows only", so a mistake
 * showed up as somebody seeing too little and saying so the same day. This one fails OPEN by
 * construction. There is no subtle failure mode left to catch - it is unconditional, and it is
 * written here in one place rather than spread across the statements - but it does mean that
 * anyone who can open 작업 목록 can read every job in the company, which is the thing to weigh
 * before adding a screen rather than after.
 */
const VIEW_SCOPE_ALL = new Set(["Y", "ALL", "A"]);

export type NeotmsCaller = {
  /** The OIDC subject. The only identifier that never changes. */
  sub: string;
  /** `staff.id`. The row every created record is attributed to. */
  staffId: string;
  mgrId: string;
  name: string;
  email: string;
  corpCode: string | null;
  /**
   * `staff.role_id`, or null for a staff row awaiting approval.
   *
   * Carried as well as `roleCode` because null here is a STATE the UI has to name, not just a
   * missing label: a self-registered row starts with no role, and "signed in, waiting to be
   * approved" has to be distinguishable from "approved into a role whose grants are empty". The
   * two look identical through `permissions` alone - both are an empty matrix - and telling the
   * second person to wait for an approval that already happened is the kind of answer that sends
   * them to a colleague instead of to the right screen.
   */
  roleId: string | null;
  roleCode: string | null;
  roleName: string | null;
  /** The permission names this caller's role has been granted. */
  permissions: GrantedPermissions;
  /**
   * What this person may BE named as, and whether they override the permission set.
   *
   * Separate from `permissions` because it answers a different question. Nothing here lets its
   * holder open a screen; `NEOTMS_USER_ATTRIBUTE_PM` lets somebody else put their name in
   * `project.prj_pm_id`.
   */
  attributes: ReadonlySet<string>;
  /**
   * Passes every permission check, and may administer roles.
   *
   * TRUE FOR TWO REASONS, and the second one is what makes the first usable:
   *
   *   1. The `NEOTMS_USER_ATTRIBUTE_SUPERUSER` attribute, granted per person.
   *   2. Holding the bootstrap authority (`lpx.admin.access`), the same test
   *      `bootstrapSuperuser` uses.
   *
   * Without (2) this flag was false for every caller on every database. Nothing grants the
   * attribute - not the ETL, not the seed, and not `staff_bootstrap_superuser()`, which assigns a
   * role and no attributes - so the override existed and could not be reached, and the screen that
   * repairs a misconfigured role was the screen a misconfigured role locked you out of.
   *
   * (2) grants nothing genuinely new, for the reason `holdsBootstrapAuthority` sets out at length:
   * a holder of that authority can already rewrite LPX's authority tables, so they can already
   * give themselves anything here and cannot be locked out of NEOTMS from inside NEOTMS. Making it
   * explicit means the capability is visible on the caller rather than implied by what somebody
   * could do if they went looking.
   *
   * Blanking `NEOTMS_BOOTSTRAP_AUTHORITY_ID` - which is what production should carry once real
   * administrators exist - switches (2) off for everybody, and the attribute becomes the only path.
   * So grant the attribute to a real person BEFORE blanking it, or the two steps together are the
   * lockout this flag exists to prevent.
   *
   * Read once here rather than asked at each check, so that the override is a single decision made
   * in one place and visible on the caller a log line can print.
   */
  isSuperuser: boolean;
  /** Raw `staff.view_scope`, kept for logging and for the admin screens. */
  viewScope: string | null;
  /** Whether this person may see every row, or only the ones they own. */
  seesEveryRow: boolean;
  /**
   * 계정 전환 (팀장님 2026-12-08). Set when a system administrator is using the app AS this staff
   * member: everything else on the caller is the switched-to person (their role, permissions,
   * attributes, mgr_id for created_by), and this names the administrator who is really there.
   * Absent on an ordinary request. See `resolveActAs`.
   */
  actingAs?: { staffId: string; mgrId: string; name: string };
};

/** The outcome of a guard check: either the caller, or the response to send back. */
export type GuardResult =
  | { ok: true; caller: NeotmsCaller }
  | { ok: false; response: ResponseData<string> };

/* -------------------------------------------------------------------------- */
/* The LPX account (coarse tier)                                              */
/* -------------------------------------------------------------------------- */

/** What the account system says about one account. Only what this app uses is kept. */
export type AccountInfo = {
  authorities: string[];
  email: string;
  name: string;
};

/** Account info per `sub`. The TTL doubles as the authority revocation lag. */
const ACCOUNT_TTL_MS = 60_000;
const accountCache = new Map<string, { account: AccountInfo; expiresAt: number }>();

const NO_ACCOUNT: AccountInfo = { authorities: [], email: "", name: "" };

/**
 * What the account system says about one account: its authorities, and the name and email NEOTMS
 * shows and links on.
 *
 * Keyed by `sub`. A failed lookup is never cached: a transient outage would otherwise lock everyone
 * out for the whole TTL and look exactly like a permissions problem. When the lookup fails we fall
 * back to the last known answer if there is one, and to "no authorities" if there is not.
 */
export async function lookupAccount(accessToken: string, sub: string): Promise<AccountInfo> {
  const cached = accountCache.get(sub);
  if (cached && cached.expiresAt > Date.now()) return cached.account;

  const url = `${NeotmsEnv.NEOTMS_OIDC_ISSUER}/lpx/auth/userInfo`;
  try {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (response.status !== 200) {
      console.error(
        `The account system answered ${response.status} for the account lookup (${sub})`,
      );
      return cached?.account ?? NO_ACCOUNT;
    }
    const body = (await response.json()) as {
      data?: { authorities?: unknown; lkAccountEmail?: unknown; lkAccountName?: unknown };
    };
    const account: AccountInfo = {
      authorities: Array.isArray(body.data?.authorities)
        ? body.data.authorities.filter((item): item is string => typeof item === "string")
        : [],
      email: typeof body.data?.lkAccountEmail === "string" ? body.data.lkAccountEmail : "",
      name: typeof body.data?.lkAccountName === "string" ? body.data.lkAccountName : "",
    };
    accountCache.set(sub, { account, expiresAt: Date.now() + ACCOUNT_TTL_MS });
    return account;
  } catch (err) {
    console.error(`An error occurred while reading the account (${sub}) : ${err}`);
    return cached?.account ?? NO_ACCOUNT;
  }
}

/**
 * Does this account hold the authority that may bootstrap an empty NEOTMS?
 *
 * That authority is `lpx.admin.access`, LPX's own superuser, supplied as
 * `NEOTMS_BOOTSTRAP_AUTHORITY_ID`. BLANK MEANS NO, for every account - that is how the bootstrap is
 * switched off, and it is the setting production should carry once real administrators exist. So the
 * blank check comes first and is not an error: an unset value here is a deliberate configuration,
 * unlike every other auth setting, which is why `isAuthConfigComplete` ignores it.
 *
 * Holding it does not grant any menu or any row. All it does is make the caller eligible for
 * `bootstrapSuperuser` below, which provisions a real staff row with a real role - so the
 * permissions that follow are read back out of the database like everyone else's.
 */
export function holdsBootstrapAuthority(account: AccountInfo): boolean {
  const authority = NeotmsEnv.NEOTMS_BOOTSTRAP_AUTHORITY_ID.trim();
  if (!authority) return false;
  return account.authorities.includes(authority);
}

/**
 * May this LPX account open NEOTMS at all? The coarse tier, and nothing more.
 *
 * Exported because the session manager has to answer the same question for the browser, and the two
 * answers MUST agree. They did not have to agree before this function existed, and the failure that
 * would follow is a bad one: the SPA would render "you do not have access to this system" for an
 * administrator the API is perfectly willing to admit and bootstrap, so the one account that could
 * fix an empty database would be the one told it had no access.
 *
 * Two ways to pass, and the second is strictly a recovery path:
 *
 *   * the app authority - the normal answer for everybody;
 *   * the bootstrap authority - `lpx.admin.access`, which exists so that a NEOTMS with an empty
 *     `staff` table has a way in. See `bootstrapSuperuser`.
 *
 * This decides nothing beyond "may be let as far as the staff lookup". Every request is still
 * checked on its own, and what the caller may DO comes from their role.
 */
export function mayOpenNeotms(account: AccountInfo): boolean {
  return (
    account.authorities.includes(NeotmsEnv.NEOTMS_APP_AUTHORITY_ID) ||
    holdsBootstrapAuthority(account)
  );
}

/* -------------------------------------------------------------------------- */
/* The staff row and the role matrix (fine tier)                              */
/* -------------------------------------------------------------------------- */

/**
 * The resolved caller, per `sub`.
 *
 * Short-lived on purpose. It saves two queries on every request of a burst - which also keeps the
 * cluster idle enough to pause - while bounding how long a revoked role stays usable to about a
 * minute. A longer TTL would make "I removed their access" something an administrator cannot
 * observe, which is the kind of uncertainty that leads to people not using the feature.
 *
 * A failure is never cached, for the same reason as the account lookup. Unlike the account lookup
 * there is no fallback to a stale entry: an authorization decision made from an unreadable database
 * is not a decision, it is a guess.
 */
const CALLER_TTL_MS = 60_000;
const callerCache = new Map<string, { caller: NeotmsCaller; expiresAt: number }>();

const toCaller = (
  sub: string,
  staff: StaffRow,
  account: AccountInfo,
  permissions: GrantedPermissions,
  attributes: ReadonlySet<string>,
): NeotmsCaller => ({
  sub,
  staffId: staff.staffId,
  mgrId: staff.mgrId,
  // The staff row wins for the display name: it is the one the POs and invoices are printed with,
  // and it is the one colleagues recognise. The LPX name is the fallback for a freshly linked row.
  name: staff.name ?? account.name,
  email: staff.email ?? account.email,
  corpCode: staff.corpCode,
  roleId: staff.roleId,
  roleCode: staff.roleCode,
  roleName: staff.roleName,
  permissions: withLeadReport(staff, permissions),
  attributes,
  isSuperuser:
    attributes.has(NEOTMS_USER_ATTRIBUTE_SUPERUSER) || holdsBootstrapAuthority(account),
  viewScope: staff.viewScope,
  /*
   * Unconditional. See the comment on VIEW_SCOPE_ALL above for why, and for what to put back:
   *
   *   staff.viewScope !== null && VIEW_SCOPE_ALL.has(staff.viewScope.trim().toUpperCase())
   */
  seesEveryRow: true,
});

/**
 * Find this identity's staff row, linking it just-in-time on a first sign-in.
 *
 * Returns null when there is no staff row to be had. That is a 403, not a 401: the account is
 * perfectly real and perfectly authenticated, it simply is not a NEOTMS staff member - and an
 * administrator has to create or claim the row. Answering 401 would send the browser back around
 * the sign-in loop, which succeeds, which refuses again, forever.
 */
async function resolveStaff(sub: string, account: AccountInfo): Promise<StaffRow | null> {
  const existing = (await pgQuery(StaffByLpxSubOps(sub))).data;
  if (existing) return existing;

  // Just-in-time linking (Q20): the legacy staff accounts and the LPX accounts have virtually no
  // overlap, so the link is made on first sign-in rather than migrated. Email is all the two
  // systems share, so without one there is nothing to match on.
  if (!account.email) {
    console.warn(`No staff row is linked to ${sub}, and the account system reported no email.`);
    return null;
  }

  const candidate = (await pgQuery(StaffUnclaimedByEmailOps(account.email))).data;
  if (!candidate) {
    console.warn(`No unclaimed staff row matches ${account.email} (${sub}).`);
    return null;
  }

  const claimed = (await pgQuery(StaffClaimOps(candidate.staffId, sub))).data;
  if (!claimed) {
    // Another sign-in claimed it between the two statements. One of them is this same person
    // arriving twice - a double-clicked login, or two tabs - so read back by sub before giving up.
    console.warn(`The staff row ${candidate.staffId} was claimed by someone else; re-reading.`);
    return (await pgQuery(StaffByLpxSubOps(sub))).data;
  }

  console.info(`Linked staff row ${claimed.staffId} (${claimed.mgrId}) to the identity ${sub}.`);
  return claimed;
}

/**
 * Why a staff row cannot be used to administer NEOTMS, or null if it can.
 *
 * Three states, and the point of grouping them is that they are indistinguishable to the person
 * affected - all three produce a NEOTMS nobody can do anything in:
 *
 *   * "missing"  - no row at all. What `db/002..005` leaves behind: the schema applies, the deploy
 *                  succeeds, and the first sign-in is refused as "not registered as NEOTMS staff".
 *   * "inactive" - a row exists and carries this subject, but `active = false`. Note this case can
 *                  only be reached HERE and not through `resolveStaff`'s just-in-time link, which
 *                  requires `active = true` to adopt a candidate at all.
 *   * "no role"  - active, linked, and `role_id IS NULL`, so the permission matrix comes back empty
 *                  and every menu is refused. Just as locked out as "missing", only it looks like a
 *                  working login into an application with no features.
 */
function whyUnusable(staff: StaffRow | null): "missing" | "inactive" | "no role" | null {
  if (!staff) return "missing";
  // `active` is the "may currently sign in" flag. A departed employee's row is kept because every
  // historical project references it, so the flag is the only thing standing between a kept row
  // and a working login.
  if (!staff.active) return "inactive";
  if (!staff.roleId) return "no role";
  return null;
}

/**
 * Provision or repair the staff row of an LPX administrator, so an empty NEOTMS has a way in.
 *
 * THE PROBLEM THIS SOLVES. Immediately after the schema is applied, `staff`, `sys_role` and
 * `sys_menu` are empty. Every sign-in is then refused for want of a staff row - including the
 * sign-in of the person who would have created the staff rows - and NEOTMS has no route that writes
 * one, because staff administration is itself behind the guard. Without this branch the only
 * recovery is the database password and a psql client, which is a worse thing to require than this
 * is to allow.
 *
 * WHY THE AUTHORITY AND NOT AN EMPTY-TABLE TEST. "Allow this while `staff` has no rows" sounds
 * tighter and is worse: the ETL loads the legacy staff rows, the table stops being empty, and the
 * administrators are silently locked out again at the exact moment they are needed - mid-migration,
 * with a half-loaded database. Keying on the authority means the capability is revoked by revoking
 * the authority, which is a deliberate act somebody can see.
 *
 * WHY THIS GRANTS NOTHING NEW. A holder of `lpx.admin.access` can already read and rewrite LPX's
 * authority tables, including which accounts hold the NEOTMS app authority - so they could already
 * grant themselves NEOTMS access and then be adopted by the ordinary path. This only saves the step.
 * The honest consequence, stated here and in db/006_bootstrap.sql section 4: SUCH A HOLDER CANNOT BE
 * LOCKED OUT OF NEOTMS FROM INSIDE NEOTMS. Revocation is on LPX, or by blanking
 * `NEOTMS_BOOTSTRAP_AUTHORITY_ID`.
 *
 * All of the decision is in the SQL function - one statement, therefore atomic under the pooler's
 * transaction mode, therefore immune to two administrators signing in at once and ending up with two
 * staff rows for one person. See StaffBootstrapSuperuserOps. It returns the id only, so the row is
 * re-read: a volatile function and a join in the same statement would read the pre-call snapshot.
 *
 * Returns null rather than throwing on a surprise - a bootstrap that did not take is a 403, same as
 * any other unusable row, and the log says what happened.
 */
async function bootstrapSuperuser(
  sub: string,
  account: AccountInfo,
  reason: "missing" | "inactive" | "no role",
): Promise<StaffRow | null> {
  const email = account.email.trim() || null;
  const name = account.name.trim() || null;

  // NULL, not "", when userInfo omitted them: the function distinguishes "no email to adopt by"
  // from an email, and '' stored in `mgr_email` would break every IS NULL test on that column.
  await pgQuery(StaffBootstrapSuperuserOps(sub, email, name));
  const staff = (await pgQuery(StaffByLpxSubOps(sub))).data;

  const stillUnusable = whyUnusable(staff);
  if (!staff || stillUnusable) {
    // Should not happen: the function either returns a usable id or raises. Worth its own message
    // because "it ran and the row is still wrong" and "it failed" need different investigations.
    console.error(
      `The bootstrap ran for ${sub} but the staff row is still unusable (${stillUnusable}).`,
    );
    return null;
  }

  /*
   * THE AUDIT RECORD, and for one case it is the only one that exists.
   *
   * db/006_bootstrap.sql section 5 has a review query over the database, but it cannot see
   * everything: a row that was ADOPTED rather than minted keeps its original `created_by`, and one
   * that already carried an explicit role was reactivated rather than escalated - so it leaves no
   * trace in `staff` distinguishable from ordinary use. This line is therefore the authoritative
   * record, and it carries everything an auditor needs to reconstruct the event: who, which
   * identity, what was wrong before, and what they hold now.
   *
   * `console.warn` and not `info`, so it survives a log level raised to quiet the request log. This
   * should be a rare line - a handful at go-live and then never - and a reader who finds a fresh one
   * months later should feel the same prickle as they would at a sudo entry.
   */
  console.warn(
    `NEOTMS BOOTSTRAP: the authority ${NeotmsEnv.NEOTMS_BOOTSTRAP_AUTHORITY_ID} provisioned ` +
      `staff ${staff.staffId} (${staff.mgrId}, ${staff.email ?? "no email"}) for the identity ` +
      `${sub}; the row was "${reason}" before, and now holds the role ` +
      `${staff.roleCode ?? "none"} with view scope ${staff.viewScope ?? "none"}.`,
  );
  return staff;
}

/**
 * What the staff lookup found, for a caller we have already authenticated as an LPX account.
 *
 * Three outcomes rather than `NeotmsCaller | null`, because the three need three different answers
 * from the API and the old null conflated two of them:
 *
 *   * `ok`           - a usable staff row. Note this INCLUDES a row with no role: that person is
 *                      signed in and can do nothing, which is a real state the UI has to describe
 *                      (see `NeotmsCaller.roleId`), not a refusal.
 *   * `unregistered` - no staff row for this identity, and none to link to. Until self-registration
 *                      existed this was simply a 403; now it is the one state a user can get
 *                      themselves out of, so it has to be reportable rather than only refusable.
 *   * `inactive`     - a row exists and carries this subject, but `active = false`. A refusal, and
 *                      deliberately NOT offered the sign-up form: minting a second row for somebody
 *                      an administrator switched off would hand back the access that was removed,
 *                      and it would split their project history across two `mgr_id`s.
 */
export type CallerState =
  | { kind: "ok"; caller: NeotmsCaller }
  | { kind: "unregistered" }
  | { kind: "inactive" };

async function resolveCallerState(sub: string, account: AccountInfo): Promise<CallerState> {
  const cached = callerCache.get(sub);
  if (cached && cached.expiresAt > Date.now()) return { kind: "ok", caller: cached.caller };

  let staff = await resolveStaff(sub, account);

  /*
   * The bootstrap sits HERE, and not inside `resolveStaff`, for a reason that is easy to get wrong:
   * `resolveStaff` returns a row it found whether or not that row is usable. An `active = false` row
   * carrying this subject is FOUND - `StaffByLpxSubOps` filters only on `deleted` - so an inactive
   * administrator never reaches a null return and a bootstrap hidden behind one would never fire for
   * them. The eligibility test has to see the row, not the absence of one.
   */
  const unusable = whyUnusable(staff);
  /*
   * NOT for "missing", and that exclusion is the point of this branch rather than an oversight.
   *
   * A holder of the bootstrap authority with NO staff row used to be minted one right here,
   * silently, on their first request: they never saw the sign-up form, so NEOTMS never learned the
   * English name that goes on foreign documents, the phone number or the position - and the only
   * record of the event was a log line. They now fall through to `unregistered` and are offered the
   * same form as everybody else, and `POST /api/v0/registration` recognises the authority and
   * approves the row on submission through `staff_self_register_bootstrap()`. The same destination,
   * one screen earlier, with the fields filled in by the person they describe.
   *
   * What remains here are the two states with no form to offer. An `inactive` row is never shown
   * the sign-up form on purpose - minting a second row for somebody an administrator switched off
   * would hand back the access that was removed - and a `no role` row already has a session, the
   * waiting screen, so there is nothing to submit. Both are repairs of a row that EXISTS, and both
   * are still the way back in for an administrator who has locked themselves out of NEOTMS.
   *
   * WHAT IS LOST, SAID PLAINLY. `staff_bootstrap_superuser()` can adopt an unclaimed legacy row by
   * email; `staff_self_register_bootstrap()` cannot, because it inherits that refusal from the
   * function it wraps. The just-in-time link above still adopts an ACTIVE unclaimed row on every
   * sign-in, so what is no longer adopted is narrow: an administrator whose legacy row arrived from
   * the ETL inactive or soft-deleted now gets a fresh row rather than their old one, and their
   * history stays under the old `mgr_id` until somebody merges the two by hand. The alternative was
   * an adopt-by-email branch inside the one write path an unapproved account can reach, which is
   * exactly what db/001 section 1(b) refuses and explains at length.
   */
  if (unusable && unusable !== "missing" && holdsBootstrapAuthority(account)) {
    // Only on success, so a bootstrap that did not take leaves the caller exactly where they would
    // have been without it. The "no role" case is the one that matters: that row is active, and
    // overwriting it with a null would turn a session with no permissions into no session at all -
    // a recovery path making things worse than not running.
    const bootstrapped = await bootstrapSuperuser(sub, account, unusable);
    if (bootstrapped) staff = bootstrapped;
  }

  if (!staff) return { kind: "unregistered" };
  if (!staff.active) {
    console.warn(`The staff row ${staff.staffId} is inactive; refusing ${sub}.`);
    return { kind: "inactive" };
  }

  /*
   * Two short reads, and the attributes are read even when the role is null. A staff row awaiting
   * approval holds no permissions, but it may already have been marked as a PM - and the project
   * pickers have to list them, because naming somebody as the PM of a project is not something
   * they do, it is something done to them.
   */
  const permissions = staff.roleId
    ? (await pgQuery(RolePermissionsOps(staff.roleId))).data
    : (new Set<string>() as GrantedPermissions);
  const attributes = (await pgQuery(StaffAttributesOps(staff.staffId))).data;

  const caller = toCaller(sub, staff, account, permissions, attributes);
  callerCache.set(sub, { caller, expiresAt: Date.now() + CALLER_TTL_MS });
  return { kind: "ok", caller };
}

/* -------------------------------------------------------------------------- */
/* The guard                                                                  */
/* -------------------------------------------------------------------------- */

/** Pull the bearer token out of the request headers, whatever case they arrived in. */
function bearerToken(headers: Record<string, string> | undefined): string | null {
  const raw = headers?.authorization ?? headers?.Authorization ?? null;
  if (!raw) return null;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match ? match[1]!.trim() : null;
}

const UNAUTHENTICATED: ResponseData<string> = { status: 401, body: "Unauthenticated" };

/* -------------------------------------------------------------------------- */
/* Tier two on its own: a verified account, no staff row required             */
/* -------------------------------------------------------------------------- */

/** A caller we know the identity of, before asking who they are inside NEOTMS. */
export type LpxIdentity = {
  /** The OIDC subject. */
  sub: string;
  /** What the account system says about them - including the name and email a sign-up prefills. */
  account: AccountInfo;
};

export type IdentityResult =
  | { ok: true; identity: LpxIdentity }
  | { ok: false; response: ResponseData<string> };

/**
 * Steps 1 and 2 of the three at the top of this file: a genuine token for this app, held by an
 * account that may open NEOTMS. Step 3 - who they are inside NEOTMS - is not asked.
 *
 * TWO ROUTES AND ONLY TWO MAY USE THIS, and both exist because of the same chicken-and-egg:
 *
 *   * `GET /api/v0/me` - has to be able to answer "you have no staff row, here is the form". Behind
 *     `requireNeotmsAccess` that answer is a 403 with no body the SPA can act on, so the person who
 *     could register gets the one screen that does not mention registering.
 *   * `POST /api/v0/registration` - creates the staff row. It cannot require one.
 *
 * Nothing else should take this tier, and the reason is worth stating because the flag is one word
 * in a route table: an endpoint on this tier is reachable by EVERY employee with the NEOTMS app
 * authority, approved or not. That is the correct audience for "tell me my own status" and "put me
 * in the queue" and for nothing else. The two handlers that use it must therefore treat the account
 * as an identity only - never as a permission - and neither reads or writes a business table.
 *
 * Statuses match `requireNeotmsAccess` exactly, minus the ones that come from the staff lookup:
 * 500 for a missing setting, 401 for an identity we cannot establish, 403 for an account refused by
 * the coarse tier.
 */
export async function requireLpxAccountOnly(
  headers: Record<string, string> | undefined,
): Promise<IdentityResult> {
  if (!isAuthConfigComplete()) {
    console.error("The authentication settings are incomplete; refusing every request.");
    return {
      ok: false,
      response: { status: 500, body: "The server is not configured for authentication" },
    };
  }

  const token = bearerToken(headers);
  if (!token) return { ok: false, response: UNAUTHENTICATED };

  let sub: string;
  try {
    sub = (await verifyAccessToken(token)).sub;
  } catch (err) {
    console.error(`An access token was rejected : ${err}`);
    return { ok: false, response: UNAUTHENTICATED };
  }

  const account = await lookupAccount(token, sub);
  if (!mayOpenNeotms(account)) {
    // The same 403 the full guard gives, and for the same reason: this account may not open NEOTMS
    // at all, so offering it a sign-up form would be offering a queue it can never be let out of.
    return { ok: false, response: { status: 403, body: "Not permitted" } };
  }

  return { ok: true, identity: { sub, account } };
}

/**
 * Who this identity is inside NEOTMS, for a caller `requireLpxAccountOnly` has already admitted.
 *
 * Exported for `GET /api/v0/me`, which is the one endpoint that has to describe all three outcomes
 * rather than refuse two of them. Throws on a database failure rather than inventing a state - the
 * caller wraps it in `runDb`, which is the same translation `requireNeotmsAccess` does inline.
 */
export async function resolveRegistration(identity: LpxIdentity): Promise<CallerState> {
  return resolveCallerState(identity.sub, identity.account);
}

/* -------------------------------------------------------------------------- */
/* The full guard                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Let the request through only for a verified LPX account that holds the app authority and has a
 * usable NEOTMS staff row.
 *
 * Returns the response to send on refusal rather than throwing, so the caller stays a plain
 * handler. The status codes are chosen to be distinguishable, because an operator looking at a
 * refusal needs to know which of four different things went wrong:
 *
 *   500 - a setting is missing, or the database could not be read. An operator error or an outage,
 *         never the caller's fault. It must not read as "not allowed", or a misconfigured deploy
 *         would look exactly like a correctly refused request.
 *   401 - we cannot tell who this is. Signing in again is the right response.
 *   403 - we can tell, and they may not. Signing in again will not help, and an administrator has
 *         to act. This covers both "no NEOTMS authority" and "no staff row".
 *   503 - a transient database failure that outlived the retries: the pooler refused a connection,
 *         or the connection dropped mid-statement. Try again in a moment; see PostgresUtils.
 */
export async function requireNeotmsAccess(
  headers: Record<string, string> | undefined,
): Promise<GuardResult> {
  // Steps 1 and 2, shared with the account-only tier above so the two cannot drift apart. A
  // difference between them would be the worst kind: one endpoint admitting a token the next
  // refuses, with nothing in either log saying why.
  const identity = await requireLpxAccountOnly(headers);
  if (!identity.ok) return { ok: false, response: identity.response };
  const { sub, account } = identity.identity;

  let state: CallerState;
  try {
    state = await resolveCallerState(sub, account);
  } catch (err) {
    // A database failure is not a permission decision. Reporting it as one would be the legacy
    // system's defining mistake repeated: nobody could tell a deployment problem from a refusal.
    const detail = exceptionToErrorResponse(err);
    console.error(`The staff row for ${sub} could not be read : ${detail.name} ${detail.message}`);
    return {
      ok: false,
      response: {
        status: detail.status,
        body:
          detail.status === 503
            ? "The database is waking up. Please try again in a moment."
            : "The caller could not be identified",
        ...(detail.status === 503 && { headers: { "Retry-After": "2" } }),
      },
    };
  }

  if (state.kind !== "ok") {
    /*
     * One 403 for both refusals, and the wording is unchanged from before self-registration existed.
     *
     * It is tempting to say "register yourself at /signup" here. Don't: this body is what an API
     * client sees, and the SPA never shows it - it asks `GET /api/v0/me`, which reports the state
     * properly and renders either the sign-up form or the waiting notice. Naming the two cases
     * differently in this string would also tell an unauthorized caller whether a given LPX account
     * has a NEOTMS staff row, which is a fact worth nobody's while.
     */
    return {
      ok: false,
      response: {
        status: 403,
        body: "This account is not registered as NEOTMS staff. Please contact an administrator.",
      },
    };
  }

  // 계정 전환 (팀장님 2026-12-08) - only after the real caller is known; see resolveActAs.
  const target = actAsTarget(headers);
  if (target) {
    try {
      return await resolveActAs(state.caller, target);
    } catch (err) {
      const detail = exceptionToErrorResponse(err);
      console.error(`The act-as target ${target} could not be read : ${detail.name} ${detail.message}`);
      return { ok: false, response: { status: detail.status, body: "The caller could not be identified" } };
    }
  }

  return { ok: true, caller: state.caller };
}

/* -------------------------------------------------------------------------- */
/* 계정 전환 — a system administrator using the app as another staff member     */
/* -------------------------------------------------------------------------- */

/**
 * The request header that asks for 계정 전환 (팀장님 2026-12-08): the staff id to act as.
 *
 * The SPA keeps the chosen id in sessionStorage and sends it on every call. The header is a REQUEST,
 * never a grant: it is honoured only after the real caller has been resolved from their own token and
 * found to be a system administrator, on every request. Anybody else sending it is refused with 403 -
 * not ignored - so a forged header is noticed rather than silently dropped.
 */
export const ACT_AS_HEADER = "x-neotms-act-as";

/** Who may switch: the 시스템관리자 role or the superuser override - the same test as the sheet admin. */
export const mayActAs = (caller: Pick<NeotmsCaller, "roleCode" | "isSuperuser" | "attributes">): boolean =>
  caller.roleCode === "NEOTMS_SYSADMIN" || caller.isSuperuser || caller.attributes.has(NEOTMS_USER_ATTRIBUTE_SUPERUSER);

export function actAsTarget(headers: Record<string, string> | undefined): string | null {
  if (!headers) return null;
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === ACT_AS_HEADER) {
      const v = (value ?? "").trim();
      return v.length > 0 ? v : null;
    }
  }
  return null;
}

/** An account with no authorities - so the switched caller never inherits the administrator's bootstrap override. */
const NO_AUTHORITY: AccountInfo = { authorities: [], email: "", name: "" };

/**
 * Turn the real caller into the staff member they asked to act as, or refuse.
 *
 * The switched caller is built from the target's own staff row, role grants and attributes, exactly
 * as that person's sign-in would build it - except that `isSuperuser` comes from the target's
 * attributes alone (`NO_AUTHORITY`), so a switch to an ordinary PM really is an ordinary PM.
 *
 * Every switched request leaves a `console.warn` naming both people: records written during the
 * switch carry the target's mgr_id in created_by, so this log line is where the real author is.
 */
export async function resolveActAs(real: NeotmsCaller, targetId: string): Promise<GuardResult> {
  const refuse = (status: number, body: string): GuardResult => ({ ok: false, response: { status, body } });
  if (!mayActAs(real)) return refuse(403, "계정 전환은 시스템관리자만 할 수 있습니다.");
  if (!/^\d{1,19}$/.test(targetId)) return refuse(400, "전환할 계정 번호가 올바르지 않습니다.");
  if (targetId === real.staffId) return { ok: true, caller: real };
  const staff = (await pgQuery(StaffByIdOps(targetId))).data;
  if (!staff || !staff.active || !staff.roleId) {
    return refuse(409, "그 계정으로는 전환할 수 없습니다 — 사용 중지됐거나 역할이 없는 계정입니다. [계정 복귀]를 눌러 주세요.");
  }
  const permissions = (await pgQuery(RolePermissionsOps(staff.roleId))).data;
  const attributes = (await pgQuery(StaffAttributesOps(staff.staffId))).data;
  const caller: NeotmsCaller = {
    ...toCaller(`act-as:${staff.staffId}`, staff, NO_AUTHORITY, permissions, attributes),
    actingAs: { staffId: real.staffId, mgrId: real.mgrId, name: real.name },
  };
  console.warn(`NEOTMS ACT-AS: ${real.mgrId} (staff ${real.staffId}) is acting as ${staff.mgrId} (staff ${staff.staffId}).`);
  return { ok: true, caller };
}

/* -------------------------------------------------------------------------- */
/* Per-menu checks, for handlers                                              */
/* -------------------------------------------------------------------------- */

/**
 * May this caller take this action on this menu?
 *
 * The guard answers "may they be here at all". This answers "may they do this", and it has to be
 * asked per route because that is the granularity the matrix has. A menu the role has no row for is
 * refused - absent means no rights, not unrestricted.
 */
export function hasPermission(caller: NeotmsCaller, permission: NeotmsPermission): boolean {
  /*
   * The superuser override, checked before the grant set and not folded into it.
   *
   * Folding it in - seeding `permissions` with everything when the attribute is held - would read
   * the same at every call site and be wrong in one place that matters: the administration screen
   * shows a role's grants, and a superuser's role would then appear to hold permissions nobody
   * granted it. The override belongs to the person, not to their role.
   */
  if (caller.isSuperuser) return true;
  return caller.permissions.has(permission);
}

/** The 403 to return when `hasPermission` says no. Phrased so a user knows who to ask. */
export function permissionRefusal(permission: NeotmsPermission): ResponseData<string> {
  return {
    status: 403,
    body: `Your role does not permit this action (${permission}). Please contact an administrator.`,
  };
}

/* -------------------------------------------------------------------------- */
/* Test seams                                                                 */
/* -------------------------------------------------------------------------- */

/** Test-only: forget the cached key set, account info and resolved callers. */
export function _resetAuthGuard(): void {
  _resetTokenVerifier();
  accountCache.clear();
  callerCache.clear();
}

/**
 * Test-only: age every cached entry out without discarding it.
 *
 * Expiring is not the same as clearing: an expired account entry is still the last known answer,
 * which is what a failed lookup falls back to. Clearing would hide exactly the behaviour worth
 * testing.
 */
export function _expireAuthCaches(): void {
  for (const entry of accountCache.values()) entry.expiresAt = 0;
  for (const entry of callerCache.values()) entry.expiresAt = 0;
}
