// SPDX-License-Identifier: MIT
//
// The project header (legacy PRJTB_MAIN). The customer's order.
//
// Two things make this module different from the customer and translator masters, and both are
// load-bearing:
//
// ## It is row-scoped
//
// A project is the first entity in the chain that belongs to somebody. `scopeClause` is applied to
// the list AND to the single-record read, with the same two ownership columns in both. A list that
// hides a row while the detail endpoint returns it on request is not access control, and it is
// invisible in testing because the list screen looks correct.
//
// `prj_mgr_id` and `prj_pm_id` are both ownership: the sales manager owns the relationship and the
// PM delivers the work, and either of them may legitimately open the project. They are different
// people and different report dimensions - see the DDL comment on project.prj_mgr_id.
//
// ## It carries three denormalised names (plus the typed customer contact name)
//
// `cus_code_name`, `prj_mgr_name` and `prj_pm_name` are maintained copies of values
// this database already holds, kept so the list screen does not join four tables per row. None of
// them is accepted from the request; each is written by a scalar subquery against the id the
// request did send. See `DerivedSpec` in NeotmsWrite for why.

import { type SortTarget, type SqlOps, type SqlRow, param, readId, readInt, readMoney, readText, readTextArray } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import { PROJECT_CODE_BY_CORP } from "../NeotmsCodes.js";
import { KIND_OF_PROJECT } from "../imcsheet/NeotmsImcSheet.dbops.js";
import { JOB_KRW, JOB_KRW_JOIN, PO_KRW, PO_KRW_JOIN } from "../NeotmsMoney.js";
import {
  PROJECT_STATE_ACTIVE,
  PROJECT_STATE_DONE,
  PROJECT_STATE_IMC_DONE,
} from "../NeotmsProjectStates.js";
import {
  cursorClause,
  fieldSearchClauseFor,
  filterClause,
  limitClause,
  EMPTY_CLAUSE,
  mergeClauses,
  orderByClause,
  rangeClause,
  scopeClause,
  scopeClauseForOne,
  searchClause,
  type FilterSpec,
  type ListQuery,
} from "../NeotmsQuery.js";
import {
  derivedInsert,
  derivedUpdate,
  insertFragments,
  setAssignments,
  updateFragments,
  type DerivedSpec,
  type FieldSpec,
  type WriteContext,
} from "../NeotmsWrite.js";
import type { ProjectCreate, ProjectUpdate } from "../neotms.schemas.js";

/* -------------------------------------------------------------------------- */
/* Acceptance                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The three values of `project.acceptance_status`, named once.
 *
 * Numbers rather than text codes because that is what the column is, and the column is three
 * integers because that is what was specified. The cost of integers is that `acceptance_status = 1`
 * says nothing to a reader, so these constants are the only place the numbers appear in TypeScript -
 * every comparison and every write below goes through them, and so does the frontend's own copy.
 *
 * `ASSIGNED` is not "pending approval by somebody": it means the project has been put in front of
 * its PM and the PM has not answered. That is why it is also what a REASSIGNMENT resets to - the
 * new PM has not answered either, whatever the previous one said.
 */
export const PROJECT_ACCEPTANCE_ASSIGNED = 0;
export const PROJECT_ACCEPTANCE_ACCEPTED = 1;
export const PROJECT_ACCEPTANCE_REJECTED = -1;

/** One answer a PM gave, for the detail screen's history. */
export type ProjectAcceptanceRow = {
  id: string;
  /** The PM who answered. Their name comes from `staff`, joined - this table denormalises nothing. */
  staffId: string | null;
  staffName: string | null;
  /** `PROJECT_ACCEPTANCE_ACCEPTED` or `PROJECT_ACCEPTANCE_REJECTED`. Never 0 - see the DDL. */
  status: number;
  note: string | null;
  createdAt: string | null;
};

/* -------------------------------------------------------------------------- */
/* Shape                                                                      */
/* -------------------------------------------------------------------------- */

