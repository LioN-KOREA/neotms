// SPDX-License-Identifier: MIT
//
// Who may be NAMED as a project's PM or sales manager, and whether a particular id may be.
//
// ## Why this is a third staff module
//
// `auth/NeotmsStaff.dbops.ts` reads the CALLER's own row on every request. `NeotmsStaffAdmin.dbops`
// reads and writes OTHER PEOPLE's rows from behind `STAFF:read` / `STAFF:update`. This file is a
// third class with a third audience: a NAME LIST that any staff member may read, because anybody
// who can create a project has to be able to fill in its two assignee fields.
//
// Keeping it separate is what lets the route be gated on `anyStaff` without widening either of the
// other two. A reviewer asking "what can a plain user read about colleagues" has one short file to
// read, and the answer is: the ids and names of the people eligible for those two roles, and
// nothing else. No email, no phone, no role, no view scope.
//
// ## The list and the check are deliberately not the same question
//
//   * `AssignableStaffOps` answers "who may I newly assign" - ACTIVE staff holding the attribute.
//   * `ProjectAssigneeCheckOps` answers "may this id be stored" - any undeleted staff holding it,
//     active or not.
//
// The asymmetry is the point. A project assigned years ago to somebody who has since left still has
// to be editable: if the check required `active`, correcting a typo in such a project's name would
// be refused because of its historical PM, and the message would name a person the editor never
// mentioned. Meanwhile offering a departed colleague in a picker is simply a mistake waiting to be
// made, so the list does not.

import {
  param,
  readBool,
  readId,
  readInt,
  readText,
  type SqlOps,
} from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import {
  NEOTMS_USER_ATTRIBUTE_IMC,
  NEOTMS_USER_ATTRIBUTE_MICE,
  NEOTMS_USER_ATTRIBUTE_PM,
  NEOTMS_USER_ATTRIBUTE_SALES_MANAGER,
} from "../../../../common/layers/nodejs/auth/NeotmsAuthorities.js";

/** One person a project may be assigned to. The whole shape - see the module header. */
export type AssignableStaff = {
  id: string;
  name: string | null;
  /**
   * The legacy readable key, for the picker's subtitle.
   *
   * Two colleagues can share a name, and this list is short enough that the duplicate would sit
   * directly under its twin with nothing to tell them apart. `mgr_id` is what appears in
   * `created_by` on everything they touch, so it is also the value somebody would use to check.
   */
  mgrId: string;
  /**
   * 역할 이름·팀·직위 (팀장님 2026-12-10, MICE 프로젝트 창) — MICE 창은 역할이 'MICE' 인 사람만 보여 주고,
   * 총괄PM 기본값을 등록하는 사람 팀의 '팀장' 으로 잡는다. 연락처·이메일은 여전히 보내지 않는다.
   */
  roleName: string | null;
  team: string | null;
  position: string | null;
  /** 영업담당 속성 또는 영업담당자 역할 — 번역 프로젝트 창의 영업담당 목록. */
  salesEligible: boolean;
};

/**
 * Everybody who may be newly named as the holder of one assignable attribute.
 *
 * `active = true`, unlike the check below. Ordered by name so the picker is stable between reads -
 * an unordered list is a list whose first entry moves, and the first entry is the one people pick
 * by muscle memory.
 *
 * The attribute arrives as a bound parameter rather than interpolated, and the route validates it
 * against `NEOTMS_ASSIGNABLE_ATTRIBUTES` before calling: the superuser attribute is not assignable
 * to a project and must not be listable here, or this endpoint becomes "who are the administrators"
 * for every staff member in the company.
 */
/**
 * 영업담당(prj_mgr_id) 으로 지정할 수 있는 사람 = 영업담당 속성을 가진 사람 **또는 역할이 영업담당자(SALES_MGR)** 인 사람
 * (팀장님 2026-12-03 — 영업 업무 워크시트가 역할 기준이고, 영업담당자가 프로젝트를 등록하면 자신이 기본 영업담당).
 */
