// SPDX-License-Identifier: MIT
//
// IMC 대시보드 SQL.

import type { ImcSheetFormatPatch } from "./NeotmsImcSheet.js";
import type { ImcDashHistoryEntry } from "./NeotmsImcDashboard.js";
import { PROJECT_STATE_DONE, PROJECT_STATE_HOLD, PROJECT_STATE_IMC_DONE, PROJECT_STATE_IMC_ENDED, PROJECT_STATES_CLOSED } from "../NeotmsProjectStates.js";
import { type SqlOps, type SqlRow, param, readId, readMoney, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { PO_KRW, PO_KRW_JOIN } from "../NeotmsMoney.js";
import { splitTeams } from "../neotms.schemas.js";
import { type ImcSheetFormat } from "./NeotmsImcSheet.dbops.js";
import { PROJECT_STATE_CANCELLED } from "../NeotmsProjectStates.js";

/** 순번 자리에 완료 표시 + 회색 줄로 보이는 진행 상태 — 완료 이상(완료·종료·납품). */
export const IMC_DASH_DONE_STATES: readonly string[] = [...new Set([PROJECT_STATE_IMC_DONE, PROJECT_STATE_IMC_ENDED, PROJECT_STATE_DONE, ...PROJECT_STATES_CLOSED])].filter(
  (s) => s !== PROJECT_STATE_CANCELLED,
);

/** 프로젝트 분야가 IMC 인가 — NeotmsImcSheet.ts 와 같은 기준. */
export const IS_IMC_PROJECT = `p.prj_field IN (SELECT c.code FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code_name = 'IMC')`;

/** 대시보드에서 숨기는 진행 상태 (팀장님 2026-12-09 — 보류·취소 모두 숨김). */
export const IMC_DASH_HIDDEN_STATES: readonly string[] = [PROJECT_STATE_HOLD, PROJECT_STATE_CANCELLED];

export const asRecord = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

export const DONE = new Set<string>(IMC_DASH_DONE_STATES);

export type ImcDashProject = {
  id: string;
  prjCode: string;
  prjName: string | null;
  prjState: string | null;
  customer: string | null;
  sday: string | null;
  eday: string | null;
  /** 총괄PM (운영 PM). */
  pmName: string | null;
  pmId: string | null;
  /** 담당PM — 총괄PM 먼저, 그다음 추가 순서. 과업별 참여인력. */
  memberNames: string[];
  /** 최종 확인일자 (YYYY-MM-DD, 서울). */
  touched: string | null;
  /** 금액은 모두 원(소수 둘째 자리까지) 글자. */
  salesSupply: string;
  salesVat: string;
  costSupply: string;
  costIncl: string;
  issuedSupply: string;
  done: boolean;
};

export type ImcDashMember = { id: string; name: string | null; position: string | null };

/** 팀 문서를 읽는다 — IMC 시트 서식 읽기와 같은 모양(산출내역서·끝 빈 줄 없음). 순수 함수(시험용). */
export function readDashFormat(raw: unknown): ImcSheetFormat {
  const d = asRecord(raw);
  const cols: Record<string, number> = {};
  for (const [k, w] of Object.entries(asRecord(d["cols"]))) if (typeof w === "number") cols[k] = w;
  const rowH: Record<string, number> = {};
  for (const [k, h] of Object.entries(asRecord(d["rowH"]))) if (typeof h === "number") rowH[k] = h;
  const order = Array.isArray(d["colOrder"]) ? d["colOrder"].filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  const extra = Array.isArray(d["extraRows"])
    ? d["extraRows"].filter((x): x is { id: string; after: string } => !!x && typeof x === "object" && typeof asRecord(x)["id"] === "string" && typeof asRecord(x)["after"] === "string")
    : [];
  const cf = asRecord(d["cf"]);
  return {
    cells: asRecord(d["cells"]) as ImcSheetFormat["cells"],
    cols,
    ...(Object.keys(rowH).length > 0 ? { rowH } : {}),
    ...(order.length > 0 ? { colOrder: order } : {}),
    ...(extra.length > 0 ? { extraRows: extra } : {}),
    ...(Array.isArray(d["hiddenRows"]) ? { hiddenRows: d["hiddenRows"].filter((x): x is string => typeof x === "string" && x.length > 0) } : {}),
    ...(Array.isArray(cf["rules"])
      ? { cf: { rules: (cf["rules"] as unknown[]).filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r)), defaults: cf["defaults"] === true } }
      : {}),
  };
}

