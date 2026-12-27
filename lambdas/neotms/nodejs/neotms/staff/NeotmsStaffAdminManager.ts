// SPDX-License-Identifier: MIT
//
// The staff administration endpoints: who works here, what roles exist, and who holds which.
//
// ## This is the most dangerous endpoint in the application
//
// `PATCH /api/v0/admin/staff/:id` writes `staff.role_id`, and every permission in NEOTMS resolves
// from that column through `sys_role_permission`. A caller who can reach this route can grant
// themselves or anybody else every permission there is. That is not a flaw - somebody has to be
// able to approve a new colleague - but it does mean the gate on the route table
// (`permission: NEOTMS_PERMISSION_STAFF_UPDATE`) is the single thing standing between a PM and
// total control of the system.
//
// In LKTMS the equivalent value arrived in an unsigned cookie. The improvement is not merely that
// it now lives in a table; it is that the write has exactly one statement (`StaffAdminUpdateOps`),
// one route, and one menu, so the question "what can change somebody's permissions" has a finite
// answer.
//
// ## Why the self-lockout guards are here and not in the database
//
// Two refusals below stop a caller editing their own row into uselessness. They are in TypeScript
// rather than in a CHECK constraint because they depend on WHO IS ASKING, which the database does
// not know - the connection is a single pooled application role, not the end user. A trigger would
// have to be told the caller, i.e. trust a value the application passed it, which is the same trust
// boundary with more moving parts.
//
// ## What these guards do NOT cover, stated plainly
//
// They stop a caller CLEARING their own role or DEACTIVATING themselves. They do not stop a caller
// assigning themselves a role that happens to lack staff administration rights, and they do not
// stop the last administrator demoting a DIFFERENT administrator. Either can leave the company with
// nobody able to assign roles.
//
// A complete guard would be "refuse if this change leaves no active staff holding
// NEOTMS_PERMISSION_STAFF_UPDATE". It is NOT implemented here, and the reason it used to give no
// longer holds: the count needed a flag mapping (`role_3` read as "update") that was never
// confirmed against the legacy source, and a security refusal built on an unverified mapping
// either blocks legitimate changes or permits the lockout it was written to prevent.
//
// With a flat permission list there is no mapping to be wrong about. The guard is now one query:
//
//   SELECT count(*) FROM staff s
//     JOIN sys_role_permission p ON p.role_id = s.role_id
//    WHERE s.active AND NOT s.deleted
//      AND p.permission = 'NEOTMS_PERMISSION_STAFF_UPDATE'
//
// db/003_access_control.sql section 4 runs exactly that check, as a migration-time abort, which is
// where it was first needed. Adding it here is outstanding work, not a decision against it. Until
// then the recovery path is the documented one:
//
//   SELECT staff_bootstrap_superuser(...); -- db/001_schemas.sql
//
// which re-mints or repairs a superuser from the SQL editor.

import { pgExecute, pgQuery, sqlState } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import { isSheetAdmin } from "../pmsheet/NeotmsSheetAccess.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import type { StaffAdminUpdate } from "../neotms.schemas.js";
import {
  RoleListOps,
  StaffAdminGetOps,
  StaffAdminListOps,
  StaffAdminUpdateOps,
  StaffHistoryInsertOps,
  StaffHistoryListOps,
  type RoleOption,
  type StaffAdminRow,
} from "./NeotmsStaffAdmin.dbops.js";

/** `staff.role_id` names a `sys_role` row that does not exist. */
const FOREIGN_KEY_VIOLATION = "23503";

export type StaffListView = { items: StaffAdminRow[] };
export type RoleListView = { items: RoleOption[] };

/**
 * Every staff row, approval-pending first.
 *
 * Takes no caller. A staff directory is not row-scoped data - `view_scope` narrows business tables
 * to "rows I own", and there is no sense in which an administrator owns a colleague - and an
 * administrator who could not see a pending request could not approve it. The gate is the menu, not
 * the WHERE clause.
 */
export async function listStaff(): Promise<ResponseData<StaffListView | string>> {
  return runDb("list staff", async () => {
    const items = (await pgQuery(StaffAdminListOps())).data;
    return ok({ items });
  });
}

/**
 * The assignable roles, for the dropdown.
 *
 * Separate from the staff listing rather than embedded in it: the role list is the same four or
 * five rows for every caller, and folding it into each staff response would send it again on every
 * refresh of a screen whose whole job is to be refreshed after a write.
 */
export async function listRoles(): Promise<ResponseData<RoleListView | string>> {
  return runDb("list roles", async () => {
    const items = (await pgQuery(RoleListOps())).data;
    return ok({ items });
  });
}

/**
 * Assign a role, a view scope, or the active flag.
 *
 * `input.roleId === null` is the interesting case and it is deliberately distinguishable from
 * `roleId` being absent: the schema is a `v.partial`, so an omitted key arrives as `undefined` and
 * an explicit `null` arrives as `null`. The two mean different things - "do not touch the role" and
 * "take the role away" - and conflating them would turn a scope-only edit into a silent revocation.
 */
