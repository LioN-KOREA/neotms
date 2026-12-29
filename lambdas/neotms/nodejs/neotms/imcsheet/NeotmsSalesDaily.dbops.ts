// SPDX-License-Identifier: MIT
//
// 영업 일보 SQL.

import { type SqlOps, readId, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";

export const CustomerNamesOps = (): SqlOps<{ id: string; name: string }[]> => ({
  sql: `
    SELECT c.id, c.cus_name
      FROM customer c
     WHERE c.deleted = false AND COALESCE(c.cus_name, '') <> ''
     ORDER BY c.cus_name
  `,
  parameters: [],
  mapper: (rows) => rows.map((r) => ({ id: readId(r, "id") ?? "", name: readText(r, "cus_name") ?? "" })).filter((c) => c.id && c.name),
});
