// SPDX-License-Identifier: MIT
//
// The dashboard - "how are MY projects doing", in one query.
//
// Two dashboards, sales and PM, differing in exactly one thing: which column on `project` means
// "mine". Sales reads `prj_mgr_id` (the sales manager who sold the work), PM reads `prj_pm_id` (the
// project manager running it). Everything else - the three state tiles, the three money figures -
// is the same aggregate over whichever set that selects, which is why this is one ops and not two.
//
// ## Why this is not a report with a filter
//
// The reports could almost answer this and the "almost" is the whole problem. Three mismatches,
// each of which would make the dashboard quietly wrong rather than unavailable:
//
//   1. **The report's `pmId` filter is `j.job_pm_id`, the JOB's PM, not the project's.** Those
//      legitimately differ - db/002_tables.sql says so on the column - so filtering the report by
//      `pmId` answers "the jobs I personally run", not "my projects". A project PM who delegates
//      every job would read zero.
//   2. ** `ReportQuerySchema` requires both ends of a date range**, and the question here has none.
//      Picking a range for the user ("this month") would silently answer a different question, and
//      the figure a manager compares against their target is their book, not a month of it.
//   3. **Revenue and cost would be scoped by `REPORT_SCOPE_COLUMNS`,** which ORs three ownership
//      columns together. That is correct for a report - it must show exactly the jobs its reader
//      can list - but it is wider than "my projects" and would fold in jobs from other people's
//      projects where the reader happens to be the job PM.
//
// ## Unbounded by date, bounded by ownership
//
// The money here covers every one of the caller's non-deleted projects, with no date range. That is
// a deliberate difference from the reports, where the range is what keeps live aggregation
// affordable, and it is affordable here for a different reason: the set is bounded by
// `prj_mgr_id = me` / `prj_pm_id = me` on `ix_prj_mgr` / `ix_prj_pm` instead - one person's book,
// not the company's history. The client labels the figure "all time" so that an all-time total
// reads as a deliberate all-time total.
//
// ## One row per project, twice over
//
// Revenue is on the job and cost is on the PO, and a project has many of each. Joining both would
// multiply every job's revenue by the project's PO count, which - as NeotmsReport.dbops.ts puts
// it - does not look wrong, it just overstates income. So each side is collapsed in its own
// `LEFT JOIN LATERAL` with no `GROUP BY`, which returns exactly one row and therefore cannot
// duplicate or drop a project. It is the same shape `ProjectTotalsOps` uses for a single
// project, widened from one id to a set.

import {
  param,
  readId,
  readMoney,
  readText,
  type SqlOps,
  type SqlParameter,
} from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import { JOB_KRW, JOB_KRW_JOIN, PO_KRW, PO_KRW_JOIN } from "../NeotmsMoney.js";
import { scopeClause } from "../NeotmsQuery.js";
import {
  PROJECT_STATES_KNOWN,
  PROJECT_STATES_CLOSED,
  PROJECT_STATE_ACTIVE,
  PROJECT_STATE_HOLD,
} from "../NeotmsProjectStates.js";

/* -------------------------------------------------------------------------- */
/* Which column means "mine"                                                  */
/* -------------------------------------------------------------------------- */

/** Sales or PM. The only axis on which the two dashboards differ. */
export type DashboardRole = "sales" | "pm";

/**
 * The roles, enumerated.
 *
 * Nothing on the request path reads this any more - each route passes its own literal, so the type
 * checker is what keeps a stray value out (see NeotmsDashboardManager.ts's header). It stays
 * exported because it is the list `OWNER_COLUMN` is checked against in the suite, and because
 * whoever adds a third dashboard will add it here first and should find the record waiting.
 */
export const DASHBOARD_ROLES: readonly DashboardRole[] = ["sales", "pm"];

/**
 * The ownership column each dashboard reads.
 *
 * Interpolated into SQL text, so it is returned from this closed record rather than built from the
 * request - the same rule `jobDetailTable` follows in NeotmsJobTypes.ts. The role arrives as a
 * `DashboardRole` from its own route rather than as request text, so there is no path by which a
 * request string becomes a column name; this record keeps that true even if one appears.
 */