export async function updateStaff(
  caller: NeotmsCaller,
  id: string,
  input: StaffAdminUpdate,
): Promise<ResponseData<StaffAdminRow | string>> {
  if (Object.keys(input).length === 0) {
    return badRequest(
      "No editable field was supplied. This endpoint writes `roleId`, `active`, `team`, " +
        "`position`, and - for a system administrator only - `name`, `nameEng`, `email` and `phone`.",
    );
  }

  /*
   * 이름·연락처 (팀장님 2026-12-09) — 시스템관리자만. '역할 배정' 권한만 있는 관리자는 지금처럼
   * 역할·사용 여부·팀·직위만 고친다.
   */
  const personal = ["name", "nameEng", "email", "phone"] as const;
  if (personal.some((k) => input[k] !== undefined) && !isSheetAdmin(caller)) {
    return { status: 403, body: "이름·영문 이름·이메일·전화는 시스템관리자만 고칠 수 있습니다." };
  }

  /*
   * The caller editing their own row.
   *
   * Refused rather than merely warned about, because the two failures are not symmetrical. If the
   * refusal is wrong the caller asks a colleague to make the change, which costs a minute. If the
   * refusal is missing and the change goes through, the caller is locked out of the screen that
   * would undo it, and recovery is a SQL statement run by whoever has database access - which on
   * this deployment is one person.
   *
   * `caller.staffId` and `id` are both `bigint`-as-string from the same column, so `===` compares
   * what it looks like it compares. No parsing, no radix, no Number() above 2^53.
   */
  if (id === caller.staffId) {
    if (input.roleId === null) {
      return {
        status: 409,
        body:
          "You cannot remove your own role. Doing so would revoke your access to this screen, " +
          "and nobody can restore a role except somebody who still has this screen. Ask another " +
          "administrator to change your role, or keep your role and change the other fields.",
      };
    }
    if (input.active === false) {
      return {
        status: 409,
        body:
          "You cannot deactivate your own account. If you are leaving, another administrator " +
          "should deactivate you after your access is no longer needed.",
      };
    }
  }

  return runDb("update staff", async () => {
    try {
      const before = (await pgQuery(StaffAdminGetOps(id))).data;
      const row = (await pgExecute(StaffAdminUpdateOps(id, input))).data;
      if (row && before) {
        // 수정 기록 (db/038) — 바뀐 칸만.
        const changes = staffChanges(before, row);
        if (changes.length > 0) await pgExecute(StaffHistoryInsertOps(id, changes, caller.mgrId));
      }
      return row ? ok(row) : notFound("staff member");
    } catch (err) {
      /*
       * The only FK on the three writable columns is `staff.role_id -> sys_role.id`, so a 23503
       * here can be nothing else. Caught by SQLSTATE and not by constraint name, as everywhere in
       * this codebase: the names are an implementation detail of 002_tables.sql and only some of
       * them are explicit.
       */
      if (sqlState(err) === FOREIGN_KEY_VIOLATION) {
        return badRequest(
          `There is no role with id '${String(input.roleId)}'. Pick one of the roles the ` +
            `dropdown offers - a role that has been retired is no longer assignable, though the ` +
            `people who already hold it keep it.`,
        );
      }
      throw err;
    }
  });
}

/* -------------------------------------------------------------------------- */
/* 사용자 정보 수정 기록 (팀장님 2026-12-09, db/038)                            */
/* -------------------------------------------------------------------------- */

export type StaffChange = { field: string; old: string | null; new: string | null };

type StaffSnapshot = Pick<StaffAdminRow, "name" | "nameEng" | "email" | "phone" | "team" | "position" | "roleName" | "roleId" | "active">;

/** 고치기 전·뒤 줄에서 바뀐 칸만 — 보이는 값으로 (역할 = 역할 이름, 사용 여부 = 사용 중/사용 중지). */
export function staffChanges(before: StaffSnapshot, after: StaffSnapshot): StaffChange[] {
  const t = (v: string | null | undefined) => (v ?? "").trim() || null;
  const out: StaffChange[] = [];
  const add = (field: string, a: string | null | undefined, b: string | null | undefined) => {
    if (t(a) !== t(b)) out.push({ field, old: t(a), new: t(b) });
  };
  add("이름", before.name, after.name);
  add("영문 이름", before.nameEng, after.nameEng);
  add("이메일", before.email, after.email);
  add("전화", before.phone, after.phone);
  add("팀", before.team, after.team);
  add("직위", before.position, after.position);
  if ((before.roleId ?? null) !== (after.roleId ?? null)) {
    out.push({ field: "역할", old: before.roleId ? t(before.roleName) ?? before.roleId : "(없음)", new: after.roleId ? t(after.roleName) ?? after.roleId : "(없음)" });
  }
  if (before.active !== after.active) out.push({ field: "사용 여부", old: before.active ? "사용 중" : "사용 중지", new: after.active ? "사용 중" : "사용 중지" });
  return out;
}

export type StaffHistoryEntry = { changedAt: string; changedBy: string | null; changedByName: string | null; field: string; oldValue: string | null; newValue: string | null };

/** GET /api/v0/admin/staff/:id/history — 최근 것부터 200건. */
export async function listStaffHistory(id: string): Promise<ResponseData<{ items: StaffHistoryEntry[] } | string>> {
  return runDb("staff history list", async () => {
    const rows = await pgQuery(StaffHistoryListOps(id));
    return ok({ items: rows.data });
  });
}
