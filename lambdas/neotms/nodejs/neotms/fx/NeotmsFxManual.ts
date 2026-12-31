// SPDX-License-Identifier: MIT
//
// 결제 > 환율 설정 (팀장님 2026-12-31, db/006) — 경영지원부가 환율을 지정한다.
//
//   * GET    /api/v0/fx-manual        — 통화별 은행 고시 환율과 지정 환율
//   * PATCH  /api/v0/fx-manual/{code} — 지정 (1 단위당 원)
//   * DELETE /api/v0/fx-manual/{code} — 해제 → 은행 고시로 돌아간다
//
// 지정한 값은 뷰 `fx_rate_latest` 가 은행 고시보다 먼저 고른다. 원화 환산은 전부 그 뷰를 보므로
// 여기서 따로 할 일이 없다. 줄은 지우지 않고 released_at 을 찍어 이력을 남긴다.

import { pgExecuteCount, pgQuery, pgTransaction, param, readMoney, readText, type SqlOps, type SqlWriteOps } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { FX_CURRENCY_CODES } from "../NeotmsCurrency.js";
import { badRequest, ok, runDb } from "../NeotmsResult.js";

export type FxManualRow = {
  currencyCode: string;
  /** 은행 고시(1 단위당 원)와 그 날짜. 고시를 받은 적이 없으면 null. */
  bankRate: string | null;
  bankDate: string | null;
  /** 지정 환율. 없으면 null — 은행 고시가 적용 중. */
  manualRate: string | null;
  setBy: string | null;
  setAt: string | null;
};

const ListOps = (): SqlOps<FxManualRow[]> => ({
  sql: `
    SELECT c.code AS code,
           b.rate AS bank_rate, b.effective_date AS bank_date,
           m.rate AS manual_rate, COALESCE(st.mgr_name, m.set_by) AS set_by,
           to_char(m.set_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') AS set_at
      FROM unnest(string_to_array(:codes, ',')) WITH ORDINALITY AS c(code, ord)
      LEFT JOIN LATERAL (SELECT f.rate, f.effective_date FROM fx_rate f
                          WHERE f.currency_code = c.code ORDER BY f.effective_date DESC LIMIT 1) b ON true
      LEFT JOIN fx_manual_rate m ON m.currency_code = c.code AND m.released_at IS NULL
      LEFT JOIN staff st ON st.mgr_id = m.set_by
     ORDER BY c.ord
  `,
  parameters: [param("codes", FX_CURRENCY_CODES.join(","), "text")],
  mapper: (rows) =>
    rows.map((r) => ({
      currencyCode: readText(r, "code") ?? "",
      bankRate: readMoney(r, "bank_rate"),
      bankDate: readText(r, "bank_date"),
      manualRate: readMoney(r, "manual_rate"),
      setBy: readText(r, "set_by"),
      setAt: readText(r, "set_at"),
    })),
});

const ReleaseOps = (code: string, actor: string): SqlWriteOps => ({
  sql: `UPDATE fx_manual_rate SET released_at = now(), released_by = :actor
         WHERE currency_code = :code AND released_at IS NULL`,
  parameters: [param("code", code, "text"), param("actor", actor, "text")],
});

const InsertOps = (code: string, rate: string, actor: string): SqlWriteOps => ({
  sql: `INSERT INTO fx_manual_rate (currency_code, rate, set_by) VALUES (:code, :rate, :actor)`,
  parameters: [param("code", code, "text"), param("rate", rate, "money"), param("actor", actor, "text")],
});

const BAD_CODE = "지정할 수 없는 통화입니다.";

export async function listManualFxRates(): Promise<ResponseData<{ items: FxManualRow[] } | string>> {
  return runDb("list manual fx rates", async () => ok({ items: (await pgQuery(ListOps())).data }));
}

export async function setManualFxRate(code: string, rate: string, actor: string): Promise<ResponseData<{ currencyCode: string } | string>> {
  if (!FX_CURRENCY_CODES.includes(code)) return badRequest(BAD_CODE);
  if (!(Number(rate) > 0)) return badRequest("환율은 0 보다 커야 합니다.");
  return runDb("set manual fx rate", async () => {
    // 두 문장이어야 한다 — 부분 유니크 인덱스 때문에 앞 줄을 먼저 해제하고 넣는다.
    await pgTransaction(async (client) => {
      await pgExecuteCount(ReleaseOps(code, actor), client);
      await pgExecuteCount(InsertOps(code, rate, actor), client);
    });
    return ok({ currencyCode: code });
  });
}

export async function releaseManualFxRate(code: string, actor: string): Promise<ResponseData<{ released: number } | string>> {
  if (!FX_CURRENCY_CODES.includes(code)) return badRequest(BAD_CODE);
  return runDb("release manual fx rate", async () => ok({ released: (await pgExecuteCount(ReleaseOps(code, actor))).data }));
}