const SALES_ROLE_CODE = "SALES_MGR";
/** IMC·MICE 프로젝트 창의 영업담당 = 그 역할의 사람 (팀장님 2026-12-24). 화면이 창에 맞는 역할만 거른다. */
const IMC_ROLE_CODE = "NEOTMS_IMC";
const MICE_ROLE_CODE = "NEOTMS_MICE";

export const AssignableStaffOps: (attribute: string) => SqlOps<AssignableStaff[]> = (
  attribute,
) => ({
  sql: `
    SELECT s.id       AS staff_id,
           s.mgr_name AS staff_name,
           s.mgr_id   AS mgr_id,
           (SELECT r.role_name FROM sys_role r WHERE r.id = s.role_id) AS role_name,
           s.mgr_team AS team,
           s.mgr_position AS position,
           (EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = :sales_attribute)
            OR EXISTS (SELECT 1 FROM sys_role r WHERE r.id = s.role_id AND r.role_code = :sales_role)) AS sales_eligible
      FROM staff s
     WHERE s.deleted = false
       AND s.active = true
       AND (
             EXISTS (
               SELECT 1
                 FROM staff_attribute a
                WHERE a.staff_id = s.id
                  AND (a.attribute = :attribute
                       -- IMC 매니저도 PM 칸에 둘 수 있다 (db/031, 팀장님 2026-12-07)
                       -- MICE 매니저도 (팀장님 2026-12-10 — MICE 프로젝트 총괄PM·담당PM)
                       OR (:attribute = :pm_attribute AND a.attribute IN (:imc_attribute, :mice_attribute)))
             )
          OR (:attribute = :sales_attribute
              AND EXISTS (SELECT 1 FROM sys_role r WHERE r.id = s.role_id AND r.role_code IN (:sales_role, :imc_role, :mice_role)))
           )
     ORDER BY s.mgr_name NULLS LAST, s.mgr_id
  `,
  parameters: [
    param("attribute", attribute, "text"),
    param("pm_attribute", NEOTMS_USER_ATTRIBUTE_PM, "text"),
    param("imc_attribute", NEOTMS_USER_ATTRIBUTE_IMC, "text"),
    param("mice_attribute", NEOTMS_USER_ATTRIBUTE_MICE, "text"),
    param("sales_attribute", NEOTMS_USER_ATTRIBUTE_SALES_MANAGER, "text"),
    param("sales_role", SALES_ROLE_CODE, "text"),
    param("imc_role", IMC_ROLE_CODE, "text"),
    param("mice_role", MICE_ROLE_CODE, "text"),
  ],
  mapper: (rows) =>
    rows.map((row) => ({
      id: readId(row, "staff_id") ?? "",
      name: readText(row, "staff_name"),
      mgrId: readText(row, "mgr_id") ?? "",
      roleName: readText(row, "role_name"),
      team: readText(row, "team"),
      position: readText(row, "position"),
      salesEligible: readBool(row, "sales_eligible") ?? false,
    })),
});

/** What is wrong with a named assignee, or null if nothing is. */
export type AssigneeProblem = "missing" | "ineligible";

export type AssigneeCheck = {
  pm: AssigneeProblem | null;
  mgr: AssigneeProblem | null;
};

/**
 * May these two ids be stored as this project's PM and sales manager?
 *
 * ## One statement for both, and four counts rather than two
 *
 * "Exists" and "holds the attribute" are counted separately because they are DIFFERENT MISTAKES
 * with different fixes: a stale id from an old tab is a client problem, and a real colleague who has
 * not been marked as a PM is an administrator's job on the staff administration screen. One boolean would
 * collapse them into "that PM cannot be used", which tells nobody what to do next.
 *
 * ## A NULL id is not a problem
 *
 * `s.id = NULL` matches nothing, so every count is 0 and the mapper reports `null` for a side the
 * caller did not name. Clearing an assignee is a legitimate edit - a project between PMs has none -
 * and must not be refused as "no such staff member".
 */