/**
 * Does this staff row belong to :team?
 *
 * staff.mgr_team holds a comma-separated list of team names since 2026-12-31 (splitTeams in
 * neotms.schemas.ts), because a 국장 oversees several teams. An equality test would have quietly
 * stopped matching the day anyone was given a second team - not thrown, just returned nothing - so
 * it became a membership test. btrim() on each part is what the single-team form already did and is
 * still needed: the legacy column arrives with padding around the name.
 *
 * This is the ONE place the comma rule is written in SQL rather than taken from splitTeams, and the
 * two have to keep agreeing. No index is lost by unnesting: mgr_team has none and btrim(mgr_team)
 * could not use one either, so this was always a sequential scan of a few hundred staff rows.
 *
 * PLANNED, NOT YET DONE - a real staff_team membership table makes this an ordinary join.
 */
export const inTeam = (alias: string): string =>
  `EXISTS (SELECT 1 FROM unnest(string_to_array(COALESCE(${alias}.mgr_team, ''), ',')) AS mt(name) WHERE btrim(mt.name) = :team)`;

/** 그 팀 사람이 PM 인 IMC 프로젝트 (보류·취소 빼고) — WHERE 조건. 해를 고르지 않으면 모든 해. */
export const TEAM_WHERE = `
       p.deleted = false
   AND ${IS_IMC_PROJECT}
   AND COALESCE(p.prj_state, '') NOT IN (${IMC_DASH_HIDDEN_STATES.map((s) => `'${s}'`).join(", ")})
   AND EXISTS (
     SELECT 1 FROM staff t
      WHERE t.deleted = false AND ${inTeam("t")}
        AND (t.id = p.prj_pm_id OR t.id = ANY (p.prj_pm_extra)
             OR EXISTS (SELECT 1 FROM job j WHERE j.project_id = p.id AND j.deleted = false
                          AND (j.job_pm_id = t.id OR t.id = ANY (j.job_pm_extra))))
   )
`;

export const START_YEAR = `EXTRACT(YEAR FROM COALESCE(p.prj_sday, p.prj_eday, (p.created_at AT TIME ZONE 'Asia/Seoul')::date))::int`;

export const END_YEAR = `EXTRACT(YEAR FROM COALESCE(p.prj_eday, p.prj_sday, (p.created_at AT TIME ZONE 'Asia/Seoul')::date))::int`;

export const toProject = (r: SqlRow): ImcDashProject => {
  const names = r["member_names"];
  const state = readText(r, "prj_state");
  return {
    id: readId(r, "id") ?? "",
    prjCode: readText(r, "prj_code") ?? "",
    prjName: readText(r, "prj_name"),
    prjState: state,
    customer: readText(r, "cus_code_name"),
    sday: readText(r, "prj_sday"),
    eday: readText(r, "prj_eday"),
    pmName: readText(r, "pm_name"),
    pmId: readId(r, "prj_pm_id"),
    memberNames: Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [],
    touched: readText(r, "touched"),
    salesSupply: readMoney(r, "sales_supply") ?? "0",
    salesVat: readMoney(r, "sales_vat") ?? "0",
    costSupply: readMoney(r, "cost_supply") ?? "0",
    costIncl: readMoney(r, "cost_incl") ?? "0",
    issuedSupply: readMoney(r, "issued_supply") ?? "0",
    done: DONE.has(state ?? ""),
  };
};

/**
 * The teams this person belongs to, in the order they are written on their row.
 *
 * The FIRST one is their default view: a 국장 carrying 'MICE 1팀, MICE 2팀' opens on MICE 1팀, so the
 * screen behaves as it always did for everybody with one team and the rest are a dropdown away.
 * Splitting happens in TypeScript rather than in SQL so that what the caller is allowed to see
 * cannot drift from splitTeams, which is what the rest of the application means by a comma.
 */
