// SPDX-License-Identifier: MIT
//
// PM 카카오 알림 SQL.

import { type SqlOps, param, readId, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { PM_ROLE } from "../pmsheet/NeotmsSheetAccess.js";
import { SYSADMIN_ROLE } from "../pmsheet/NeotmsSheetAccess.dbops.js";
import { readJson } from "../pmsheet/NeotmsPmSheet.dbops.js";
import { KAKAO_DOC } from "./NeotmsKakaoChunk.js";

export const KAKAO_HANDOVER_DOC = "@KAKAO-HO";

export type KakaoHandover = {
  to: string;
  toName: string;
  from: string;
  fromName: string;
  sig: string;
  status: "pending" | "accepted" | "rejected";
  values: Record<string, string>;
  at: string;
  reply?: string | null;
};

export type Staff = { id: string; name: string };

export const PmStaffListOps = (): SqlOps<Staff[]> => ({
  sql: `
    SELECT s.id, s.mgr_name FROM staff s
      JOIN sys_role r ON r.id = s.role_id AND r.role_code IN ('${PM_ROLE}', '${SYSADMIN_ROLE}')
     WHERE s.deleted = false AND s.active IS DISTINCT FROM false
     ORDER BY CASE WHEN r.role_code = '${PM_ROLE}' THEN 0 ELSE 1 END, s.mgr_name
  `,
  parameters: [],
  mapper: (rows) => rows.map((r) => ({ id: readId(r, "id") ?? "", name: readText(r, "mgr_name") ?? "" })).filter((s) => s.id && s.name),
});

export const HandoversOps = (lock = false): SqlOps<Record<string, KakaoHandover>> => ({
  sql: `SELECT data FROM imc_dash_sheet WHERE team = :team${lock ? " FOR UPDATE" : ""}`,
  parameters: [param("team", KAKAO_HANDOVER_DOC, "text")],
  mapper: (rows) => (rows[0] ? readJson<Record<string, KakaoHandover>>(rows[0], "data", {}) : {}),
});

/** 메뉴 배지 — 나에게 온 대기 카카오 인계 수. */
export const KakaoPendingCountOps = (staffId: string): SqlOps<number> => ({
  sql: `
    SELECT count(*)::int AS n
      FROM imc_dash_sheet d, jsonb_each(d.data) e
     WHERE d.team = :team AND e.value ->> 'to' = :me AND e.value ->> 'status' = 'pending'
  `,
  parameters: [param("team", KAKAO_HANDOVER_DOC, "text"), param("me", staffId, "text")],
  mapper: (rows) => Number(rows[0]?.["n"] ?? 0),
});

/** 인계 문서가 없으면 빈 것으로 만든다 — 아래 UPDATE 들이 걸 행이 있어야 하므로. */
export const KakaoDocEnsureOps = (actor: string): SqlOps<null> => ({
  sql: `INSERT INTO imc_dash_sheet (team, data, updated_at, updated_by) VALUES (:team, '{}'::jsonb, now(), :by) ON CONFLICT (team) DO NOTHING`,
  parameters: [param("team", KAKAO_HANDOVER_DOC, "text"), param("by", actor, "text")],
  mapper: () => null,
});

/** 새 인계 건들을 문서에 붙인다 (키별 병합 — 남의 건을 지우지 않는다). */
export const KakaoHandoverAddOps = (add: Record<string, KakaoHandover>, actor: string): SqlOps<null> => ({
  sql: `UPDATE imc_dash_sheet SET data = data || :add, updated_at = now(), updated_by = :by WHERE team = :team`,
  parameters: [param("team", KAKAO_HANDOVER_DOC, "text"), param("add", add, "json"), param("by", actor, "text")],
  mapper: () => null,
});

/**
 * 받은 사람이 인계 건에 답한다. 바꾼 줄 수를 돌려주므로 0 이면 "내 것이 아니거나 이미 끝난 건".
 *
 * 대기 중이고 받는 사람이 나인 것만 — WHERE 가 그 두 가지를 다 보므로, 남의 건을 키만 알고
 * 눌러도 아무것도 바뀌지 않는다. 받은 건의 내용(values)은 지워 문서가 커지지 않게 한다.
 */
export const KakaoHandoverReplyOps = (
  key: string,
  status: string,
  reply: string | null,
  actor: string,
): SqlOps<null> => ({
  sql: `
    UPDATE imc_dash_sheet
       SET data = jsonb_set(data, ARRAY[CAST(:key AS text)], ((data -> CAST(:key AS text)) - 'values') || :patch), updated_at = now(), updated_by = :by
     WHERE team = :team AND data -> CAST(:key AS text) ->> 'status' = 'pending' AND data -> CAST(:key AS text) ->> 'to' = :by
  `,
  parameters: [
    param("team", KAKAO_HANDOVER_DOC, "text"),
    param("key", key, "text"),
    param("patch", { status, reply }, "json"),
    param("by", actor, "text"),
  ],
  mapper: () => null,
});

export type KakaoDocVersion = { doc: string; ver: string; updatedAt: string | null; updatedByName: string | null };

/** 시트 문서들의 판(마이크로초까지의 저장 시각) — 내용은 읽지 않는다. */
export const KakaoVersionsOps = (): SqlOps<KakaoDocVersion[]> => ({
  sql: `
    SELECT d.team, CAST(d.updated_at AS text) AS ver,
           to_char(d.updated_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI:SS') AS updated_at,
           (SELECT s.mgr_name FROM staff s WHERE s.mgr_id = d.updated_by AND s.deleted = false LIMIT 1) AS updated_by_name
      FROM imc_dash_sheet d
     WHERE d.team = :main OR d.team LIKE :chunks
  `,
  parameters: [param("main", KAKAO_DOC, "text"), param("chunks", `${KAKAO_DOC}#%`, "text")],
  mapper: (rows) =>
    rows.map((r) => ({ doc: readText(r, "team") ?? "", ver: readText(r, "ver") ?? "", updatedAt: readText(r, "updated_at"), updatedByName: readText(r, "updated_by_name") })),
});

export const KakaoDocsOps = (docs: string[]): SqlOps<{ doc: string; ver: string; data: unknown }[]> => ({
  sql: `SELECT team, CAST(updated_at AS text) AS ver, data FROM imc_dash_sheet WHERE team = ANY(:docs)`,
  parameters: [param("docs", docs, "textArray")],
  mapper: (rows) => rows.map((r) => ({ doc: readText(r, "team") ?? "", ver: readText(r, "ver") ?? "", data: readJson<unknown>(r, "data", {}) })),
});
