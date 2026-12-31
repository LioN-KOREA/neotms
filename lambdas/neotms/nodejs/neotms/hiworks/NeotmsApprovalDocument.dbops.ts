// SPDX-License-Identifier: MIT
//
// 하이웍스 품의 문서 SQL.

import { type SqlOps, param, readMoney, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { PO_KRW, PO_KRW_JOIN } from "../NeotmsMoney.js";

export const ContextOps = (jobId: string): SqlOps<{ corpName: string; customerName: string; budget: string | null; cumulative: string | null } | null> => ({
  sql: `
    SELECT co.corp_name, p.cus_code_name, j.job_price_ksum,
           (SELECT COALESCE(SUM(CASE WHEN po.po_type NOT IN ('IMC', 'MICE') THEN COALESCE(${PO_KRW}, 0) -- 번역 PO 의 po_tax_sum 은 세후라 원가(세전)로
                                     WHEN NULLIF(trim(po.po_tax::text), '')::numeric = 10
                                     THEN COALESCE(po.po_price_sum, 0)
                                     ELSE COALESCE(po.po_tax_sum, 0) END), 0)
              FROM purchase_order po
              ${PO_KRW_JOIN}
             WHERE po.job_id = j.id AND po.deleted = false) AS cumulative
      FROM job j
      JOIN project p ON p.id = j.project_id
      LEFT JOIN corp co ON co.id = p.corp_id
     WHERE j.id = :jid
  `,
  parameters: [param("jid", jobId, "id")],
  mapper: (rows) => {
    const r = rows[0];
    if (!r) return null;
    return {
      corpName: readText(r, "corp_name") ?? "",
      customerName: readText(r, "cus_code_name") ?? "",
      budget: readMoney(r, "job_price_ksum"),
      cumulative: readMoney(r, "cumulative"),
    };
  },
});

/**
 * IMC·MICE 시트의 'po:<id>:ext' 칸에 품의 완료 표시를 적는다 (팀장님 2026-12-14).
 *
 * 시트 한 줄이 아니라 프로젝트의 서식(JSON) 한 칸만 바꾼다 — 다른 칸을 덮어쓰지 않도록
 * `jsonb_set` 으로 'cells' 아래 그 키만 병합한다.
 */
export const ApprovalCellMarkOps = (
  projectId: string,
  cellKey: string,
  value: string,
  actor: string,
): SqlOps<null> => ({
  sql: `
    INSERT INTO imc_sheet_format (project_id, data, updated_at, updated_by)
    VALUES (:pid, jsonb_build_object('cells', jsonb_build_object(:key::text, jsonb_build_object('v', :val::text))), now(), :by)
    ON CONFLICT (project_id) DO UPDATE SET
      data = jsonb_set(
        imc_sheet_format.data,
        '{cells}',
        COALESCE(imc_sheet_format.data->'cells', '{}'::jsonb)
          || jsonb_build_object(:key::text, COALESCE(imc_sheet_format.data->'cells'->(:key::text), '{}'::jsonb) || jsonb_build_object('v', :val::text))
      ),
      updated_at = now(),
      updated_by = :by
  `,
  parameters: [param("pid", projectId, "id"), param("key", cellKey), param("val", value), param("by", actor)],
  mapper: () => null,
});