export const CallerTeamsOps = (staffId: string): SqlOps<string[]> => ({
  sql: `SELECT mgr_team FROM staff WHERE id = :id AND deleted = false`,
  parameters: [param("id", staffId, "id")],
  mapper: (rows) => (rows[0] ? splitTeams(readText(rows[0], "mgr_team")) : []),
});

/**
 * Every team in use, for the administrator's team picker. One row per team, not per spelling: a
 * person carrying 'MICE 1팀, MICE 2팀' contributes both, and contributes neither a second time if a
 * colleague carries the same pair.
 */
export const TeamsOps = (): SqlOps<string[]> => ({
  sql: `
    SELECT DISTINCT btrim(s.mgr_team) AS team
      FROM staff s
     WHERE s.deleted = false AND NULLIF(btrim(s.mgr_team), '') IS NOT NULL
     ORDER BY 1
  `,
  parameters: [],
  mapper: (rows) => [...new Set(rows.flatMap((r) => splitTeams(readText(r, "team"))))].sort((a, b) => a.localeCompare(b, "ko")),
});

export const MembersOps = (team: string): SqlOps<ImcDashMember[]> => ({
  sql: `
    SELECT s.id, s.mgr_name, s.mgr_position
      FROM staff s
     WHERE s.deleted = false AND s.active = true AND ${inTeam("s")}
     ORDER BY s.mgr_name NULLS LAST, s.id
  `,
  parameters: [param("team", team, "text")],
  mapper: (rows) => rows.map((r) => ({ id: readId(r, "id") ?? "", name: readText(r, "mgr_name"), position: readText(r, "mgr_position") })),
});

export const YearsOps = (team: string): SqlOps<number[]> => ({
  sql: `SELECT DISTINCT generate_series(LEAST(${START_YEAR}, ${END_YEAR}), GREATEST(${START_YEAR}, ${END_YEAR})) AS y FROM project p WHERE ${TEAM_WHERE} ORDER BY 1 DESC`,
  parameters: [param("team", team, "text")],
  mapper: (rows) => rows.map((r) => Number(readText(r, "y") ?? "0")).filter((n) => n > 0),
});

export const ProjectsOps = (team: string, year: number): SqlOps<ImcDashProject[]> => ({
  sql: `
    SELECT p.id, p.prj_pm_id, p.prj_code, p.prj_name, p.prj_state, p.cus_code_name, p.prj_sday, p.prj_eday,
           (SELECT COALESCE(s.mgr_name, s.mgr_id) FROM staff s WHERE s.id = p.prj_pm_id) AS pm_name,
           ARRAY(
             SELECT COALESCE(s.mgr_name, s.mgr_id)
               FROM (SELECT DISTINCT ON (x.sid) x.sid, x.n
                       FROM unnest(ARRAY[p.prj_pm_id] || COALESCE(p.prj_pm_extra, '{}')) WITH ORDINALITY AS x(sid, n)
                      WHERE x.sid IS NOT NULL
                      ORDER BY x.sid, x.n) m
               JOIN staff s ON s.id = m.sid
              ORDER BY m.n
           ) AS member_names,
           to_char(GREATEST(
             p.created_at, p.updated_at,
             (SELECT MAX(GREATEST(j.created_at, j.updated_at)) FROM job j WHERE j.project_id = p.id),
             (SELECT MAX(GREATEST(po.created_at, po.updated_at)) FROM purchase_order po WHERE po.project_id = p.id),
             (SELECT f.updated_at FROM imc_sheet_format f WHERE f.project_id = p.id),
             (SELECT MAX(GREATEST(l.created_at, l.updated_at)) FROM imc_sheet_line l WHERE l.project_id = p.id),
             (SELECT MAX(h.changed_at) FROM imc_cell_history h WHERE h.project_id = p.id)
           ) AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD') AS touched,
           js.supply AS sales_supply, js.vat AS sales_vat,
           pc.supply AS cost_supply, pc.incl AS cost_incl,
           CASE WHEN bl.has_whole THEN neotms_project_billing_due(p.id) ELSE bl.part END AS issued_supply
      FROM project p
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(COALESCE(j.job_price_ksum, 0)), 0) AS supply, COALESCE(SUM(neotms_job_vat_effective(j.job_price_vat, j.job_price_ksum, j.coin_code)), 0) AS vat
          FROM job j
         WHERE j.project_id = p.id AND j.deleted = false AND j.job_state IS DISTINCT FROM :job_cancelled
      ) js ON true
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(CASE WHEN po.po_type = 'IMC'
                                 THEN CASE WHEN po.po_tax = 10 THEN COALESCE(po.po_price_sum, 0) ELSE COALESCE(po.po_tax_sum, 0) END
                                 ELSE COALESCE(${PO_KRW}, 0) END), 0) AS supply,
               COALESCE(SUM(CASE WHEN po.po_type = 'IMC' THEN COALESCE(po.po_tax_sum, 0) ELSE COALESCE(${PO_KRW}, 0) END), 0) AS incl
          FROM purchase_order po
          ${PO_KRW_JOIN}
         WHERE po.project_id = p.id AND po.deleted = false
      ) pc ON true
      LEFT JOIN LATERAL (
        SELECT COALESCE(bool_or(b.amount IS NULL), false) AS has_whole, COALESCE(SUM(b.amount), 0) AS part
          FROM project_billing b
         WHERE b.project_id = p.id AND b.kind = 'bill' AND b.method = '세금계산서'
      ) bl ON true
     WHERE ${TEAM_WHERE}
       AND :year BETWEEN LEAST(${START_YEAR}, ${END_YEAR}) AND GREATEST(${START_YEAR}, ${END_YEAR})
     ORDER BY p.id
  `,
  parameters: [param("team", team, "text"), param("year", year, "int"), param("job_cancelled", PROJECT_STATE_CANCELLED, "text")],
  mapper: (rows) => rows.map(toProject),
});

