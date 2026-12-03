/**
 * Who may use which work sheet (팀장님 2026-12-03).
 *
 * The work sheet ("업무 워크시트") is now one KIND of sheet per user classification - the role a
 * staff row holds. Only the PM sheet exists today; 영업 / 경지부 / IMC / MICE sheets are planned.
 *
 *   - The PM sheet is for the PM role (`PRJ_MGR`, "프로젝트 매니저(PM)") and for system
 *     administrators.
 *   - A system administrator is the 시스템관리자 role (`NEOTMS_SYSADMIN`) OR the superuser
 *     attribute - either one is enough (팀장님: "가/나 둘 다").
 *   - Another person's sheet ("타PM 업무") is open only between people of the same kind: a PM sees
 *     PMs' sheets. An administrator sees every sheet.
 *
 * Pure apart from `pmSheetAccess`'s one lookup, so the rules are testable without a database.
 */
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import { NEOTMS_USER_ATTRIBUTE_SUPERUSER } from "../../auth/NeotmsAuthorities.js";
import type { ResponseData } from "../../reqres/RequestResponse.js";
import { param, pgQuery, readBool, readText, type SqlOps } from "../../utils/PostgresUtils.js";

export const SYSADMIN_ROLE = "NEOTMS_SYSADMIN";
export const PM_ROLE = "PRJ_MGR";

/** The sheet kinds that exist, in menu order. Add one here when its sheet is built. */
export const SHEET_KINDS = [{ kind: "pm", role: PM_ROLE, label: "PM 업무 워크시트" }] as const;

type Who = Pick<NeotmsCaller, "roleCode" | "attributes" | "isSuperuser">;

export const isSheetAdmin = (who: Who): boolean =>
  who.roleCode === SYSADMIN_ROLE || who.isSuperuser || who.attributes.has(NEOTMS_USER_ATTRIBUTE_SUPERUSER);

export const canUsePmSheet = (who: Who): boolean => isSheetAdmin(who) || who.roleCode === PM_ROLE;

/** Whether `viewer` may open a sheet owned by somebody holding `ownerRole` / admin-ness. */
export const mayOpenSheetOf = (viewer: Who, owner: { roleCode: string | null; admin: boolean }): boolean =>
  isSheetAdmin(viewer) || (viewer.roleCode === PM_ROLE && owner.roleCode === PM_ROLE && !owner.admin);

const ID = /^\d{1,19}$/;

const StaffKindOps = (staffId: string): SqlOps<{ roleCode: string | null; admin: boolean } | null> => ({
  sql: `
    SELECT r.role_code,
           EXISTS (SELECT 1 FROM staff_attribute a
                    WHERE a.staff_id = s.id AND a.attribute = '${NEOTMS_USER_ATTRIBUTE_SUPERUSER}') AS admin_attr
      FROM staff s
      LEFT JOIN sys_role r ON r.id = s.role_id
     WHERE s.id = :id AND s.deleted = false
  `,
  parameters: [param("id", staffId, "id")],
  mapper: (rows) => {
    const row = rows[0];
    if (!row) return null;
    const roleCode = readText(row, "role_code");
    return { roleCode, admin: roleCode === SYSADMIN_ROLE || readBool(row, "admin_attr") === true };
  },
});

/**
 * The refusal for a PM-sheet request, or null to go ahead. `staffId` is the sheet asked for
 * (absent = the caller's own).
 */
export async function pmSheetAccess(caller: NeotmsCaller, staffId: unknown): Promise<ResponseData<string> | null> {
  if (!canUsePmSheet(caller)) {
    return { status: 403, body: "PM 업무 워크시트는 PM 과 시스템관리자만 쓸 수 있습니다." };
  }
  if (typeof staffId !== "string" || staffId === "" || staffId === caller.staffId || isSheetAdmin(caller)) return null;
  if (!ID.test(staffId)) return null; // the manager answers 400 for a malformed id
  const owner = (await pgQuery(StaffKindOps(staffId))).data;
  if (owner && mayOpenSheetOf(caller, owner)) return null;
  return { status: 403, body: "같은 종류(PM) 사용자의 업무 시트만 볼 수 있습니다." };
}
