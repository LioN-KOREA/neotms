// SPDX-License-Identifier: MIT
//
// The navigation tree, read from `sys_menu`.
//
// This is the only query in the domain layer that reads a table nobody filters by caller: a menu is
// not data about a customer, it is the shape of the application. What differs per caller is which of
// these menus they hold rights on, and that comes from the role matrix already resolved by the guard
// (`caller.permissions`) rather than from a second join here.
//
// Separating the two is what lets `/api/v0/me` answer in one query. It also means an unmapped
// `menu_id` - and the ids in `NeotmsMenus.ts` are still UNCONFIRMED against the legacy SY_MENU rows
// - shows up as a menu the UI renders with no rights rather than as a menu that vanishes.

import { type SqlOps, type SqlRow, param, readBool, readInt, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { SelfProfileComplete } from "../neotms.schemas.js";

export type MenuNode = {
  menuId: string;
  name: string | null;
  parent: string | null;
  depth: number | null;
  /** Legacy `.asp` path for migrated rows. The UI maps it to a route; see the DDL comment. */
  url: string | null;
  ordNo: number | null;
};

/**
 * Every active menu, in the order the navigation renders.
 *
 * Ordered by `ord_no` with `menu_id` as the tiebreak, because `ord_no` is nullable in the legacy
 * data and NULLs would otherwise make the menu order differ between two calls - a navigation bar
 * that reshuffles itself on refresh reads as a bug long before anyone suspects the data.
 */
export const MenuTreeOps: () => SqlOps<MenuNode[]> = () => ({
  sql: `
    SELECT m.menu_id     AS menu_id,
           m.menu_name   AS menu_name,
           m.menu_parent AS menu_parent,
           m.menu_depth  AS menu_depth,
           m.menu_url    AS menu_url,
           m.ord_no      AS ord_no
      FROM sys_menu m
     WHERE m.active = true
     ORDER BY m.ord_no NULLS LAST, m.menu_id
  `,
  parameters: [],
  mapper: (rows: SqlRow[]): MenuNode[] =>
    rows
      // A row with no `menu_id` cannot be granted rights on, so it would render as a dead entry.
      .filter((row) => (readText(row, "menu_id") ?? "").length > 0)
      .map((row) => ({
        menuId: readText(row, "menu_id")!,
        name: readText(row, "menu_name"),
        parent: readText(row, "menu_parent"),
        depth: readInt(row, "menu_depth"),
        url: readText(row, "menu_url"),
        ordNo: readInt(row, "ord_no"),
      })),
});

/** 내 정보의 영문 이름·전화·팀·직위 (팀장님 2026-12-09). */
export type ProfileMore = {
  nameEng: string | null;
  phone: string | null;
  team: string | null;
  position: string | null;
  /** Whether this person still owes the one-time onboarding screen; see the query. */
  profileSetup: boolean;
};

/**
 * The four profile fields the account screen shows beyond what the session token already carries.
 *
 * `btrim(mgr_team)` because the legacy data has leading and trailing spaces in that column, and the
 * team name is compared against the code list on the client - an untrimmed value matches nothing and
 * the field renders empty for somebody whose team is set.
 */
export const ProfileMoreOps = (staffId: string): SqlOps<ProfileMore | null> => ({
  sql: `
    SELECT mgr_name_eng,
           mgr_phone,
           btrim(mgr_team) AS mgr_team,
           mgr_position,
           /*
            * Does this person still owe the one-time onboarding screen? (팀장님 2026-12-31)
            *
            * Both halves are needed, and the second one is the non-obvious half.
            *
            * updated_at IS NULL means nobody has edited this row since it was created - the
            * 사용자 관리 update stamps it (StaffAdminUpdateOps), so an approved employee normally
            * has a value here, because approving them WAS such an edit.
            *
            * created_by IS DISTINCT FROM 'self-registration' excludes a row the person made
            * themselves. staff_self_register() does not set updated_at, so without this an LPX
            * administrator - approved on the spot, by the authority on their token, with no
            * administrative edit in between - would finish the sign-up form and be handed the
            * onboarding form immediately afterwards, asking for what they had just typed.
            *
            * staff.created_by reserves THREE such markers, and the two halves between them sort
            * all three correctly:
            *
            *   'self-registration'    - excluded here by name. They typed the form.
            *   'lpx-bootstrap-signup' - also typed the form, and excluded by the OTHER half:
            *                            staff_self_register_bootstrap() stamps updated_at when it
            *                            grants the role. No second rule needed, which is why this
            *                            one names a single marker.
            *   'lpx-bootstrap'        - INCLUDED, deliberately. That row was minted silently at
            *                            sign-in by staff_bootstrap_superuser() with nothing but a
            *                            name and an email off the token - no phone, no 영문 이름, no
            *                            직위, and nobody ever asked. It is the clearest case of an
            *                            approved account with an unfilled profile.
            *
            * What is left is a row that arrived some other way and that nobody has confirmed: the
            * provisioned accounts this screen exists for.
            */
           (updated_at IS NULL AND created_by IS DISTINCT FROM 'self-registration') AS profile_setup
      FROM staff
     WHERE id = :staff_id
  `,
  parameters: [param("staff_id", staffId, "id")],
  mapper: (rows) =>
    rows[0]
      ? {
          nameEng: readText(rows[0], "mgr_name_eng"),
          phone: readText(rows[0], "mgr_phone"),
          team: readText(rows[0], "mgr_team") || null,
          position: readText(rows[0], "mgr_position"),
          profileSetup: readBool(rows[0], "profile_setup") === true,
        }
      : null,
});

/**
 * The one-time onboarding form's write: the caller filling in their OWN row.
 *
 * Four columns and `updated_at`. `mgr_position` is not among them - see SelfProfileCompleteSchema
 * for why that absence is the whole security story of this screen.
 *
 * `updated_at = now()` is what ends the onboarding state, since that column is half of the test
 * above. It means "a human has confirmed this row", which is true of an administrator's edit and
 * equally true of the owner filling it in, and the two cases do not need telling apart - neither
 * one still owes the form.
 *
 * Every column is assigned unconditionally, including from `undefined`. The form shows all four
 * fields and submits all four, so a field arriving empty means the person left it empty; treating
 * that as "do not touch" would make a cleared field silently come back. `settable` is still used by
 * the schema because `null` and `''` must not reach the column as different things - `NULLIF` here
 * does that, matching staff_self_register().
 */
export const SelfProfileCompleteOps = (staffId: string, input: SelfProfileComplete): SqlOps<boolean> => ({
  sql: `
    UPDATE staff
       SET mgr_name     = btrim(:name),
           mgr_name_eng = NULLIF(btrim(COALESCE(:name_eng, '')), ''),
           mgr_email    = NULLIF(btrim(COALESCE(:email, '')), ''),
           mgr_phone    = NULLIF(btrim(COALESCE(:phone, '')), ''),
           updated_at   = now()
     WHERE id = :staff_id AND deleted = false
    RETURNING id
  `,
  parameters: [
    param("name", input.name, "text"),
    param("name_eng", input.nameEng ?? null, "text"),
    param("email", input.email ?? null, "text"),
    param("phone", input.phone ?? null, "text"),
    param("staff_id", staffId, "id"),
  ],
  mapper: (rows) => rows.length > 0,
});
