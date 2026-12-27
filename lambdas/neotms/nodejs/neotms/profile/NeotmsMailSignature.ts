// SPDX-License-Identifier: MIT
//
// `/api/v0/me/mail-signature` - the caller's own name, English name, title, phone and email, for
// the signature of the mails they send (의뢰메일, 팀장님 2026-12-01), and the one field of it the
// caller may change themselves: the English name (`staff.mgr_name_eng`, an existing column).
//
// Private by identity like the Hiworks credential: every statement takes the caller's own
// staffId; there is no way to name somebody else.

import { param, pgQuery, readText, type SqlOps } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { notFound, ok, runDb } from "../NeotmsResult.js";

export type MailSignature = {
  name: string | null;
  nameEng: string | null;
  position: string | null;
  phone: string | null;
  email: string | null;
  l10n?: boolean;
};

const SignatureGetOps = (staffId: string): SqlOps<MailSignature | null> => ({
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

const NameEngSetOps = (staffId: string, nameEng: string | null): SqlOps<boolean> => ({
  sql: `
    UPDATE staff
       SET mgr_name_eng = :name_eng, updated_at = now()
     WHERE id = :staff_id AND deleted = false
  `,
  parameters: [param("staff_id", staffId, "id"), param("name_eng", nameEng)],
  mapper: () => true,
});

export async function getMailSignature(caller: NeotmsCaller): Promise<ResponseData<MailSignature | string>> {
  return runDb("read mail signature", async () => {
    const row = (await pgQuery(SignatureGetOps(caller.staffId))).data;
    return row ? ok({ ...row, l10n: caller.roleCode === "L10N" }) : notFound("staff");
  });
}

export async function setMailSignatureNameEng(
  caller: NeotmsCaller,
  input: { nameEng: string | null },
): Promise<ResponseData<MailSignature | string>> {
  const nameEng = input.nameEng?.trim() || null;
  return runDb("update English name", async () => {
    await pgQuery(NameEngSetOps(caller.staffId, nameEng));
    const row = (await pgQuery(SignatureGetOps(caller.staffId))).data;
    return row ? ok(row) : notFound("staff");
  });
}