export const ProjectAssigneeCheckOps: (
  pmId: string | null,
  mgrId: string | null,
) => SqlOps<AssigneeCheck> = (pmId, mgrId) => ({
  sql: `
    SELECT
      (SELECT count(*) FROM staff s
        WHERE s.id = :pm_id AND s.deleted = false)                     AS pm_exists,
      (SELECT count(*) FROM staff s
         JOIN staff_attribute a ON a.staff_id = s.id
        WHERE s.id = :pm_id AND s.deleted = false
          AND a.attribute IN (:pm_attribute, :imc_attribute, :mice_attribute))         AS pm_eligible,
      (SELECT count(*) FROM staff s
        WHERE s.id = :mgr_id AND s.deleted = false)                    AS mgr_exists,
      (SELECT count(*) FROM staff s
        WHERE s.id = :mgr_id AND s.deleted = false
          AND (EXISTS (SELECT 1 FROM staff_attribute a
                        WHERE a.staff_id = s.id AND a.attribute = :mgr_attribute)
               OR EXISTS (SELECT 1 FROM sys_role r
                           WHERE r.id = s.role_id AND r.role_code IN (:sales_role, :imc_role, :mice_role)))) AS mgr_eligible
  `,
  parameters: [
    param("pm_id", pmId, "id"),
    param("mgr_id", mgrId, "id"),
    param("pm_attribute", NEOTMS_USER_ATTRIBUTE_PM, "text"),
    param("imc_attribute", NEOTMS_USER_ATTRIBUTE_IMC, "text"),
    param("mice_attribute", NEOTMS_USER_ATTRIBUTE_MICE, "text"),
    param("mgr_attribute", NEOTMS_USER_ATTRIBUTE_SALES_MANAGER, "text"),
    param("sales_role", SALES_ROLE_CODE, "text"),
    param("imc_role", IMC_ROLE_CODE, "text"),
    param("mice_role", MICE_ROLE_CODE, "text"),
  ],
  mapper: (rows) => {
    const row = rows[0] ?? {};
    const count = (key: string): number => readInt(row, key) ?? 0;
    const verdict = (id: string | null, exists: number, eligible: number): AssigneeProblem | null => {
      if (id === null) return null;
      if (exists === 0) return "missing";
      return eligible === 0 ? "ineligible" : null;
    };
    return {
      pm: verdict(pmId, count("pm_exists"), count("pm_eligible")),
      mgr: verdict(mgrId, count("mgr_exists"), count("mgr_eligible")),
    };
  },
});

/**
 * 추가 총괄PM (db/031) — 배열에는 외래 키가 없으므로 저장 전에 확인한다. 고른 사람 중
 * 있고(삭제 안 됨) PM·IMC 매니저·MICE 매니저(2026-12-10) 속성을 가진 사람의 수. 고른 수와 같아야 통과.
 */
export const ExtraPmEligibleCountOps: (ids: readonly string[]) => SqlOps<number> = (ids) => ({
  sql: `
    SELECT count(DISTINCT s.id) AS n
      FROM staff s
      JOIN staff_attribute a ON a.staff_id = s.id
     WHERE s.id = ANY(:ids)
       AND s.deleted = false
       AND a.attribute IN (:pm_attribute, :imc_attribute, :mice_attribute)
  `,
  parameters: [
    param("ids", [...ids], "idArray"),
    param("pm_attribute", NEOTMS_USER_ATTRIBUTE_PM, "text"),
    param("imc_attribute", NEOTMS_USER_ATTRIBUTE_IMC, "text"),
    param("mice_attribute", NEOTMS_USER_ATTRIBUTE_MICE, "text"),
  ],
  mapper: (rows) => readInt(rows[0] ?? {}, "n") ?? 0,
});