export type ProjectRow = {
  id: string;
  prjCode: string;
  prjName: string | null;
  corpId: string | null;
  /** 법인 이름·코드 앞 글자 (db/032) — 등록창 법인 칸·상세 정보란 첫 칸. */
  corpName: string | null;
  corpPrefix: string | null;
  coinCode: string | null;
  /** The sales manager's `staff.id`. Authoritative; `prjMgrName` is the maintained copy. */
  prjMgrId: string | null;
  /** 직전 영업담당 (db/008) — [시트 배정] 단추가 보일지, '이후 등록 작업 한정' 의 이전 담당자. */
  prjMgrPrevId?: string | null;
  prjMgrName: string | null;
  /** The delivery PM's `staff.id`. */
  prjPmId: string | null;
  prjPmName: string | null;
  /** 추가 총괄PM (db/031) — 대표 PM 과 동등. */
  prjPmExtra?: string[];
  prjPmExtraNames?: string[];
  /**
   * Whether `prjPmId` has taken the project on. One of the three `PROJECT_ACCEPTANCE_*` values.
   *
   * Not writable through `ProjectUpdateOps` - it has no `PROJECT_FIELDS` spec, for the reason
   * `po_approved` has none: the authority is different. Only the assigned PM may answer, which is
   * not a thing a permission can express, so `ProjectAcceptanceOps` is the only statement that
   * assigns it and it carries that test in its own WHERE clause.
   */
  acceptanceStatus: number;
  customerId: string | null;
  cusCodeName: string | null;
  customerContactId: string | null;
  cusMgrName: string | null;
  prjField: string | null;
  prjField2: string | null;
  prjState: string | null;
  prjInvoiceState: string | null;
  prjMoneyState: string | null;
  /** 정산 결제 방식 — 세금계산서 | 카드결제 | 나라빌 (db/024, 영업 업무 워크시트). */
  prjPayMethod?: string | null;
  /** 정산일 — 세금계산서 발행일·카드결제일 (db/024). */
  prjPayDay?: string | null;
  /** 선결제 밖에서 더 받아야 할 금액 (db/018, 트리거가 계산). 선결제 작업이 없으면 null. */
  prjPrepayShort?: string | null;
  /** 청구상태 (db/027, 읽을 때 계산): null=미청구 · 일부 청구 요청 · 전체 청구 요청 · 일부 발행 · 전체 발행. */
  prjBillState?: string | null;
  /** 정산상태 (db/027, 읽을 때 계산): null=미정산 · 일부 정산 · 전체 정산. */
  prjSettleState?: string | null;
  /** Set by the invoicing module, not editable here. */
  invCode: string | null;
  invDt: string | null;
  prjSday: string | null;
  prjSdayTime: string | null;
  prjEday: string | null;
  prjEdayTime: string | null;
  prjContent: string | null;
  /** NAS 경로 (db/015). */
  prjPath: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

const projectColumns = (q: string): string => `
  ${q}.id                  AS project_id,
  ${q}.prj_code            AS prj_code,
  ${q}.prj_name            AS prj_name,
  ${q}.corp_id             AS corp_id,
  (SELECT co.corp_name FROM corp co WHERE co.id = ${q}.corp_id)  AS corp_name,
  (SELECT co.prj_prefix FROM corp co WHERE co.id = ${q}.corp_id) AS corp_prefix,
  ${q}.coin_code           AS coin_code,
  ${q}.prj_mgr_id          AS prj_mgr_id,
  ${q}.prj_mgr_prev_id     AS prj_mgr_prev_id,
  ${q}.prj_mgr_name        AS prj_mgr_name,
  ${q}.prj_pm_id           AS prj_pm_id,
  ${q}.prj_pm_name         AS prj_pm_name,
  ${q}.prj_pm_extra::text[] AS prj_pm_extra,
  (SELECT coalesce(array_agg(s.mgr_name ORDER BY x.ord), '{}')
     FROM unnest(${q}.prj_pm_extra) WITH ORDINALITY x(id, ord)
     JOIN staff s ON s.id = x.id)  AS prj_pm_extra_names,
  ${q}.acceptance_status   AS acceptance_status,
  ${q}.customer_id         AS customer_id,
  ${q}.cus_code_name       AS cus_code_name,
  ${q}.customer_contact_id AS customer_contact_id,
  ${q}.cus_mgr_name        AS cus_mgr_name,
  ${q}.prj_field           AS prj_field,
  ${q}.prj_field2          AS prj_field2,
  ${q}.prj_state           AS prj_state,
  ${q}.prj_invoice_state   AS prj_invoice_state,
  ${q}.prj_money_state     AS prj_money_state,
  ${q}.prj_pay_method      AS prj_pay_method,
  ${q}.prj_pay_day         AS prj_pay_day,
  ${q}.prj_prepay_short    AS prj_prepay_short,
  neotms_project_bill_state(${q}.id)   AS prj_bill_state,
  neotms_project_settle_state(${q}.id) AS prj_settle_state,
  ${q}.inv_code            AS inv_code,
  ${q}.inv_dt              AS inv_dt,
  ${q}.prj_sday            AS prj_sday,
  ${q}.prj_sday_time       AS prj_sday_time,
  ${q}.prj_eday            AS prj_eday,
  ${q}.prj_eday_time       AS prj_eday_time,
  ${q}.prj_content         AS prj_content,
  ${q}.prj_path            AS prj_path,
  ${q}.created_at          AS created_at,
  ${q}.updated_at          AS updated_at
`;

export const toProjectRow = (row: SqlRow): ProjectRow => ({
  id: readId(row, "project_id") ?? "",
  prjCode: readText(row, "prj_code") ?? "",
  prjName: readText(row, "prj_name"),
  corpId: readId(row, "corp_id"),
  corpName: readText(row, "corp_name"),
  corpPrefix: readText(row, "corp_prefix"),
  coinCode: readText(row, "coin_code"),
  prjMgrId: readId(row, "prj_mgr_id"),
  prjMgrPrevId: readId(row, "prj_mgr_prev_id"),
  prjMgrName: readText(row, "prj_mgr_name"),
  prjPmId: readId(row, "prj_pm_id"),
  prjPmName: readText(row, "prj_pm_name"),
  prjPmExtra: readTextArray(row, "prj_pm_extra"),
  prjPmExtraNames: readTextArray(row, "prj_pm_extra_names"),
  /*
   * `?? PROJECT_ACCEPTANCE_ASSIGNED` and not `?? null`. The column is NOT NULL, so the fallback is
   * unreachable through this application - but it is reachable through a stale deploy reading a
   * database where db/005 has not been applied, and 0 ("nobody has answered") is the only honest
   * answer to give a screen in that case. Reporting null would make the chip read as accepted or
   * rejected depending on how the frontend coerced it.
   */
  acceptanceStatus: readInt(row, "acceptance_status") ?? PROJECT_ACCEPTANCE_ASSIGNED,
  customerId: readId(row, "customer_id"),
  cusCodeName: readText(row, "cus_code_name"),
  customerContactId: readId(row, "customer_contact_id"),
  cusMgrName: readText(row, "cus_mgr_name"),
  prjField: readText(row, "prj_field"),
  prjField2: readText(row, "prj_field2"),
  prjState: readText(row, "prj_state"),
  prjInvoiceState: readText(row, "prj_invoice_state"),
  prjMoneyState: readText(row, "prj_money_state"),
  prjPayMethod: readText(row, "prj_pay_method"),
  prjPayDay: readText(row, "prj_pay_day"),
  prjPrepayShort: readMoney(row, "prj_prepay_short"),
  prjBillState: readText(row, "prj_bill_state"),
  prjSettleState: readText(row, "prj_settle_state"),
  invCode: readText(row, "inv_code"),
  invDt: readText(row, "inv_dt"),
  prjSday: readText(row, "prj_sday"),
  prjSdayTime: readText(row, "prj_sday_time"),
  prjEday: readText(row, "prj_eday"),
  prjEdayTime: readText(row, "prj_eday_time"),
  prjContent: readText(row, "prj_content"),
  prjPath: readText(row, "prj_path"),
  createdAt: readText(row, "created_at"),
  updatedAt: readText(row, "updated_at"),
});

/* -------------------------------------------------------------------------- */
/* Sorting, searching, filtering, scope                                       */
/* -------------------------------------------------------------------------- */

export const PROJECT_SORTS = {
  created: { column: "p.created_at", cast: "timestamptz" },
  code: { column: "p.prj_code" },
  name: { column: "p.prj_name" },
  /** The deadline. Nullable, hence the cast and the nulls-last ordering. */
  due: { column: "p.prj_eday", cast: "date" },
  start: { column: "p.prj_sday", cast: "date" },
  customer: { column: "p.cus_code_name" },
} as const satisfies Record<string, SortTarget>;

export type ProjectSortKey = keyof typeof PROJECT_SORTS;

/**
 * Columns the free-text search covers. Every one of them has a PGroonga index (003_indexes.sql).
 *
 * The denormalised name columns earn their keep here: searching a customer's name finds the project
 * through `cus_code_name` without a join to `customer`, and searching a PM's name finds everything
 * they are on. That is the actual reason the copies exist - an index serves a column, not a join,
 * so a search that had to reach `customer.cus_name` through `prj_cus_id` could not use one at all.
 */
const PROJECT_SEARCH_COLUMNS = [
  "p.prj_name",
  "p.prj_code",
  "p.cus_code_name",
  "p.prj_mgr_name",
  "p.prj_pm_name",
  "p.cus_mgr_name",
];

const PROJECT_FILTERS = {
  state: { column: "p.prj_state", kind: "text" },
  invoiceState: { column: "p.prj_invoice_state", kind: "text" },
  moneyState: { column: "p.prj_money_state", kind: "text" },
  customerId: { column: "p.customer_id", kind: "id" },
  corpId: { column: "p.corp_id", kind: "id" },
  field: { column: "p.prj_field", kind: "text" },
  pmId: { column: "p.prj_pm_id", kind: "id" },
  salesManagerId: { column: "p.prj_mgr_id", kind: "id" },
  /*
   * The only `int` filter in the application, and the reason the kind exists on this one column is
   * that the vocabulary is integers rather than codes.
   *
   * The value arrives from the query string, so the manager validates it against the three legal
   * values before it reaches here. Without that, `?acceptanceStatus=abc` becomes `Number("abc")` ->
   * NaN -> a 500 from PostgreSQL about invalid integer syntax, which is a server error for what is
   * really a malformed request.
   */
  acceptanceStatus: { column: "p.acceptance_status", kind: "int" },
} as const satisfies Record<string, FilterSpec>;

export type ProjectFilters = Partial<Record<keyof typeof PROJECT_FILTERS, string>> & {
  /** 법인 앞 글자(PRJ·LPJ…)로 거르기 (팀장님 2026-12-17). */
  corpPrefix?: string;
  /** Inclusive deadline range. The filter every project screen is actually used with. */
  dueFrom?: string;
  dueTo?: string;
  /**
   * Inclusive start-date range, orthogonal to the deadline range above.
   *
   * Two separate pairs rather than one pair plus a "which column?" flag, because the two readings
   * of "find projects in this period" are different questions and both are legitimate. A flag can
   * only express one of them at a time; two pairs express both, and the caller decides.
   *
   *   - Sending only `startFrom`/ `startTo` asks "which projects *began* in March?" - the question
   *     a sales manager asks when reviewing what was won that month.
   *   - Sending only `dueFrom`/ `dueTo` asks "which projects are *due* in March?" - the question a
   *     PM asks when planning capacity.
   *   - Sending both narrows to projects that started AND are due inside the window, i.e. the ones
   *     wholly contained in it. That is an AND because `mergeClauses` joins with AND, and it is the
   *     right default: a project that started in January and is due in June is not a March project
   *     by any useful definition.
   *
   * What this deliberately does NOT express is the interval-overlap test ("touches March at all",
   * i.e. `prj_sday <= to AND prj_eday >= from`). That needs the two endpoints crossed over between
   * columns, which no combination of two independent ranges can produce. It is omitted because no
   * screen asks for it today; if one ever does, it belongs here as a third, explicitly named pair (
   * `overlapsFrom`/ `overlapsTo`) rather than as a reinterpretation of these, so that an existing
   * caller's saved URL never silently changes meaning.
   */
  startFrom?: string;
  startTo?: string;
  /** One-field search - a key of `PROJECT_FIELD_SEARCH` and the words to look for (팀장님 2026-12-01). */
  searchField?: string;
  searchTerm?: string;
};

/** The column each project-list `searchField` reads. A whitelist - see `fieldSearchClauseFor`. */
export const PROJECT_FIELD_SEARCH: Readonly<Record<string, string>> = {
  prjCode: "p.prj_code",
  prjName: "p.prj_name",
  customer: "p.cus_code_name",
  sales: "p.prj_mgr_name",
  pm: "p.prj_pm_name",
};

/**
 * The columns that make a project "yours".
 *
 * Both, not either: a salesperson must see the projects they sold and a PM the ones they run, and a
 * project almost always has two different people in those seats. Narrowing this to one column would
 * hide half of each person's work from them.
 */
const PROJECT_SCOPE_COLUMNS = ["p.prj_mgr_id", "p.prj_pm_id", "ANY(p.prj_pm_extra)"];

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

export const ProjectListOps: (
  caller: NeotmsCaller,
  query: ListQuery<ProjectSortKey>,
  filters: ProjectFilters,
) => SqlOps<SqlRow[]> = (caller, query, filters) => {
  const where = mergeClauses(
    scopeClause(caller, PROJECT_SCOPE_COLUMNS),
    // L10N 역할은 법인이 LioNKOREA(LPJ)인 프로젝트만 본다 (팀장님 2026-12-17).
    caller.roleCode === "L10N"
      ? {
          fragment: "AND p.corp_id = (SELECT c.id FROM corp c WHERE c.prj_prefix = :l10n_corp_prefix LIMIT 1)",
          parameters: [param("l10n_corp_prefix", "LPJ", "text")],
        }
      : EMPTY_CLAUSE,
    cursorClause(query, "p.id"),
    searchClause(PROJECT_SEARCH_COLUMNS, query.search),
    filterClause(PROJECT_FILTERS, filters),
    rangeClause("due", "p.prj_eday", filters.dueFrom, filters.dueTo),
    filters.corpPrefix
      ? {
          fragment: "AND p.corp_id = (SELECT c.id FROM corp c WHERE c.prj_prefix = :f_corp_prefix LIMIT 1)",
          parameters: [param("f_corp_prefix", filters.corpPrefix, "text")],
        }
      : EMPTY_CLAUSE,
    // The parameter names must differ from the deadline range's ("start_from" vs "due_from"), which
    // is why `rangeClause` takes a name at all. Reusing one name for both would have the second
    // binding overwrite the first in the parameter map, and the query would silently filter on one
    // range twice - no error, just wrong rows.
    rangeClause("start", "p.prj_sday", filters.startFrom, filters.startTo),
    fieldSearchClauseFor(PROJECT_FIELD_SEARCH, filters.searchField, filters.searchTerm),
  );
  const limit = limitClause(query);
  return {
    sql: `
      SELECT ${projectColumns("p")}
        FROM project p
       WHERE p.deleted = false
      ${where.fragment}
      ${orderByClause(query, "p.id")}
      ${limit.fragment}
    `,
    parameters: [...where.parameters, ...limit.parameters],
    mapper: (rows) => rows,
  };
};

/**
 * One project, if this caller may see it.
 *
 * The scope predicate is here as well as on the list, and that is the whole point: a row-level rule
 * enforced only on the list endpoint is defeated by typing an id into the URL. The manager reports
 * a miss as 404 rather than 403, so this endpoint cannot be used to discover which ids exist.
 */
export const ProjectGetOps: (caller: NeotmsCaller, id: string) => SqlOps<ProjectRow | null> = (
  caller,
  id,
) => {
  const scope = scopeClauseForOne(caller, PROJECT_SCOPE_COLUMNS);
  return {
    sql: `
      SELECT ${projectColumns("p")}
        FROM project p
       WHERE p.id = :id
         AND p.deleted = false
      ${scope.fragment}
       LIMIT 1
    `,
    parameters: [param("id", id, "id"), ...scope.parameters],
    mapper: (rows) => (rows.length > 0 ? toProjectRow(rows[0]!) : null),
  };
};

/**
 * Whether this caller may act on this project, without fetching it.
 *
 * Used before creating a job under a project and before editing or deleting the project itself.
 * Returns false both when the project does not exist and when it is out of scope, because the two
 * produce the same answer to the only question being asked.
 */
export const ProjectVisibleOps: (caller: NeotmsCaller, id: string) => SqlOps<boolean> = (
  caller,
  id,
) => {
  const scope = scopeClauseForOne(caller, PROJECT_SCOPE_COLUMNS);
  return {
    sql: `
      SELECT 1 AS visible
        FROM project p
       WHERE p.id = :id
         AND p.deleted = false
      ${scope.fragment}
       LIMIT 1
    `,
    parameters: [param("id", id, "id"), ...scope.parameters],
    mapper: (rows) => rows.length > 0,
  };
};

/** How many live jobs hang off this project. Asked before a delete, for the 409 message. */
export const ProjectLiveJobCountOps: (id: string) => SqlOps<number> = (id) => ({
  sql: `
    SELECT count(*) AS job_count
      FROM job j
     WHERE j.project_id = :id
       AND j.deleted = false
  `,
  parameters: [param("id", id, "id")],
  mapper: (rows) => Number(rows[0]?.["job_count"] ?? 0),
});

/**
 * The project's revenue, cost and margin, computed in SQL.
 *
 * Every figure is `numeric` arithmetic inside PostgreSQL and comes back as a string: nothing here
 * passes through a JS number, because `numeric(18,2)` exceeds float64's integer precision and a
 * margin is the one number on the screen a person will act on.
 *
 * The two sides are summed in separate subqueries rather than by joining jobs to POs. A join would
 * multiply each job's revenue by its number of POs - a job split between three translators would
 * report three times its real revenue - which is the classic fan-out error in exactly this shape of
 * query, and it reads as "our margins improved" rather than as a bug.
 *
 * Each side converts to KRW through `NeotmsMoney` rather than reading `*_price_ksum` directly, so
 * this screen's margin agrees with the margin report and with both dashboards. An unexchanged
 * foreign-currency amount is valued at today's rate here too - see that module's header.
 */
export const ProjectTotalsOps: (id: string) => SqlOps<{
  revenue: string;
  cost: string;
  margin: string;
}> = (id) => ({
  sql: `
    SELECT revenue, cost, (revenue - cost) AS margin
      FROM (
        SELECT
          COALESCE((SELECT sum(${JOB_KRW})
                      FROM job j
                      ${JOB_KRW_JOIN}
                     WHERE j.project_id = :id
                       AND j.deleted = false), 0) AS revenue,
          COALESCE((SELECT sum(${PO_KRW})
                      FROM purchase_order po
                      ${PO_KRW_JOIN}
                     WHERE po.project_id = :id
                       AND po.deleted = false), 0) AS cost
      ) t
  `,
  parameters: [param("id", id, "id")],
  mapper: (rows) => ({
    revenue: readMoney(rows[0] ?? {}, "revenue") ?? "0",
    cost: readMoney(rows[0] ?? {}, "cost") ?? "0",
    margin: readMoney(rows[0] ?? {}, "margin") ?? "0",
  }),
});

/* -------------------------------------------------------------------------- */
/* Writes                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The writable columns.
 *
 * Absent on purpose: `prj_code` (minted from a sequence, printed on documents, never changes) and
 * `inv_code` / `inv_dt` (written by the invoicing module when an invoice is issued - editable here,
 * they would let someone mark a project invoiced without an invoice existing).
 */
const PROJECT_FIELDS: readonly FieldSpec<ProjectUpdate>[] = [
  { column: "prj_name", kind: "text", read: (i) => i.prjName },
  { column: "customer_id", kind: "id", read: (i) => i.customerId },
  { column: "customer_contact_id", kind: "id", read: (i) => i.customerContactId },
  // Typed on the form (free text) - no longer derived from customer_contact_id, which new projects rarely have.
  { column: "cus_mgr_name", kind: "text", read: (i) => i.cusMgrName },
  { column: "corp_id", kind: "id", read: (i) => i.corpId },
  { column: "coin_code", kind: "text", read: (i) => i.coinCode },
  { column: "prj_mgr_id", kind: "id", read: (i) => i.prjMgrId },
  { column: "prj_pm_id", kind: "id", read: (i) => i.prjPmId },
  { column: "prj_pm_extra", kind: "idArray", read: (i) => i.prjPmExtra },
  { column: "prj_field", kind: "text", read: (i) => i.prjField },
  { column: "prj_field2", kind: "text", read: (i) => i.prjField2 },
  { column: "prj_state", kind: "text", read: (i) => i.prjState },
  { column: "prj_invoice_state", kind: "text", read: (i) => i.prjInvoiceState },
  { column: "prj_money_state", kind: "text", read: (i) => i.prjMoneyState },
  { column: "prj_pay_method", kind: "text", read: (i) => i.prjPayMethod },
  { column: "prj_pay_day", kind: "date", read: (i) => i.prjPayDay },
  { column: "prj_sday", kind: "date", read: (i) => i.prjSday },
  { column: "prj_sday_time", kind: "time", read: (i) => i.prjSdayTime },
  { column: "prj_eday", kind: "date", read: (i) => i.prjEday },
  { column: "prj_eday_time", kind: "time", read: (i) => i.prjEdayTime },
  { column: "prj_content", kind: "text", read: (i) => i.prjContent },
  { column: "prj_path", kind: "text", read: (i) => i.prjPath },
];

/**
 * The three denormalised names, each driven by the id the request supplied.
 *
 * `deleted = false` on the customer subquery is not belt-and-braces. The foreign key only requires
 * that the customer row exists, and a soft-deleted customer still exists - so the FK would accept a
 * project against a customer nobody can see. The subquery returning NULL is the visible symptom;
 * the manager checks the customer up front so the client gets a sentence instead.
 *
 * `staff` is matched without an `active` filter: a project may legitimately be assigned to someone
 * on leave, and an inactive staff member's name is still the right name to print.
 */
const PROJECT_DERIVED: readonly DerivedSpec<ProjectUpdate>[] = [
  {
    column: "cus_code_name",
    expression: "(SELECT c.cus_name FROM customer c WHERE c.id = :customer_id AND c.deleted = false)",
    read: (i) => i.customerId,
  },
  {
    column: "prj_mgr_name",
    expression: "(SELECT s.mgr_name FROM staff s WHERE s.id = :prj_mgr_id AND s.deleted = false)",
    read: (i) => i.prjMgrId,
  },
  {
    column: "prj_pm_name",
    expression: "(SELECT s.mgr_name FROM staff s WHERE s.id = :prj_pm_id AND s.deleted = false)",
    read: (i) => i.prjPmId,
  },
];

/** 법인 앞 글자(PRJ·WPJ…) → corp.id (db/032). 그 법인이 없으면 null. */
export const CorpIdByPrefixOps: (prefix: string) => SqlOps<string | null> = (prefix) => ({
  sql: `
    SELECT c.id AS corp_id
      FROM corp c
     WHERE c.prj_prefix = :prefix
       AND c.deleted = false
     LIMIT 1
  `,
  parameters: [param("prefix", prefix, "text")],
  mapper: (rows) => (rows.length > 0 ? readId(rows[0]!, "corp_id") : null),
});

export const ProjectCreateOps: (
  input: ProjectCreate,
  ctx: WriteContext,
) => SqlOps<ProjectRow | null> = (input, ctx) => {
  const fields = insertFragments(PROJECT_FIELDS, input);
  const derived = derivedInsert(PROJECT_DERIVED, input);
  return {
    sql: `
      INSERT INTO project (
        prj_code, ${[...fields.columns, ...derived.columns].join(", ")}, created_by, created_ip
      ) VALUES (
        ${PROJECT_CODE_BY_CORP},
        ${[...fields.placeholders, ...derived.expressions].join(", ")},
        :created_by, :created_ip
      )
      RETURNING ${projectColumns("project")}
    `,
    parameters: [
      ...fields.parameters,
      param("created_by", ctx.actor, "text"),
      param("created_ip", ctx.ip, "text"),
    ],
    mapper: (rows) => (rows.length > 0 ? toProjectRow(rows[0]!) : null),
  };
};

/**
 * Edit a project, if this caller may see it.
 *
 * The scope predicate is in the UPDATE itself rather than checked beforehand. A check followed by
 * an unscoped write is a race, and more practically it is two places the rule has to be right;
 * putting it in the statement means a project outside the caller's scope matches no row and the
 * edit comes back as a 404, which is the same answer a read of it would give.
 */
export const ProjectUpdateOps: (
  caller: NeotmsCaller,
  id: string,
  input: ProjectUpdate,
  ctx: WriteContext,
) => SqlOps<ProjectRow | null> = (caller, id, input, ctx) => {
  const fields = updateFragments(PROJECT_FIELDS, input);
  const derived = derivedUpdate(PROJECT_DERIVED, input);
  const scope = scopeClauseForOne(caller, PROJECT_SCOPE_COLUMNS);

  /*
   * Reassigning the PM resets the acceptance.
   *
   * ## Why it is a CASE and not an assignment
   *
   * The form on the project screen PATCHes every field, including `prjPmId`, every time anybody
   * edits anything. `acceptance_status = 0` whenever the body mentions a PM would therefore wipe an
   * acceptance each time somebody fixed a typo in the project name - and the symptom is a PM asked
   * to accept the same project over and over, with nothing on any screen to say why.
   *
   * So the reset is conditional on the id ACTUALLY CHANGING, and the comparison is made inside the
   * statement. `p.prj_pm_id` on the right-hand side of a SET reads the row's OLD value - the same
   * pre-statement snapshot rule that makes a data-modifying CTE unable to see its own INSERT - which
   * is exactly what is needed here and is the one place in this codebase that rule is useful rather
   * than a hazard.
   *
   * `IS DISTINCT FROM` and not `<>`, because either side may be NULL: unassigning the PM is a
   * change (NULL is distinct from an id), and a project that had no PM and still has none is not.
   *
   * ## Why only when the body mentions the PM
   *
   * `updateFragments` binds `:prj_pm_id` only for the fields the body actually sent. Emitting this
   * CASE unconditionally would reference an unbound parameter on every PATCH that does not mention
   * the PM, which is a failed statement rather than a wrong answer - but a failed statement on the
   * commonest write in the application.
   */
  const resetsAcceptance = input.prjPmId !== undefined;
  const acceptanceReset = resetsAcceptance
    ? `acceptance_status = CASE
                             WHEN p.prj_pm_id IS DISTINCT FROM :prj_pm_id
                             THEN ${String(PROJECT_ACCEPTANCE_ASSIGNED)}
                             ELSE p.acceptance_status
                           END`
    : "";

  return {
    sql: `
      UPDATE project p
         SET ${setAssignments(
           [fields.fragment, ...derived, acceptanceReset],
           "updated_at = now()",
           "created_by = :created_by",
         )}
       WHERE p.id = :id
         AND p.deleted = false
      ${scope.fragment}
      RETURNING ${projectColumns("p")}
    `,
    parameters: [
      ...fields.parameters,
      ...scope.parameters,
      param("id", id, "id"),
      param("created_by", ctx.actor, "text"),
    ],
    mapper: (rows) => (rows.length > 0 ? toProjectRow(rows[0]!) : null),
  };
};

/**
 * Record the answer a PM just gave. Append-only; nothing in this codebase updates or deletes a row.
 *
 * `staff_id` is the CALLER, not a re-read of `project.prj_pm_id`. By the time anybody reads this row
 * the project may have been reassigned, and "who answered" must survive that - it is the whole
 * reason the table exists beside the column.
 *
 * Unscoped, deliberately: it only ever runs in the same transaction as `ProjectAcceptanceOps`, whose
 * WHERE clause has already proved that this caller is this project's PM. A second copy of that test
 * here would be a second place for it to be right.
 */
export const ProjectAcceptanceRecordOps: (
  projectId: string,
  caller: NeotmsCaller,
  status: number,
  note: string | null,
  ctx: WriteContext,
) => SqlOps<string | null> = (projectId, caller, status, note, ctx) => ({
  sql: `
    INSERT INTO project_acceptance
      (project_id, staff_id, acceptance_status, note, created_by, created_ip)
    VALUES
      (:project_id, :staff_id, :status, :note, :created_by, :created_ip)
    RETURNING id AS acceptance_id
  `,
  parameters: [
    param("project_id", projectId, "id"),
    param("staff_id", caller.staffId, "id"),
    param("status", status, "int"),
    // NULL and not '' when the PM left the box empty: `note IS NULL` is how a screen asks whether a
    // reason was given, and '' would answer that question wrongly for every blank one.
    param("note", note && note.trim().length > 0 ? note.trim() : null, "text"),
    param("created_by", ctx.actor, "text"),
    param("created_ip", ctx.ip, "text"),
  ],
  mapper: (rows) => (rows.length > 0 ? readId(rows[0]!, "acceptance_id") : null),
});

/**
 * Accept or reject one project, as its assigned PM.
 *
 * The ONLY statement that assigns `project.acceptance_status` other than the reset in
 * `ProjectUpdateOps`. `acceptance_status` has no `PROJECT_FIELDS` spec, so no project edit can
 * write it - the same separation `po_approved` has, for the same reason: the authority differs.
 *
 * ## Three predicates, and each one is a different refusal
 *
 *   * `p.prj_pm_id = :pm_id` - only the ASSIGNED PM may answer. This is the authority, and no
 *     permission can express it: it is not "may accept projects", it is "may accept THIS project",
 *     which is a fact about one row. Note it is strictly narrower than `PROJECT_SCOPE_COLUMNS`
 *     (which also admits the sales manager), so the usual scope clause is absent here rather than
 *     redundant - adding it could only ever widen nothing and would suggest it was load-bearing.
 *   * `p.acceptance_status = :assigned` - only an UNANSWERED project. There is no un-accept, by
 *     decision: a PM who accepted and then cannot deliver is handled by reassigning the project,
 *     which is somebody else's act and leaves a record of its own. Without this predicate the
 *     endpoint would quietly be that un-accept, reachable by pressing the other button.
 *   * `p.deleted = false` - as everywhere.
 *
 * All three are in the statement rather than checked beforehand, so there is no window between the
 * check and the write. The manager reads the project first anyway, but only to say WHICH of the
 * three refused; if the statement then matches nothing the answer is a race and it is reported as
 * one.
 */
export const ProjectAcceptanceOps: (
  caller: NeotmsCaller,
  id: string,
  status: number,
  ctx: WriteContext,
) => SqlOps<ProjectRow | null> = (caller, id, status, ctx) => ({
  sql: `
    UPDATE project p
       SET acceptance_status = :status,
           updated_at        = now(),
           created_by        = :actor
     WHERE p.id = :id
       AND p.deleted = false
       AND (p.prj_pm_id = :pm_id OR :pm_id = ANY(p.prj_pm_extra))
       AND p.acceptance_status = :assigned
    RETURNING ${projectColumns("p")}
  `,
  parameters: [
    param("id", id, "id"),
    param("status", status, "int"),
    param("pm_id", caller.staffId, "id"),
    param("assigned", PROJECT_ACCEPTANCE_ASSIGNED, "int"),
    param("actor", ctx.actor, "text"),
  ],
  mapper: (rows) => (rows.length > 0 ? toProjectRow(rows[0]!) : null),
});

/**
 * Put a REJECTED project back in front of its PM, as its sales manager.
 *
 * The one statement that moves `acceptance_status` back to 0 without the PM changing, and the three
 * predicates are all refusals:
 *
 *   * `p.prj_mgr_id = :mgr_id` - only the project's own sales manager may ask again. Not the PM, who
 *     would be re-asking themselves, and not a superuser: this is the counterpart of the PM's answer
 *     and it has the same shape of authority, a fact about one row.
 *   * `p.acceptance_status = :rejected` - ONLY from rejected. This is the predicate that keeps "no
 *     un-accept" true: without it this endpoint would reset an ACCEPTED project to unanswered,
 *     which is exactly the withdrawal the acceptance endpoint refuses, reached from the other side.
 *   * `p.deleted = false` - as everywhere.
 *
 * It writes NO row in `project_acceptance`, and that is a decision rather than an omission. That
 * table records ANSWERS PMs GAVE, and all three of its columns are about the answer; a re-request
 * is not an answer, and the CHECK refuses the 0 it would have to store. The rejection it follows
 * stays in the history with its reason, which is the part somebody actually goes looking for. The
 * cost is that "asked again on the 3rd" is not recorded anywhere - see the README.
 */
export const ProjectAcceptanceResetOps: (
  caller: NeotmsCaller,
  id: string,
  ctx: WriteContext,
) => SqlOps<ProjectRow | null> = (caller, id, ctx) => ({
  sql: `
    UPDATE project p
       SET acceptance_status = :assigned,
           updated_at        = now(),
           created_by        = :actor
     WHERE p.id = :id
       AND p.deleted = false
       AND p.prj_mgr_id = :mgr_id
       AND p.acceptance_status = :rejected
    RETURNING ${projectColumns("p")}
  `,
  parameters: [
    param("id", id, "id"),
    param("assigned", PROJECT_ACCEPTANCE_ASSIGNED, "int"),
    param("rejected", PROJECT_ACCEPTANCE_REJECTED, "int"),
    param("mgr_id", caller.staffId, "id"),
    param("actor", ctx.actor, "text"),
  ],
  mapper: (rows) => (rows.length > 0 ? toProjectRow(rows[0]!) : null),
});

/**
 * Every answer given on one project, newest first.
 *
 * Unscoped for the reason `ProjectTotalsOps` is: the visibility decision has already been made by
 * the scoped read that preceded it, and a caller who cannot see the project never reaches this.
 *
 * The PM's name is JOINed rather than denormalised into the row. The four denormalised names on
 * `project` exist because the list screen draws fifty rows at a time; this is one project's history
 * on a detail screen, where a join costs nothing and a maintained copy would be a fifth name to
 * rewrite when somebody is renamed.
 *
 * `created_at DESC, id DESC` - the index is `(project_id, created_at DESC)`, and the id breaks ties
 * so two answers recorded in the same transaction cannot swap places between two reads.
 */
export const ProjectAcceptanceHistoryOps: (
  projectId: string,
) => SqlOps<ProjectAcceptanceRow[]> = (projectId) => ({
  sql: `
    SELECT a.id                AS acceptance_id,
           a.staff_id          AS staff_id,
           s.mgr_name          AS staff_name,
           a.acceptance_status AS acceptance_status,
           a.note              AS note,
           a.created_at        AS created_at
      FROM project_acceptance a
      LEFT JOIN staff s ON s.id = a.staff_id
     WHERE a.project_id = :project_id
     ORDER BY a.created_at DESC, a.id DESC
  `,
  parameters: [param("project_id", projectId, "id")],
  mapper: (rows) =>
    rows.map((row) => ({
      id: readId(row, "acceptance_id") ?? "",
      staffId: readId(row, "staff_id"),
      staffName: readText(row, "staff_name"),
      status: readInt(row, "acceptance_status") ?? PROJECT_ACCEPTANCE_ASSIGNED,
      note: readText(row, "note"),
      createdAt: readText(row, "created_at"),
    })),
});

export const ProjectSoftDeleteOps: (
  caller: NeotmsCaller,
  id: string,
  ctx: WriteContext,
) => SqlOps<string | null> = (caller, id, ctx) => {
  const scope = scopeClauseForOne(caller, PROJECT_SCOPE_COLUMNS);
  return {
    sql: `
      UPDATE project p
         SET deleted = true, updated_at = now(), created_by = :created_by
       WHERE p.id = :id
         AND p.deleted = false
      ${scope.fragment}
      RETURNING p.id AS project_id
    `,
    parameters: [
      param("id", id, "id"),
      param("created_by", ctx.actor, "text"),
      ...scope.parameters,
    ],
    mapper: (rows) => (rows.length > 0 ? readId(rows[0]!, "project_id") : null),
  };
};


/**
 * 영업담당이 바뀌면 이전 담당자를 `prj_mgr_prev_id` 에 남긴다 (db/008, 팀장님 2026-12-21).
 * 프로젝트 수정 저장과 같은 호출 안에서만 쓴다 — 접근 확인은 그 저장이 이미 했다.
 */
export const ProjectMgrPrevOps = (projectId: string, prevId: string): SqlOps<null> => ({
  sql: `UPDATE project SET prj_mgr_prev_id = :prev_id WHERE id = :id`,
  parameters: [param("id", projectId, "id"), param("prev_id", prevId, "id")],
  mapper: () => null,
});

/**
 * 영업 시트 배정 (db/008).
 *   all    : 이 프로젝트 작업의 고정(sales_staff_id)을 모두 풀어 프로젝트 영업담당을 따르게 한다.
 *   future : 고정이 없는 작업을 직전 영업담당(prj_mgr_prev_id)에 고정한다 — 이후 등록 작업은 NULL 이라
 *            새 영업담당을 따른다. 이미 다른 사람에게 고정된 작업은 건드리지 않는다.
 * 지워진 작업도 같이 바꾼다(복구해도 같은 시트에 있게).
 */
export const SalesSheetAssignOps = (projectId: string, mode: "all" | "future"): SqlOps<number> => ({
  sql:
    mode === "all"
      ? `WITH u AS (UPDATE job SET sales_staff_id = NULL WHERE project_id = :id AND sales_staff_id IS NOT NULL RETURNING 1)
         SELECT count(*)::int AS n FROM u`
      : `WITH u AS (
           UPDATE job SET sales_staff_id = (SELECT prj_mgr_prev_id FROM project WHERE id = :id)
            WHERE project_id = :id AND sales_staff_id IS NULL
              AND (SELECT prj_mgr_prev_id FROM project WHERE id = :id) IS NOT NULL
              AND (SELECT prj_mgr_prev_id FROM project WHERE id = :id) IS DISTINCT FROM (SELECT prj_mgr_id FROM project WHERE id = :id)
            RETURNING 1)
         SELECT count(*)::int AS n FROM u`,
  parameters: [param("id", projectId, "id")],
  mapper: (rows) => Number(rows[0]?.["n"] ?? 0),
});

/* -------------------------------------------------------------------------- */
/* 프로젝트 일괄 완료처리 (팀장님 2026-12-29)                                   */
/* -------------------------------------------------------------------------- */

/**
 * Which of the project's two dates the cutoff is compared against.
 *
 * A union of two literals rather than a column name from the request, and that is the whole
 * security design of this statement: the value is interpolated into the SQL, so it must be
 * impossible for it to be anything but these two words. `BulkCompleteSchema` validates it with
 * `v.picklist`, TypeScript narrows it here, and the two branches below are written out in full.
 * The same shape `selfRegisterOps` uses for its function name, for the same reason.
 */
export type BulkCompleteBasis = "start" | "end";

/**
 * The project kinds that call this stage 완료 rather than 납품.
 *
 * Matched on the code NAME and never on the `PRJCAT_...` id. The ids have been renumbered once
 * already - the relist moved L10N from PRJCAT_000010 to PRJCAT_000005, and PRJCAT_000010 now means
 * 일반 - so an id pinned here would quietly start selecting the wrong projects after the next one.
 * The name is the stable half.
 *
 * MICE is here with IMC because they share the IMC 업무 워크시트 and its 완료/종료 vocabulary;
 * if MICE should take 납품 instead, this array is the one place to say so.
 */
const BULK_COMPLETE_IMC_KINDS = ["IMC", "MICE"];

/**
 * The rows one bulk-complete run would touch.
 *
 * Three conditions beyond the caller's own cutoff, each of which narrows what a mistake can cost:
 *
 *   * `prj_pm_id = :me` - the caller's own projects only, and `prj_pm_id` ALONE. Not the usual
 *     `scopeClause`, which ORs in `prj_mgr_id`: a sales manager can legitimately READ a project
 *     they do not deliver, and sweeping those into 납품 would let one person close another's work
 *     from a screen that never showed it to them as theirs.
 *   * `prj_state = '진행'` - nothing else is touched. A 견적 is not won, a 보류 is parked on
 *     purpose, a 취소 is called off, and a project already 납품 needs no help. This is the same
 *     principle as `keeps()` in the sheet's own 일괄 완료, and it is what makes a second run of the
 *     same cutoff a no-op rather than a second sweep.
 *   * the date `IS NOT NULL` - a project with no date in the chosen column is NOT swept. Null is
 *     unknown, not "long ago", and the ETL leaves plenty of both dates empty.
 *
 * Strictly `<`, not `<=`: the user picks a date and is told "projects before this date", so the
 * date they typed is outside the range. One boundary, stated the same way in the modal.
 */
const bulkCompleteTargets = (basis: BulkCompleteBasis): string => {
  const dateColumn = basis === "start" ? "p.prj_sday" : "p.prj_eday";
  return `
    SELECT p.id,
           CASE WHEN ${KIND_OF_PROJECT} = ANY(:imc_kinds)
                THEN :imc_state
                ELSE :done_state
           END AS next_state
      FROM project p
     WHERE p.deleted = false
       AND p.prj_pm_id = :me
       AND p.prj_state = :from_state
       AND ${dateColumn} IS NOT NULL
       AND ${dateColumn} < :before
  `;
};

const bulkCompleteParameters = (caller: NeotmsCaller, before: string) => [
  param("me", caller.staffId, "id"),
  param("before", before, "date"),
  param("from_state", PROJECT_STATE_ACTIVE, "text"),
  param("done_state", PROJECT_STATE_DONE, "text"),
  param("imc_state", PROJECT_STATE_IMC_DONE, "text"),
  param("imc_kinds", BULK_COMPLETE_IMC_KINDS, "textArray"),
];

/**
 * How many rows the run would change, without changing them.
 *
 * The modal calls this first and shows the number on the confirm button. That is not decoration:
 * this is a write across an unbounded number of rows that no screen can undo, and the only honest
 * way to ask "are you sure" is to say how many. A count of 0 also tells the user their cutoff or
 * their date column is not the one they meant, BEFORE they find out by seeing nothing happen.
 */
export const ProjectBulkCompletePreviewOps: (
  caller: NeotmsCaller,
  basis: BulkCompleteBasis,
  before: string,
) => SqlOps<number> = (caller, basis, before) => ({
  sql: `WITH target AS (${bulkCompleteTargets(basis)}) SELECT count(*)::int AS n FROM target`,
  parameters: bulkCompleteParameters(caller, before),
  mapper: (rows) => readInt(rows[0] ?? {}, "n") ?? 0,
});

/**
 * Do it, and answer how many rows actually changed.
 *
 * One statement, so the count returned is the count committed - a SELECT followed by an UPDATE
 * could disagree with itself if anything moved in between, and the number this returns is what the
 * user is told happened.
 *
 * `created_by` carries the actor for the same reason `ProjectUpdateOps` does: on this table it is
 * the last-writer column, and a row whose state changed with no trace of who changed it is the one
 * thing worse than not having the button.
 */
export const ProjectBulkCompleteOps: (
  caller: NeotmsCaller,
  basis: BulkCompleteBasis,
  before: string,
  ctx: WriteContext,
) => SqlOps<number> = (caller, basis, before, ctx) => ({
  sql: `
    WITH target AS (${bulkCompleteTargets(basis)}),
    u AS (
      UPDATE project p
         SET prj_state  = t.next_state,
             updated_at = now(),
             created_by = :created_by
        FROM target t
       WHERE p.id = t.id
      RETURNING 1
    )
    SELECT count(*)::int AS n FROM u
  `,
  parameters: [...bulkCompleteParameters(caller, before), param("created_by", ctx.actor, "text")],
  mapper: (rows) => readInt(rows[0] ?? {}, "n") ?? 0,
});
