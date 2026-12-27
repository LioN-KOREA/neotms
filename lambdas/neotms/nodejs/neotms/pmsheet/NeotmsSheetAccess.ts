/**
 * Who may use which work sheet (팀장님 2026-12-03).
 *
 * The work sheet ("업무 워크시트") is now one KIND of sheet per user classification - the role a
 * staff row holds. The PM sheet and the 영업 sheet exist (영업: 2026-12-03); 경지부 / IMC / MICE are planned.
 *
 *   - The 영업 sheet is for the sales role (`SALES_MGR`, "영업담당자") and for system administrators.
 *     It lists the jobs of the projects whose 영업담당자 (prj_mgr_id) is the sheet's owner.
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
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import {
  NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET,
  NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET,
  NEOTMS_PERMISSION_WORKSPACE_PM_SHEET,
  NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET,
  NEOTMS_USER_ATTRIBUTE_SUPERUSER,
} from "../../../../common/layers/nodejs/auth/NeotmsAuthorities.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { param, pgQuery, readBool, readText, type SqlOps } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";

export const SYSADMIN_ROLE = "NEOTMS_SYSADMIN";
export const PM_ROLE = "PRJ_MGR";
export const SALES_ROLE = "SALES_MGR";

/** The sheet kinds that exist, in menu order. Add one here when its sheet is built. */
export const SHEET_KINDS = [
  { kind: "pm", role: PM_ROLE, label: "PM 업무 워크시트" },
  { kind: "sales", role: SALES_ROLE, label: "영업 업무 워크시트" },
] as const;
export type SheetKindName = (typeof SHEET_KINDS)[number]["kind"];

type Who = Pick<NeotmsCaller, "roleCode" | "attributes" | "isSuperuser"> & Partial<Pick<NeotmsCaller, "permissions">>;

export const isSheetAdmin = (who: Who): boolean =>
  who.roleCode === SYSADMIN_ROLE || who.isSuperuser || who.attributes.has(NEOTMS_USER_ATTRIBUTE_SUPERUSER);

/** PM·영업 업무 워크시트는 나의 업무 세부 권한으로 (팀장님 2026-12-17, db/050 — 예전: PM·영업담당 역할). */
export const canUsePmSheet = (who: Who): boolean => isSheetAdmin(who) || (who.permissions?.has(NEOTMS_PERMISSION_WORKSPACE_PM_SHEET) ?? false);
export const canUseSalesSheet = (who: Who): boolean => isSheetAdmin(who) || (who.permissions?.has(NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET) ?? false);
/** IMC·MICE 업무 워크시트도 나의 업무 세부 권한으로 (팀장님 2026-12-17, db/051 — 예전: IMC·MICE 속성). */
export const canUseImcSheet = (who: Who): boolean => isSheetAdmin(who) || (who.permissions?.has(NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET) ?? false);
export const canUseMiceSheet = (who: Who): boolean => isSheetAdmin(who) || (who.permissions?.has(NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET) ?? false);
/** Any work sheet at all - the gate of the shared sheet routes (rows, cells, prefs, ...). */
export const canUseSomeSheet = (who: Who): boolean => canUsePmSheet(who) || canUseSalesSheet(who);

/** Whether `viewer` may open a sheet owned by somebody holding `ownerRole` / admin-ness. */
/** 남의 시트: 같은 종류끼리만 (PM↔PM, 영업↔영업 — 2026-12-03), 관리자는 모두. */
export const mayOpenSheetOf = (
  viewer: Who,
  owner: { roleCode: string | null; admin: boolean },
  kind: "pm" | "sales" = "pm",
): boolean => {
  if (isSheetAdmin(viewer)) return true;
  const role = kind === "sales" ? SALES_ROLE : PM_ROLE;
  return viewer.roleCode === role && owner.roleCode === role && !owner.admin;
};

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
export async function pmSheetAccess(caller: NeotmsCaller, staffId: unknown, sheet?: unknown): Promise<ResponseData<string> | null> {
  if (sheet === "sales") {
    if (!canUseSalesSheet(caller)) return { status: 403, body: "영업 업무 워크시트는 영업담당자와 시스템관리자만 쓸 수 있습니다." };
  } else if (sheet === undefined || sheet === null || sheet === "" || sheet === "pm") {
    // 시트 공통 경로(행·칸·설정 쓰기 등)는 종류를 묻지 않는다 — 어느 시트든 쓸 수 있는 사람이면 된다.
    // 쓰는 행이 그 사람 시트에 있는지는 각 경로가 PmSheetHasJobOps 로 따로 본다.
    if (!(sheet === "pm" ? canUsePmSheet(caller) : canUseSomeSheet(caller))) {
      return { status: 403, body: "업무 워크시트는 PM·영업담당자와 시스템관리자만 쓸 수 있습니다." };
    }
  } else {
    return { status: 400, body: "unknown sheet kind" };
  }
  if (typeof staffId !== "string" || staffId === "" || staffId === caller.staffId || isSheetAdmin(caller)) return null;
  if (!ID.test(staffId)) return null; // the manager answers 400 for a malformed id
  const owner = (await pgQuery(StaffKindOps(staffId))).data;
  if (owner && mayOpenSheetOf(caller, owner, sheet === "sales" ? "sales" : "pm")) return null;
  return { status: 403, body: sheet === "sales" ? "같은 종류(영업) 사용자의 업무 시트만 볼 수 있습니다." : "같은 종류(PM) 사용자의 업무 시트만 볼 수 있습니다." };
}
