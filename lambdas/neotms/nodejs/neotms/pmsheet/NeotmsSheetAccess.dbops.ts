// SPDX-License-Identifier: MIT
//
// PM 시트 접근 권한 SQL.

import { NEOTMS_USER_ATTRIBUTE_SUPERUSER } from "../../auth/NeotmsAuthorities.js";
import { type SqlOps, param, readBool, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";

export const SYSADMIN_ROLE = "NEOTMS_SYSADMIN";

export const StaffKindOps = (staffId: string): SqlOps<{ roleCode: string | null; admin: boolean } | null> => ({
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