const OWNER_COLUMN: Record<DashboardRole, string> = {
  sales: "p.prj_mgr_id",
  pm: "p.prj_pm_id",
};

/** 추가 총괄PM (db/031) — 대표 PM 과 똑같이 "내 프로젝트" 다. */
const ownerPredicate = (role: DashboardRole): string =>
  role === "pm"
    ? `(${OWNER_COLUMN[role]} = :owner_staff_id OR :owner_staff_id = ANY(p.prj_pm_extra))`
    : `${OWNER_COLUMN[role]} = :owner_staff_id`;

/* -------------------------------------------------------------------------- */
/* Shape                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * One project waiting on somebody, for the acceptance panel.
 *
 * A shape of its own rather than `ProjectRow`, and deliberately smaller: this panel shows a code, a
 * name, who it is with, and - when it has come back - why. Reusing the project row would mean
 * thirty columns and the four denormalised names to answer a question about two of them.
 *
 * `note`, `answeredBy` and `answeredAt` describe the LATEST answer on the project, which for a
 * rejected one is the rejection and its reason. They are null on a project nobody has answered yet,
 * which is every row of the PM's panel.
 */
export type DashboardAcceptanceRow = {
  id: string;
  prjCode: string;
  prjName: string | null;
  cusCodeName: string | null;
  prjPmName: string | null;
  prjMgrName: string | null;
  prjEday: string | null;
  acceptanceStatus: number;
  note: string | null;
  answeredBy: string | null;
  answeredAt: string | null;
};

export type DashboardSummary = {
  /** Echoed back, so a client holding two cached responses can tell them apart. */
  role: DashboardRole;
  /** Every non-deleted project of mine. The denominator the three tiles are read against. */
  projects: number;
  /** Live work. */
  inProgress: number;
  /**
   * Past its due date and not yet done or cancelled.
   *
   * **Overlaps the other two tiles**, and is meant to: a live project whose date has passed is both
   * in progress and late, and a parked one that has passed its date is both parked and late. The
   * three numbers are three questions about the same set, not a partition of it, so they do not sum
   * to `projects` - and the client says so rather than letting a reader discover it by adding them
   * up.
   */
  overdue: number;
  /** Parked. The legacy screen called this tile "Holding". */
  onHold: number;
  /**
   * Projects whose `prj_state` is not one of the five this build knows.
   *
   * The guard against the failure mode NeotmsProjectStates.ts was written for. A tile reading zero
   * because the production vocabulary differs from ours is indistinguishable from a tile reading
   * zero because there is nothing to count - unless this number is beside it.
   */
  unrecognisedState: number;
  /** Decimal strings. `numeric` arithmetic stays in PostgreSQL; see neotms.schemas. */
  revenue: string;
  cost: string;
  margin: string;
};

/**
 * The acceptance panel, for one caller and one role.
 *
 * ## Two different questions under one statement
 *
 * The PM's panel is "what am I being asked to take on" - `acceptance_status = 0`, and nothing else:
 * a project they have already answered is off their list, which is what the request asked for.
 *
 * The sales manager's panel is "what of mine is not settled" - anything that is NOT accepted, so both
 * unanswered and rejected. Those two need different actions from them (wait, versus fix and ask
 * again) but they are one list: a project sitting unanswered for a week and one that came back are
 * the same problem to the person who sold it, which is that nobody is working on it.
 *
 * Hence `ACCEPTANCE_FILTER` rather than one predicate with a parameter. `<> 1` and `= 0` are not two
 * values of one filter, they are two questions, and a role that picked the wrong one would show a
 * PM projects they had already rejected - with an accept button the server refuses.
 *
 * ## The latest answer comes from a LATERAL, not a join
 *
 * A plain join to `project_acceptance` multiplies the project by its number of answers: a project
 * rejected, reassigned and rejected again would appear three times, each row showing a different
 * reason, and the panel would read as three separate projects in trouble. `LIMIT 1` inside the
 * LATERAL is what makes it one row per project, and `(project_id, created_at DESC)` is the index it
 * walks.
 *
 * ## Why it is not `GET /projects?acceptanceStatus=...`
 *
 * It nearly is, and the one thing the list endpoint cannot give is the REASON. Adding the latest
 * answer to `ProjectRow` would put it in the INSERT and UPDATE paths too, where there is no row to
 * join to yet - `projectColumns` is shared with `RETURNING` - so it would have to be optional
 * everywhere and absent exactly after a write. This panel asks for what it needs instead.
 */