export const FormatOps = (team: string): SqlOps<{ format: ImcSheetFormat; updatedAt: string | null; updatedByName: string | null }> => ({
  sql: `
    SELECT d.data, to_char(d.updated_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI:SS') AS updated_at,
           (SELECT s.mgr_name FROM staff s WHERE s.mgr_id = d.updated_by AND s.deleted = false LIMIT 1) AS updated_by_name
      FROM imc_dash_sheet d
     WHERE d.team = :team
  `,
  parameters: [param("team", team, "text")],
  mapper: (rows) => ({
    format: readDashFormat(rows[0]?.["data"]),
    updatedAt: rows[0] ? readText(rows[0], "updated_at") : null,
    updatedByName: rows[0] ? readText(rows[0], "updated_by_name") : null,
  }),
});

/**
 * 대시보드 서식 저장 — 칸·열너비·행높이는 병합하고(지운 키는 빼고), 나머지는 통째로 바꾼다.
 *
 * `splitPatch` 가 나눈 set/del 을 그대로 받는다: 보낸 적 없는 항목(`has*` 가 거짓)은 기존 값을
 * 그대로 두어야 하므로, 화면이 일부만 보내도 나머지가 지워지지 않는다.
 */
export const ImcDashFormatSaveOps = (
  team: string,
  patch: ImcSheetFormatPatch,
  cells: { set: Record<string, unknown>; del: string[] },
  cols: { set: Record<string, unknown>; del: string[] },
  rowH: { set: Record<string, unknown>; del: string[] },
  actor: string,
): SqlOps<null> => ({
  sql: `
    INSERT INTO imc_dash_sheet (team, data, updated_at, updated_by)
    VALUES (
      :team,
      jsonb_strip_nulls(jsonb_build_object(
        'cells', :cset,
        'cols', :colset,
        'rowH', :rowset,
        'colOrder', CASE WHEN :hasOrder THEN :colOrder ELSE NULL END,
        'extraRows', CASE WHEN :hasExtra THEN :extraRows ELSE NULL END,
        'hiddenRows', CASE WHEN :hasHidden THEN :hiddenRows ELSE NULL END,
        'cf', CASE WHEN :hasCf THEN :cf ELSE NULL END
      )),
      now(),
      :by
    )
    ON CONFLICT (team) DO UPDATE SET
      data = jsonb_strip_nulls(jsonb_build_object(
        'cells', (COALESCE(imc_dash_sheet.data->'cells', '{}'::jsonb) || :cset) - :cdel,
        'cols',  (COALESCE(imc_dash_sheet.data->'cols',  '{}'::jsonb) || :colset) - :coldel,
        'rowH',  (COALESCE(imc_dash_sheet.data->'rowH',  '{}'::jsonb) || :rowset) - :rowdel,
        'colOrder', CASE WHEN :hasOrder THEN :colOrder ELSE imc_dash_sheet.data->'colOrder' END,
        'extraRows', CASE WHEN :hasExtra THEN :extraRows ELSE imc_dash_sheet.data->'extraRows' END,
        'hiddenRows', CASE WHEN :hasHidden THEN :hiddenRows ELSE imc_dash_sheet.data->'hiddenRows' END,
        'cf', CASE WHEN :hasCf THEN :cf ELSE imc_dash_sheet.data->'cf' END
      )),
      updated_at = now(),
      updated_by = :by
  `,
  parameters: [
    param("team", team, "text"),
    param("cset", cells.set, "json"),
    param("cdel", cells.del, "textArray"),
    param("colset", cols.set, "json"),
    param("coldel", cols.del, "textArray"),
    param("rowset", rowH.set, "json"),
    param("rowdel", rowH.del, "textArray"),
    param("hasOrder", patch.colOrder !== undefined),
    param("colOrder", patch.colOrder ?? null, "json"),
    param("hasExtra", patch.extraRows !== undefined),
    param("extraRows", patch.extraRows ?? null, "json"),
    param("hasHidden", patch.hiddenRows !== undefined),
    param("hiddenRows", patch.hiddenRows ?? null, "json"),
    param("hasCf", patch.cf !== undefined),
    param("cf", patch.cf ?? null, "json"),
    param("by", actor),
  ],
  mapper: () => null,
});

