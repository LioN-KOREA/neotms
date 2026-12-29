// SPDX-License-Identifier: MIT
//
// 메일 서명 SQL.

import { type SqlOps, param, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";

export type MailSignature = {
  name: string | null;
  nameEng: string | null;
  position: string | null;
  phone: string | null;
  email: string | null;
  l10n?: boolean;
};

export const SignatureGetOps = (staffId: string): SqlOps<MailSignature | null> => ({
  sql: `
    SELECT mgr_name, mgr_name_eng, mgr_position, mgr_phone, mgr_email
      FROM staff
     WHERE id = :staff_id AND deleted = false
  `,
  parameters: [param("staff_id", staffId, "id")],
  mapper: (rows) =>
    rows[0]
      ? {
          name: readText(rows[0], "mgr_name"),
          nameEng: readText(rows[0], "mgr_name_eng"),
          position: readText(rows[0], "mgr_position"),
          phone: readText(rows[0], "mgr_phone"),
          email: readText(rows[0], "mgr_email"),
        }
      : null,
});

export const NameEngSetOps = (staffId: string, nameEng: string | null): SqlOps<boolean> => ({
  sql: `
    UPDATE staff
       SET mgr_name_eng = :name_eng, updated_at = now()
     WHERE id = :staff_id AND deleted = false
  `,
  parameters: [param("staff_id", staffId, "id"), param("name_eng", nameEng)],
  mapper: () => true,
});