const ACCEPTANCE_FILTER: Record<DashboardRole, string> = {
  // Not yet accepted, whether unanswered or rejected.
  sales: "p.acceptance_status <> 1",
  // Awaiting this PM's answer, and nothing else.
  pm: "p.acceptance_status = 0",
};

export const DashboardAcceptanceOps: (
  caller: NeotmsCaller,
  role: DashboardRole,
) => SqlOps<DashboardAcceptanceRow[]> = (caller, role) => {
  const scope = scopeClause(caller, ["p.prj_mgr_id", "p.prj_pm_id", "ANY(p.prj_pm_extra)"]);
  return {
    sql: `
      SELECT p.id            AS project_id,
             p.prj_code      AS prj_code,
             p.prj_name      AS prj_name,
             p.cus_code_name AS cus_code_name,
             p.prj_pm_name   AS prj_pm_name,
             p.prj_mgr_name  AS prj_mgr_name,
             p.prj_eday      AS prj_eday,
             p.acceptance_status AS acceptance_status,
             a.note          AS note,
             a.staff_name    AS answered_by,
             a.created_at    AS answered_at
        FROM project p
        LEFT JOIN LATERAL (
               SELECT pa.note, pa.created_at, s.mgr_name AS staff_name
                 FROM project_acceptance pa
                 LEFT JOIN staff s ON s.id = pa.staff_id
                WHERE pa.project_id = p.id
                ORDER BY pa.created_at DESC, pa.id DESC
                LIMIT 1
             ) a ON true
       WHERE p.deleted = false
         AND ${ownerPredicate(role)}
         AND ${ACCEPTANCE_FILTER[role]}
      ${scope.fragment}
       ORDER BY p.prj_eday NULLS LAST, p.id
    `,
    parameters: [param("owner_staff_id", caller.staffId, "id"), ...scope.parameters],
    mapper: (rows) =>
      rows.map((row) => ({
        id: readId(row, "project_id") ?? "",
        prjCode: readText(row, "prj_code") ?? "",
        prjName: readText(row, "prj_name"),
        cusCodeName: readText(row, "cus_code_name"),
        prjPmName: readText(row, "prj_pm_name"),
        prjMgrName: readText(row, "prj_mgr_name"),
        prjEday: readText(row, "prj_eday"),
        acceptanceStatus: Number(row["acceptance_status"] ?? 0),
        note: readText(row, "note"),
        answeredBy: readText(row, "answered_by"),
        answeredAt: readText(row, "answered_at"),
      })),
  };
};

/* -------------------------------------------------------------------------- */
/* The read                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Today, as PostgreSQL sees it in Seoul.
 *
 * `CURRENT_DATE` would be the server's date, and the database runs in UTC: between midnight and
 * 09:00 KST it is still yesterday there. A project due yesterday would then be reported on time by
 * this query while the list screen beside it already paints the date red, because the client's
 * `isOverdue` splits the date in `Asia/Seoul` (frontend/src/shared/utils/format.ts). Nine hours a
 * day of the two screens disagreeing is not a rounding error; it is the overdue tile being wrong
 * every morning, which is precisely when somebody reads it.
 *
 * Computed in SQL rather than passed in from the Lambda clock so that there is one answer to "what
 * day is it" and it is the database's.
 */
const TODAY_KST = "(now() AT TIME ZONE 'Asia/Seoul')::date";