/** 바뀐 칸을 이력에 남긴다 — 값이 같은 줄은 WHERE 가 걸러서 아무것도 남기지 않는다. */
export const ImcDashHistoryInsertOps = (team: string, entries: unknown, actor: string): SqlOps<null> => ({
  sql: `
    INSERT INTO imc_dash_history (team, cell_key, cell_addr, old_value, new_value, changed_by)
    SELECT :team, x.key, x.addr, NULLIF(x.old, ''), NULLIF(x.new, ''), :actor
      FROM jsonb_to_recordset(:entries) AS x(key text, addr text, old text, new text)
     WHERE NULLIF(x.old, '') IS DISTINCT FROM NULLIF(x.new, '')
  `,
  parameters: [param("team", team, "text"), param("entries", entries, "json"), param("actor", actor, "text")],
  mapper: () => null,
});

/**
 * 칸 하나의 수정 이력, 또는 팀 전체의 최근 이력.
 *
 * 칸을 집어서 볼 때만 200 줄 — 한 칸의 이력은 길어도 읽을 만하지만, 팀 전체를 200 줄 보여 주면
 * 어느 칸 이야기인지 알아보기 어렵다.
 */
export const ImcDashHistoryListOps = (team: string, cellKey: string): SqlOps<ImcDashHistoryEntry[]> => ({
  sql: `
    SELECT to_char(h.changed_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') AS changed_at,
           h.changed_by, s.mgr_name AS changed_by_name, h.cell_key, h.cell_addr, h.old_value, h.new_value
      FROM imc_dash_history h
      LEFT JOIN staff s ON s.mgr_id = h.changed_by AND s.deleted = false
     WHERE h.team = :team AND (:key = '' OR h.cell_key = :key)
     ORDER BY h.changed_at DESC, h.id DESC
     LIMIT ${cellKey ? 200 : 100}
  `,
  parameters: [param("team", team, "text"), param("key", cellKey, "text")],
  mapper: (rs: SqlRow[]) =>
    rs.map((row) => ({
      changedAt: readText(row, "changed_at") ?? "",
      changedBy: readText(row, "changed_by"),
      changedByName: readText(row, "changed_by_name"),
      key: readText(row, "cell_key") ?? "",
      addr: readText(row, "cell_addr"),
      oldValue: readText(row, "old_value"),
      newValue: readText(row, "new_value"),
    })),
});