/**
 * The three tiles and the three figures, for one caller and one role.
 *
 * `scopeClause` is applied on top of the ownership filter even though the ownership filter already
 * pins one of `PROJECT_SCOPE_COLUMNS` to this caller, making it strictly redundant today. It stays
 * because the redundancy is cheap - the planner drops a predicate implied by an equality on the
 * same column - and because the day somebody widens the ownership filter (a team dashboard, a "my
 * department" view) the scope predicate is what keeps the widening from also widening who can be
 * read. A scope clause that was never there is not noticed at that moment.
 */
export const DashboardSummaryOps: (
  caller: NeotmsCaller,
  role: DashboardRole,
) => SqlOps<DashboardSummary> = (caller, role) => {
  const scope = scopeClause(caller, ["p.prj_mgr_id", "p.prj_pm_id", "ANY(p.prj_pm_extra)"]);

  /*
   * The vocabulary, bound one placeholder per value rather than interpolated.
   *
   * Korean literals in SQL text would work, but they are the one thing in this file that is
   * PROVISIONAL (see NeotmsProjectStates.ts), and binding them means the day they are corrected the
   * change is in one TypeScript array and no statement text moves.
   */
  const states: SqlParameter[] = [];
  const placeholder = (prefix: string, index: number, value: string): string => {
    const name = `${prefix}_${String(index)}`;
    states.push(param(name, value, "text"));
    return `:${name}`;
  };
  const knownList = PROJECT_STATES_KNOWN.map((s, i) => placeholder("st_known", i, s)).join(", ");
  const closedList = PROJECT_STATES_CLOSED.map((s, i) => placeholder("st_closed", i, s)).join(", ");

  return {
    sql: `
      SELECT
        count(*)                                                    AS projects,
        count(*) FILTER (WHERE p.prj_state = :st_active)            AS in_progress,
        count(*) FILTER (WHERE p.prj_state = :st_hold)              AS on_hold,
        count(*) FILTER (
          WHERE p.prj_eday IS NOT NULL
            AND p.prj_eday < ${TODAY_KST}
            AND COALESCE(p.prj_state, '') NOT IN (${closedList})
        )                                                           AS overdue,
        count(*) FILTER (
          WHERE p.prj_state IS NULL
             OR p.prj_state NOT IN (${knownList})
        )                                                           AS unrecognised_state,
        COALESCE(sum(rev.revenue), 0)                               AS revenue,
        COALESCE(sum(cst.cost), 0)                                  AS cost,
        COALESCE(sum(rev.revenue), 0) - COALESCE(sum(cst.cost), 0)  AS margin
        FROM project p
        LEFT JOIN LATERAL (
               SELECT sum(${JOB_KRW}) AS revenue
                 FROM job j
                 ${JOB_KRW_JOIN}
                WHERE j.project_id = p.id
                  AND j.deleted = false
             ) rev ON true
        LEFT JOIN LATERAL (
               SELECT sum(${PO_KRW}) AS cost
                 FROM purchase_order po
                 ${PO_KRW_JOIN}
                WHERE po.project_id = p.id
                  AND po.deleted = false
             ) cst ON true
       WHERE p.deleted = false
         AND ${ownerPredicate(role)}
      ${scope.fragment}
    `,
    parameters: [
      param("owner_staff_id", caller.staffId, "id"),
      param("st_active", PROJECT_STATE_ACTIVE, "text"),
      param("st_hold", PROJECT_STATE_HOLD, "text"),
      ...states,
      ...scope.parameters,
    ],
    /*
     * `rows[0]` with a fallback, although an aggregate with no `GROUP BY` always returns one row. A
     * caller with no projects gets zeroes from `count(*)` and `COALESCE`, not an empty result - the
     * fallback is for the shape, not for that case.
     */
    mapper: (rows) => {
      const row = rows[0] ?? {};
      const count = (key: string): number => Number(row[key] ?? 0);
      return {
        role,
        projects: count("projects"),
        inProgress: count("in_progress"),
        overdue: count("overdue"),
        onHold: count("on_hold"),
        unrecognisedState: count("unrecognised_state"),
        revenue: readMoney(row, "revenue") ?? "0",
        cost: readMoney(row, "cost") ?? "0",
        margin: readMoney(row, "margin") ?? "0",
      };
    },
  };
};
