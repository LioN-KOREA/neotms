// SPDX-License-Identifier: MIT
//
// The purchase order (legacy PRJTB_PO). What we pay a translator.
//
// COST IS BOOKED HERE. `po_price_ksum` is what the reports sum as cost, and margin is the job's
// revenue minus the sum of its POs' cost - so a PO on the wrong job is a margin wrong on two rows
// of every report at once.
//
// ## `project_id` is derived, never accepted
//
// The column exists, because the legacy table carries it, but it is written from the PO's job
// rather than from the request. Accepting both would allow a PO whose project disagrees with its
// job's project, which would put the cost on a different report line from the revenue it was
// incurred against. The manager reads the job's project id (see `JobProjectOps`) and passes it in
// as context.
//
// The reports do not read this column at all - they reach cost through `job_id` - so a disagreement
// would not show up as a wrong report so much as a PO that two screens attribute differently. Keep
// the column honest anyway: it is what the project-level PO list filters on.
//
// ## The scope reaches two tables up
//
// A PO is visible to its own PM, to its job's PM, and to the project's sales manager and PM - four
// columns across three tables, all ORed. Both joins are therefore on every read, including the
// single-record one.
//
// ## `po_type` is the PO's own, not the job's
//
// A PO carries a job type exactly as a job does, and its payload is in `po_detail_linguistic` or
// `po_detail_non_linguistic` by the same rule (db/011_job_types.sql). What it does NOT do is
// inherit its job's type: a MICE conference buys interpretation, and a translation project buys
// event staffing, so tying the two together would make both unrecordable. The job's type is the
// DEFAULT the manager fills in on create, and nothing more than that.
//
// Three columns here are easy to confuse with the new one and none of them is related:
//
//   * `po_lang` - which language the printed PO document is rendered in. Letterhead, not content.
//   * `po_cat_use` / `po_cat_word` / `po_cat_mid` / `po_cat_stotal` - CAT-TOOL analysis, as in
//     Trados. Nothing to do with the job category, which is `po_category` and lives on the detail
//     table.
//
// ## Three columns this module READS and does not WRITE
//
// `po_approved`, `po_approved_at` and `po_approved_by` (db/015_payment.sql) are returned on every
// row and have no `PO_FIELDS` spec. That is the approval gate, and it is deliberate: a PO edit is
// `PURCHASE_ORDER:update`, while signing off the money is `PAYMENT:update`, so putting the flag on
// the general edit body would let every PM approve their own PO. `PoApprovalOps` below is the only
// statement in the codebase that assigns it, and it exists so the gate is a route rather than a
// convention. `invoice_translator_id` is the same arrangement for the opposite reason - the
// invoicing module owns the grouping, exactly as it already owns `inv_code` and `inv_dt`.

import { type SortTarget, type SqlOps, type SqlRow, type SqlWriteOps, param, readBool, readId, readMoney, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import { PO_CODE, codeExpression } from "../NeotmsCodes.js";
import { isLinguistic, poDetailTable, type PoDetailTable } from "../NeotmsJobTypes.js";
import { PO_KRW, PO_KRW_JOIN } from "../NeotmsMoney.js";
import {
  cursorClause,
  fieldSearchClauseFor,
  filterClause,
  limitClause,
  mergeClauses,
  orderByClause,
  rangeClause,
  scopeClause,
  scopeClauseForOne,
  searchClause,
  EMPTY_CLAUSE,
  type FilterSpec,
  type ListQuery,
  type SqlClause,
} from "../NeotmsQuery.js";
import {
  derivedInsert,
  derivedUpdate,
  insertFragments,
  setAssignments,
  updateFragments,
  upsertFragments,
  type DerivedSpec,
  type FieldSpec,
  type WriteContext,
} from "../NeotmsWrite.js";
import type { PurchaseOrderCreate, PurchaseOrderUpdate } from "../neotms.schemas.js";

/* -------------------------------------------------------------------------- */
/* Shape                                                                      */
/* -------------------------------------------------------------------------- */

export type PurchaseOrderRow = {
  id: string;
  poCode: string;
  jobId: string;
  projectId: string | null;
  /** Carried from the joined job and project, so a PO list shows what it is paying for. */
  jobCode: string | null;
  jobName: string | null;
  prjCode: string | null;
  prjName: string | null;
  /** 프로젝트의 법인 이름 (PO 승인·정산 화면 법인 열, 팀장님 2026-12-21). */
  corpName: string | null;
  poName: string | null;
  poWorkCode: string | null;
  poCatUse: boolean;
  poCatWord: string | null;
  poCatMid: string | null;
  poCatStotal: string | null;
  /** CAT 분량 표 — 일곱 구간 단어 수와 적용 가중치(db/013). 없으면 null. */
  poCatDetail: { words: (number | null)[]; weights: number[] } | null;
  poPmId: string | null;
  poPmName: string | null;
  translatorId: string | null;
  poTranName: string | null;
  /**
   * Contact details for the printed PURCHASE ORDER, from `translator` and `staff`.
   *
   * These three exist for one reason: the printed form has an `E-mail` row for the translator and a
   * signature block carrying the PM's phone and address, and the form's layout is a thing the
   * company has agreed on - a blank where an address belongs is not a smaller version of the form,
   * it is a broken one.
   *
   * They are JOINED rather than denormalised, unlike `poPmName` and `poTranName` beside them. Those
   * two are copies frozen at issue time because the PO is a record of what was sent; an address is
   * the opposite - a translator who changes their email wants the NEXT order to reach them, so the
   * current value is the correct one and a frozen copy would be a bug. For the same reason they are
   * read-only here and have no entry in `PO_FIELDS`.
   *
   * Null from `RETURNING`, like the detail columns, because they need a join. Also null whenever
   * the PO names no translator or no PM, which the document renders as an empty line.
   */
  poTranEmail: string | null;
  poPmEmail: string | null;
  poPmPhone: string | null;
  /** The job type - a JOBTYPE code. Independent of the job's; see the module header. */
  poType: string | null;
  /** From `po_detail_linguistic`, and null for a PO that has no such row. */
  poSlang: string | null;
  poElang: string | null;
  /** The job category - from `po_detail_non_linguistic`. Not `po_cat_*`, which is CAT-tool
   *  analysis. */
  poCategory: string | null;
  /**
   * How the cost was derived - also from `po_detail_linguistic`, so null on non-linguistic work.
   *
   * These four moved off `purchase_order` in db/012_job_pricing.sql. A MICE or IMC PO is not bought
   * per word, so it has no volume and no unit price; what it has is the total below, entered
   * directly. Note there is no discount column on the PO side - there never was one.
   */
  poVolume: string | null;
  poUnitCode: string | null;
  poPriceSel: string | null;
  poPrice: string | null;
  /**
   * The amount - on `purchase_order` itself, for every job type.
   *
   * `po_price_ksum` is what the report sums as cost, what `PO_SORTS.amount` sorts by and what the
   * project rollup aggregates, which is why it stayed put while the derivation moved.
   */
  poCoinCode: string | null;
  /**
   * The rate this PO was EXCHANGED at, or null if it has not been exchanged.
   *
   * Read it as a settlement flag with a value attached: null on a foreign-currency PO means an open
   * position, whose KRW worth is `poPriceKrw` below and moves daily. db/014_fx_rates.sql.
   */
  poCoinRate: string | null;
  poPriceSum: string | null;
  /** KRW total as BOOKED. What the form edits, and what the supplier's invoice says. */
  poPriceKsum: string | null;
  /**
   * KRW worth as of NOW - cost. Equal to `poPriceKsum` unless the PO is an unexchanged
   * foreign-currency one, in which case it is `poPriceSum` at today's rate.
   *
   * Null on a row that came back from `RETURNING` rather than from the select path, because it is
   * computed through a join. Every list and detail read has it.
   */
  poPriceKrw: string | null;
  poTax: string | null;
  poTaxPrice: string | null;
  poTaxSum: string | null;
  poSday: string | null;
  poSdayTime: string | null;
  poEday: string | null;
  poEdayTime: string | null;
  poLang: string | null;
  poContent: string | null;
  /** IMC PO 소분류 (db/031) — 작업 세부작업의 소분류. */
  poSubtask?: string | null;
  /** MICE PO (db/042). */
  poMajor?: string | null;
  poVendor?: string | null;
  poPayMethod?: string | null;
  poSpender?: string | null;
  /**
   * Has the money on this PO been signed off. db/015_payment.sql.
   *
   * An unapproved PO cannot be printed, sent, invoiced or settled. Defaults false, including on
   * anything the ETL inserts, which is the safe direction - a PO wrongly refused by the print screen
   * is reported immediately, whereas one wrongly sent is not. (db/053 removed `po_state`: approval
   * and `po_money_state` are the only two dimensions a PO has.)
   */
  poApproved: boolean;
  /** Server-stamped. Null on an unapproved PO, and on legacy rows 015 inferred approval for. */
  poApprovedAt: string | null;
  /** `staff.mgr_id`, or the literal `backfill-015` where 015 inferred it from the state. */
  poApprovedBy: string | null;
  /**
   * The translator invoice this PO is billed on, or null for a PO not yet invoiced.
   *
   * AUTHORITATIVE for the grouping - the printed LIST OF INVOICE is built from the POs pointing at
   * one invoice. `invCode` below is the denormalised copy kept for the ETL and legacy reports, and
   * can be non-null while this is null: a legacy code naming an invoice that was later deleted.
   */
  invoiceTranslatorId: string | null;
  poInvoiceState: string | null;
  poMoneyState: string | null;
  poMoneyDay: string | null;
  poMoneyPrice: string | null;
  poMoneyGubun: string | null;
  invCode: string | null;
  invDt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

/**
 * The PO's OWN columns. Interpolated into `RETURNING`, which is why the detail columns are not
 * here.
 *
 * `po_cat_*` ARE here and belong here - they are CAT-tool analysis figures on `purchase_order`
 * itself, and nothing in the application multiplies them, which is why they did not follow
 * `po_volume` into the detail table. What moved out is `po_slang` / `po_elang` plus the four
 * pricing inputs; see `PO_DETAIL_COLUMNS`. `po_price_sum` and `po_price_ksum` stayed.
 */
const poColumns = (q: string): string => `
  ${q}.id               AS po_id,
  ${q}.po_code          AS po_code,
  ${q}.job_id           AS po_job_id,
  ${q}.project_id       AS po_project_id,
  ${q}.po_name          AS po_name,
  ${q}.po_work_code     AS po_work_code,
  ${q}.po_cat_use       AS po_cat_use,
  ${q}.po_cat_word      AS po_cat_word,
  ${q}.po_cat_mid       AS po_cat_mid,
  ${q}.po_cat_stotal    AS po_cat_stotal,
  ${q}.po_cat_detail    AS po_cat_detail,
  ${q}.po_pm_id         AS po_pm_id,
  ${q}.po_pm_name       AS po_pm_name,
  ${q}.translator_id    AS translator_id,
  ${q}.po_tran_name     AS po_tran_name,
  ${q}.po_type          AS po_type,
  ${q}.po_coin_code     AS po_coin_code,
  ${q}.po_coin_rate     AS po_coin_rate,
  ${q}.po_price_sum     AS po_price_sum,
  ${q}.po_price_ksum    AS po_price_ksum,
  ${q}.po_tax           AS po_tax,
  ${q}.po_tax_price     AS po_tax_price,
  ${q}.po_tax_sum       AS po_tax_sum,
  ${q}.po_sday          AS po_sday,
  ${q}.po_sday_time     AS po_sday_time,
  ${q}.po_eday          AS po_eday,
  ${q}.po_eday_time     AS po_eday_time,
  ${q}.po_lang          AS po_lang,
  ${q}.po_content       AS po_content,
  ${q}.po_subtask       AS po_subtask,
  ${q}.po_major         AS po_major,
  ${q}.po_vendor        AS po_vendor,
  ${q}.po_pay_method    AS po_pay_method,
  ${q}.po_spender       AS po_spender,
  ${q}.po_approved      AS po_approved,
  ${q}.po_approved_at   AS po_approved_at,
  ${q}.po_approved_by   AS po_approved_by,
  ${q}.invoice_translator_id AS po_invoice_translator_id,
  ${q}.po_invoice_state AS po_invoice_state,
  ${q}.po_money_state   AS po_money_state,
  ${q}.po_money_day     AS po_money_day,
  ${q}.po_money_price   AS po_money_price,
  ${q}.po_money_gubun   AS po_money_gubun,
  ${q}.inv_code         AS po_inv_code,
  ${q}.inv_dt           AS po_inv_dt,
  ${q}.created_at       AS po_created_at,
  ${q}.updated_at       AS po_updated_at
`;

/**
 * The job and project columns a PO row carries.
 *
 * Every one is prefixed, and the PO's own columns above are prefixed `po_` even where the column
 * name already starts with it - `created_at` becomes `po_created_at`. Three tables in one row means
 * three `created_at`s, three `inv_code`s and three id columns; under `formatRecordsAs: "JSON"` the
 * duplicates collapse into one key, last writer wins, no error. Prefixing everything is what makes
 * that impossible rather than merely unlikely.
 */
const PO_PARENT_COLUMNS = `
  j.job_code      AS job_code,
  j.job_name      AS job_name,
  p.prj_code      AS prj_code,
  p.prj_name      AS prj_name,
  (SELECT co.corp_name FROM corp co WHERE co.id = p.corp_id) AS corp_name
`;

/**
 * The type-specific columns, from the two PO detail tables.
 *
 * At most one of the two rows exists and often neither does. Aliased to their own bare names, so
 * `toPurchaseOrderRow` reads `po_slang` exactly as it did when the column was on `purchase_order` -
 * the move is invisible above this module.
 *
 * The four pricing inputs are on the linguistic side because only linguistic work is bought per
 * unit. A non-linguistic PO therefore reads `po_volume` as null, which is what makes the volume and
 * unit-price column render `-` with no change to the view at all.
 */
const PO_DETAIL_COLUMNS = `
  pdl.po_slang     AS po_slang,
  pdl.po_elang     AS po_elang,
  pdl.po_volume    AS po_volume,
  pdl.po_unit_code AS po_unit_code,
  pdl.po_price_sel AS po_price_sel,
  pdl.po_price     AS po_price,
  pdn.po_category  AS po_category,
  /*
   * The PO's worth in KRW RIGHT NOW, which is not always po_price_ksum.
   *
   * Here rather than in poColumns for the same reason the detail columns are: it needs a join, and
   * poColumns goes into RETURNING. A freshly inserted row therefore reads it as null - harmless,
   * because the create path re-reads the PO through the select path before answering.
   *
   * po_price_ksum is WHAT WAS BOOKED - what the form edits, what the supplier invoiced - while this
   * is WHAT IT IS WORTH, which for an unexchanged foreign-currency PO moves with the currency. They
   * are equal for every KRW PO and every settled one. NeotmsMoney's header has the rule.
   */
  ${PO_KRW} AS po_price_krw
`;

/**
 * Contact details for the printed forms. See the three fields on `PurchaseOrderRow`.
 *
 * Kept out of `poColumns` for the same reason the detail columns are - they need a join, and
 * `poColumns` goes into `RETURNING`.
 */
const PO_CONTACT_COLUMNS = `
  tr.tran_email   AS po_tran_email,
  st.mgr_email    AS po_pm_email,
  st.mgr_phone    AS po_pm_phone
`;

export const toPurchaseOrderRow = (row: SqlRow): PurchaseOrderRow => ({
  id: readId(row, "po_id") ?? "",
  poCode: readText(row, "po_code") ?? "",
  jobId: readId(row, "po_job_id") ?? "",
  projectId: readId(row, "po_project_id"),
  jobCode: readText(row, "job_code"),
  jobName: readText(row, "job_name"),
  prjCode: readText(row, "prj_code"),
  prjName: readText(row, "prj_name"),
  corpName: readText(row, "corp_name"),
  poName: readText(row, "po_name"),
  poWorkCode: readText(row, "po_work_code"),
  poCatUse: readBool(row, "po_cat_use") ?? false,
  poCatWord: readMoney(row, "po_cat_word"),
  poCatMid: readMoney(row, "po_cat_mid"),
  poCatStotal: readMoney(row, "po_cat_stotal"),
  poCatDetail: readCatDetail(row["po_cat_detail"]),
  poPmId: readId(row, "po_pm_id"),
  poPmName: readText(row, "po_pm_name"),
  translatorId: readId(row, "translator_id"),
  poTranName: readText(row, "po_tran_name"),
  poTranEmail: readText(row, "po_tran_email"),
  poPmEmail: readText(row, "po_pm_email"),
  poPmPhone: readText(row, "po_pm_phone"),
  poType: readText(row, "po_type"),
  poSlang: readText(row, "po_slang"),
  poElang: readText(row, "po_elang"),
  poCategory: readText(row, "po_category"),
  poVolume: readMoney(row, "po_volume"),
  poUnitCode: readText(row, "po_unit_code"),
  poPriceSel: readText(row, "po_price_sel"),
  poPrice: readMoney(row, "po_price"),
  poCoinCode: readText(row, "po_coin_code"),
  poCoinRate: readMoney(row, "po_coin_rate"),
  poPriceSum: readMoney(row, "po_price_sum"),
  poPriceKsum: readMoney(row, "po_price_ksum"),
  poPriceKrw: readMoney(row, "po_price_krw"),
  poTax: readMoney(row, "po_tax"),
  poTaxPrice: readMoney(row, "po_tax_price"),
  poTaxSum: readMoney(row, "po_tax_sum"),
  poSday: readText(row, "po_sday"),
  poSdayTime: readText(row, "po_sday_time"),
  poEday: readText(row, "po_eday"),
  poEdayTime: readText(row, "po_eday_time"),
  poLang: readText(row, "po_lang"),
  poContent: readText(row, "po_content"),
  poSubtask: readText(row, "po_subtask"),
  poMajor: readText(row, "po_major"),
  poVendor: readText(row, "po_vendor"),
  poPayMethod: readText(row, "po_pay_method"),
  poSpender: readText(row, "po_spender"),
  // `?? false` rather than `?? null`: the column is NOT NULL, so the only way this reads undefined
  // is a row that did not come through `poColumns` at all - and "we do not know" must resolve to
  // "not approved", never to "approved".
  poApproved: readBool(row, "po_approved") ?? false,
  poApprovedAt: readText(row, "po_approved_at"),
  poApprovedBy: readText(row, "po_approved_by"),
  invoiceTranslatorId: readId(row, "po_invoice_translator_id"),
  poInvoiceState: readText(row, "po_invoice_state"),
  poMoneyState: readText(row, "po_money_state"),
  poMoneyDay: readText(row, "po_money_day"),
  poMoneyPrice: readMoney(row, "po_money_price"),
  poMoneyGubun: readText(row, "po_money_gubun"),
  invCode: readText(row, "po_inv_code"),
  invDt: readText(row, "po_inv_dt"),
  createdAt: readText(row, "po_created_at"),
  updatedAt: readText(row, "po_updated_at"),
});

/* -------------------------------------------------------------------------- */
/* Sorting, searching, filtering, scope                                       */
/* -------------------------------------------------------------------------- */

/**
 * Sort keys.
 *
 * Note that `created` aliases to `po_created_at`, not `created_at` - which breaks the convention
 * `sortAlias` relies on, so it is handled explicitly: see `PO_SORT_ALIASES` below.
 */
export const PO_SORTS = {
  created: { column: "po.created_at", cast: "timestamptz" },
  code: { column: "po.po_code" },
  name: { column: "po.po_name" },
  /** The translator's deadline. */
  due: { column: "po.po_eday", cast: "date" },
  start: { column: "po.po_sday", cast: "date" },
  /**
   * Largest first, on the BOOKED KRW figure rather than on the live `po_price_krw` the row
   * displays.
   *
   * Same reason as `JOB_SORTS.amount`: a sort target has to be a real qualified column, because the
   * keyset cursor's row key is derived from the column name. An unexchanged PO can therefore sort a
   * place away from where its shown amount would put it, which is visible - whereas pointing this
   * at the `CASE` expression would stall the cursor silently.
   */
  amount: { column: "po.po_price_ksum", cast: "numeric" },
  /** When the money was paid. The column the settlement screen is read by. */
  paid: { column: "po.po_money_day", cast: "date" },
} as const satisfies Record<string, SortTarget>;

export type PoSortKey = keyof typeof PO_SORTS;

/**
 * The row key each sort column arrives under.
 *
 * `sortAlias` derives the alias from the column name, which works everywhere else because every
 * sortable column is aliased to its bare name. Here it cannot be: a PO row carries three tables'
 * columns and `created_at` had to be prefixed to avoid collapsing into the job's. So the mapping is
 * written out, and `paginate` is given a value from this map rather than from `sortAlias`.
 *
 * If a sort key is added to `PO_SORTS` and not here, TypeScript fails the build - the record is
 * exhaustive by type, not by diligence. That matters because the failure mode is silent: the cursor
 * would read as undefined and the next page would repeat the first.
 */
export const PO_SORT_ALIASES: Record<PoSortKey, string> = {
  created: "po_created_at",
  code: "po_code",
  name: "po_name",
  due: "po_eday",
  start: "po_sday",
  amount: "po_price_ksum",
  paid: "po_money_day",
};

/** `po.po_name` and `po.po_tran_name` carry PGroonga indexes, as do the job and project names. */
const PO_SEARCH_COLUMNS = [
  "po.po_name",
  "po.po_tran_name",
  "po.po_code",
  "po.po_pm_name",
  "j.job_name",
  "p.prj_name",
  "p.cus_code_name",
];

const PO_FILTERS = {
  jobId: { column: "po.job_id", kind: "id" },
  projectId: { column: "po.project_id", kind: "id" },
  translatorId: { column: "po.translator_id", kind: "id" },
  invoiceState: { column: "po.po_invoice_state", kind: "text" },
  moneyState: { column: "po.po_money_state", kind: "text" },
  pmId: { column: "po.po_pm_id", kind: "id" },
  workCode: { column: "po.po_work_code", kind: "text" },
  /** The job type. The PO list does not expose this yet; the filter is here so that it can. */
  poType: { column: "po.po_type", kind: "text" },
  slang: { column: "pdl.po_slang", kind: "text" },
  elang: { column: "pdl.po_elang", kind: "text" },
  poCategory: { column: "pdn.po_category", kind: "text" },
  customerId: { column: "p.customer_id", kind: "id" },
  corpId: { column: "p.corp_id", kind: "id" },
} as const satisfies Record<string, FilterSpec>;

export type PoFilters = Partial<Record<keyof typeof PO_FILTERS, string>> & {
  /**
   * Which invoice a PO is billed on - how the printed LIST OF INVOICE gets its lines. Not a
   * `PO_FILTERS` entry since db/004: a PO can be on several invoices, so membership is read from
   * `invoice_po` rather than from the single `invoice_translator_id` column.
   */
  invoiceTranslatorId?: string;
  dueFrom?: string;
  dueTo?: string;
  /** Settlement date range. The accounts screen's primary filter. */
  paidFrom?: string;
  paidTo?: string;
  /** Approval date range, KST calendar days. Approved POs only. */
  approvedFrom?: string;
  approvedTo?: string;
  /**
   * `'true'` or `'false'`. The payment screen's first question: what is waiting for approval.
   *
   * Deliberately NOT a `PO_FILTERS` entry, and this is the reason rather than an oversight.
   * `filterClause` passes the raw string to `param`, and `param`'s `bool` branch is
   * `Boolean(value)` - so `'false'` would arrive as TRUE. The filter would then silently return
   * approved POs on the screen whose whole purpose is to list unapproved ones. Compared explicitly
   * against the string below instead; anything else is treated as absent.
   */
  approved?: string;
  /**
   * 지급 상태 여러 개, 쉼표로 (팀장님 2026-12-03 — PO 승인·정산 화면의 미정산·부분정산·정산완료 중복 선택 토글).
   * 비어 있던 옛 행은 미정산으로 본다.
   */
  moneyStates?: string;
  /**
   * `'true'` means "has no invoice yet". The invoice form's PO picker is built from this.
   *
   * Tests `invoice_translator_id IS NULL`, which no equality filter can express.
   */
  uninvoiced?: string;
  /** Start-date (`po_sday`) range, `YYYY-MM-DD`, both ends inclusive. The PO screen's 시작일 toggle. */
  startFrom?: string;
  startTo?: string;
  /**
   * A partial match on ONE field - `prjCode`, `pm` or `translator` - picked from the PO screen's
   * search dropdown. Unlike `search` (every name column at once) it answers "this PM's POs" without
   * also returning POs whose job name happens to contain the PM's name. Unknown fields are ignored.
   */
  searchField?: string;
  searchTerm?: string;
};

/**
 * The four ownership columns a PO is visible through. Exported, and that is load-bearing.
 *
 * An invoice must be visible to whoever can see the POs on it, so `NeotmsInvoice.dbops.ts` resolves
 * its row scope through these same columns rather than restating them. A copy would be the FOURTH
 * in this codebase - the `REPORT_SCOPE_COLUMNS` equality test in test/neotms.test.ts exists because
 * the third was already one too many - and the failure mode of a drifted copy is not an error but a
 * screen that shows one person another's payables.
 */
export const PO_SCOPE_COLUMNS = ["po.po_pm_id", "j.job_pm_id", "p.prj_mgr_id", "p.prj_pm_id", "ANY(j.job_pm_extra)", "ANY(p.prj_pm_extra)"];

/**
 * `AND po.po_approved = <bool>`, or nothing at all.
 *
 * Hand-rolled for the reason `PoFilters.approved` records: the generic equality filter would read
 * the string `'false'` as true. Only the two exact spellings do anything here, so a stray
 * `?approved=` or `?approved=maybe` widens the list rather than narrowing it to the wrong half.
 */
const MONEY_STATE_VALUES = ["미정산", "부분정산", "정산완료"] as const;
export const moneyStatesClause = (value: string | undefined): SqlClause => {
  const picked = [...new Set((value ?? "").split(",").map((s) => s.trim()))].filter((s): s is (typeof MONEY_STATE_VALUES)[number] =>
    (MONEY_STATE_VALUES as readonly string[]).includes(s),
  );
  if (picked.length === 0 || picked.length === MONEY_STATE_VALUES.length) return EMPTY_CLAUSE;
  return {
    fragment: `AND COALESCE(NULLIF(po.po_money_state, ''), '미정산') IN (${picked.map((_, i) => `:f_ms${String(i)}`).join(", ")})`,
    parameters: picked.map((s, i) => param(`f_ms${String(i)}`, s, "text")),
  };
};

const approvedClause = (value: string | undefined): SqlClause => {
  if (value !== "true" && value !== "false") return EMPTY_CLAUSE;
  return {
    fragment: "AND po.po_approved = :f_approved",
    parameters: [param("f_approved", value === "true", "bool")],
  };
};

/** 승인일 범위 — 승인을 해제해도 `po_approved_at` 은 남으므로 승인된 것만, 날짜는 한국 날짜로. */
const approvedDayClause = (from: string | undefined, to: string | undefined): SqlClause => {
  const range = rangeClause("approvedday", "(po.po_approved_at AT TIME ZONE 'Asia/Seoul')::date", from, to);
  return range.fragment ? { ...range, fragment: `AND po.po_approved = true\n      ${range.fragment}` } : range;
};

/** The column each `searchField` reads. A whitelist - the field name never reaches the SQL. */
const PO_FIELD_SEARCH: Record<string, string> = {
  prjCode: "p.prj_code",
  pm: "po.po_pm_name",
  translator: "po.po_tran_name",
};

/** `AND <column> ILIKE '%term%'` for a whitelisted field — `fieldSearchClauseFor` (NeotmsQuery). */
export const fieldSearchClause = (field: string | undefined, term: string | undefined): SqlClause =>
  fieldSearchClauseFor(PO_FIELD_SEARCH, field, term);

/** `AND EXISTS ...` - the PO is on the given invoice (db/004 `invoice_po`). See `PoFilters.invoiceTranslatorId`. */
const onInvoiceClause = (invoiceId: string | undefined): SqlClause =>
  invoiceId
    ? {
        fragment:
          "AND EXISTS (SELECT 1 FROM invoice_po ip WHERE ip.po_id = po.id AND ip.invoice_id = :f_on_invoice)",
        parameters: [param("f_on_invoice", invoiceId, "id")],
      }
    : EMPTY_CLAUSE;

/** `AND po.invoice_translator_id IS NULL` when asked. See `PoFilters.uninvoiced`. */
const uninvoicedClause = (value: string | undefined): SqlClause =>
  value === "true"
    ? { fragment: "AND po.invoice_translator_id IS NULL", parameters: [] }
    : EMPTY_CLAUSE;

/**
 * The joins every read shares.
 *
 * `job` and `project` are INNER - a PO whose job or project is soft-deleted is not shown. The two
 * detail joins are LEFT and one-row-at-most by key (`po_id` is each detail table's primary key),
 * so they can neither drop a PO nor duplicate one.
 *
 * `PO_KRW_JOIN` is LEFT with the same guarantee - it matches on `fx_rate_latest.currency_code`,
 * which the view makes unique by construction - and is what `po_price_krw` reads. NeotmsMoney.ts.
 *
 * `translator` and `staff` are LEFT and join on PRIMARY KEYS, so they too can neither drop a PO nor
 * duplicate one, and they cost an index probe each. They are here rather than in the detail read
 * alone so that `toPurchaseOrderRow` has one shape everywhere: a PO row that carried an address on
 * the detail screen and null in the list would make the print modal depend on which screen opened
 * it. Deliberately NOT filtered on `deleted` - a PO issued to a translator who has since left still
 * has to print with the address it was sent to, and the `ON DELETE RESTRICT` on both FKs means the
 * row is still there to read.
 */
const PO_FROM = `
    FROM purchase_order po
    JOIN job j     ON j.id = po.job_id      AND j.deleted = false
    JOIN project p ON p.id = j.project_id   AND p.deleted = false
    LEFT JOIN po_detail_linguistic pdl ON pdl.po_id = po.id
    LEFT JOIN po_detail_non_linguistic pdn ON pdn.po_id = po.id
    LEFT JOIN translator tr ON tr.id = po.translator_id
    LEFT JOIN staff st      ON st.id = po.po_pm_id
    ${PO_KRW_JOIN}
`;

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * One page of purchase orders.
 *
 * The project is joined through the JOB, not through `po.project_id`. Both would usually give the
 * same row, and that is the point: joining through the job makes the job the single authority for
 * which project a PO belongs to, so a `po.project_id` that somehow disagreed - a legacy row, a bad
 * migration - cannot change which project's scope and which customer's filter apply to this PO. The
 * denormalised column is returned for reference and never relied on.
 */
export const PoListOps: (
  caller: NeotmsCaller,
  query: ListQuery<PoSortKey>,
  filters: PoFilters,
) => SqlOps<SqlRow[]> = (caller, query, filters) => {
  const where = mergeClauses(
    scopeClause(caller, PO_SCOPE_COLUMNS),
    cursorClause(query, "po.id"),
    searchClause(PO_SEARCH_COLUMNS, query.search),
    filterClause(PO_FILTERS, filters),
    rangeClause("due", "po.po_eday", filters.dueFrom, filters.dueTo),
    rangeClause("paid", "po.po_money_day", filters.paidFrom, filters.paidTo),
    rangeClause("start", "po.po_sday", filters.startFrom, filters.startTo),
    approvedDayClause(filters.approvedFrom, filters.approvedTo),
    fieldSearchClause(filters.searchField, filters.searchTerm),
    approvedClause(filters.approved),
    moneyStatesClause(filters.moneyStates),
    uninvoicedClause(filters.uninvoiced),
    onInvoiceClause(filters.invoiceTranslatorId),
  );
  const limit = limitClause(query);
  return {
    sql: `
      SELECT ${poColumns("po")},
      ${PO_PARENT_COLUMNS},
      ${PO_DETAIL_COLUMNS},
      ${PO_CONTACT_COLUMNS}
      ${PO_FROM}
       WHERE po.deleted = false
      ${where.fragment}
      ${orderByClause(query, "po.id")}
      ${limit.fragment}
    `,
    parameters: [...where.parameters, ...limit.parameters],
    mapper: (rows) => rows,
  };
};

export const PoGetOps: (caller: NeotmsCaller, id: string) => SqlOps<PurchaseOrderRow | null> = (
  caller,
  id,
) => {
  const scope = scopeClauseForOne(caller, PO_SCOPE_COLUMNS);
  return {
    sql: `
      SELECT ${poColumns("po")},
      ${PO_PARENT_COLUMNS},
      ${PO_DETAIL_COLUMNS},
      ${PO_CONTACT_COLUMNS}
      ${PO_FROM}
       WHERE po.id = :id
         AND po.deleted = false
      ${scope.fragment}
       LIMIT 1
    `,
    parameters: [param("id", id, "id"), ...scope.parameters],
    mapper: (rows) => (rows.length > 0 ? toPurchaseOrderRow(rows[0]!) : null),
  };
};

/* -------------------------------------------------------------------------- */
/* Writes                                                                     */
/* -------------------------------------------------------------------------- */

/** jsonb → CAT 표. 모양이 틀리면 null (표를 비운 것으로). */
function readCatDetail(raw: unknown): PurchaseOrderRow["poCatDetail"] {
  let v: unknown = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== "object") return null;
  const o = v as { words?: unknown; weights?: unknown };
  if (!Array.isArray(o.words) || !Array.isArray(o.weights)) return null;
  return {
    words: o.words.map((n) => (typeof n === "number" && Number.isFinite(n) ? n : null)),
    weights: o.weights.map((n) => (typeof n === "number" && Number.isFinite(n) ? n : 0)),
  };
}

/**
 * The writable columns.
 *
 * Absent on purpose: `po_code` (minted, printed on the PO the translator receives), `inv_code` /
 * `inv_dt` / `invoice_translator_id` (the invoicing module's), and `project_id`, which is written
 * from the job. See the module header.
 *
 * And the three that are absent as a SECURITY boundary rather than as a convention: `po_approved`,
 * `po_approved_at`, `po_approved_by`. Adding a spec for any of them here would make the approval
 * gate writable through `PATCH /purchase-orders/{id}`, which is `PURCHASE_ORDER:update` - i.e. it
 * would let every PM approve their own PO, which is the one thing the gate exists to prevent.
 * `PoApprovalOps` is the only statement that assigns them.
 */
const PO_FIELDS: readonly FieldSpec<PurchaseOrderUpdate & { jobId?: string }>[] = [
  { column: "job_id", kind: "id", read: (i) => i.jobId },
  { column: "po_name", kind: "text", read: (i) => i.poName },
  { column: "po_work_code", kind: "text", read: (i) => i.poWorkCode },
  { column: "po_cat_use", kind: "bool", read: (i) => i.poCatUse },
  { column: "po_cat_word", kind: "money", read: (i) => i.poCatWord },
  { column: "po_cat_mid", kind: "money", read: (i) => i.poCatMid },
  { column: "po_cat_stotal", kind: "money", read: (i) => i.poCatStotal },
  { column: "po_cat_detail", kind: "json", read: (i) => i.poCatDetail },
  { column: "po_pm_id", kind: "id", read: (i) => i.poPmId },
  { column: "translator_id", kind: "id", read: (i) => i.translatorId },
  /**
   * The job type. Six columns are NOT here any more and must not be re-added, because a spec for a
   * column `purchase_order` no longer has makes EVERY save fail with 42703:
   *
   * - `po_slang`, `po_elang` (db/011_job_types.sql) and `po_volume`, `po_unit_code`,
   *   `po_price_sel`, `po_price` (db/012_job_pricing.sql) belong to `po_detail_linguistic`;
   * - `po_category` belongs to `po_detail_non_linguistic`.
   *
   * All seven are written by `PoDetailUpsertOps`. The money below - and `po_cat_*` above - stayed.
   */
  { column: "po_type", kind: "text", read: (i) => i.poType },
  { column: "po_coin_code", kind: "text", read: (i) => i.poCoinCode },
  { column: "po_coin_rate", kind: "money", read: (i) => i.poCoinRate },
  { column: "po_price_sum", kind: "money", read: (i) => i.poPriceSum },
  { column: "po_price_ksum", kind: "money", read: (i) => i.poPriceKsum },
  { column: "po_tax", kind: "money", read: (i) => i.poTax },
  { column: "po_tax_price", kind: "money", read: (i) => i.poTaxPrice },
  { column: "po_tax_sum", kind: "money", read: (i) => i.poTaxSum },
  { column: "po_sday", kind: "date", read: (i) => i.poSday },
  { column: "po_sday_time", kind: "time", read: (i) => i.poSdayTime },
  { column: "po_eday", kind: "date", read: (i) => i.poEday },
  { column: "po_eday_time", kind: "time", read: (i) => i.poEdayTime },
  { column: "po_lang", kind: "text", read: (i) => i.poLang },
  { column: "po_content", kind: "text", read: (i) => i.poContent },
  { column: "po_subtask", kind: "text", read: (i) => i.poSubtask },
  { column: "po_major", kind: "text", read: (i) => i.poMajor },
  { column: "po_vendor", kind: "text", read: (i) => i.poVendor },
  { column: "po_pay_method", kind: "text", read: (i) => i.poPayMethod },
  { column: "po_spender", kind: "text", read: (i) => i.poSpender },
  { column: "po_invoice_state", kind: "text", read: (i) => i.poInvoiceState },
  { column: "po_money_state", kind: "text", read: (i) => i.poMoneyState },
  { column: "po_money_day", kind: "date", read: (i) => i.poMoneyDay },
  { column: "po_money_price", kind: "money", read: (i) => i.poMoneyPrice },
  { column: "po_money_gubun", kind: "text", read: (i) => i.poMoneyGubun },
];

/**
 * The two denormalised names.
 *
 * `po_tran_name` is the one that matters: it is among the most-searched columns in the application
 * (an accounts clerk looking up what a translator is owed searches by name), and a copy that
 * disagreed with `translator_id` would make that search return the wrong person's POs.
 */
const PO_DERIVED: readonly DerivedSpec<PurchaseOrderUpdate>[] = [
  {
    column: "po_tran_name",
    expression:
      "(SELECT t.tran_name FROM translator t WHERE t.id = :translator_id AND t.deleted = false)",
    read: (i) => i.translatorId,
  },
  {
    column: "po_pm_name",
    expression: "(SELECT s.mgr_name FROM staff s WHERE s.id = :po_pm_id AND s.deleted = false)",
    read: (i) => i.poPmId,
  },
];

/**
 * Create a purchase order.
 *
 * `projectId` is a separate argument rather than part of `input`, which is the type system carrying
 * the rule: `PurchaseOrderCreateSchema` has no `projectId` field, so there is no way to pass a
 * client-supplied one here even by mistake. The manager obtains it from the job.
 */
export const PoCreateOps: (
  input: PurchaseOrderCreate,
  projectId: string | null,
  ctx: WriteContext,
) => SqlOps<PurchaseOrderRow | null> = (input, projectId, ctx) => {
  const fields = insertFragments(PO_FIELDS, input);
  const derived = derivedInsert(PO_DERIVED, input);
  return {
    sql: `
      INSERT INTO purchase_order (
        po_code, project_id,
        ${[...fields.columns, ...derived.columns].join(", ")},
        created_by, created_ip
      ) VALUES (
        ${codeExpression(PO_CODE)}, :project_id,
        ${[...fields.placeholders, ...derived.expressions].join(", ")},
        :created_by, :created_ip
      )
      RETURNING ${poColumns("purchase_order")}
    `,
    parameters: [
      ...fields.parameters,
      param("project_id", projectId, "id"),
      param("created_by", ctx.actor, "text"),
      param("created_ip", ctx.ip, "text"),
    ],
    mapper: (rows) => (rows.length > 0 ? toPurchaseOrderRow(rows[0]!) : null),
  };
};

/**
 * Edit a purchase order.
 */
export const PoUpdateOps: (
  caller: NeotmsCaller,
  id: string,
  input: PurchaseOrderUpdate,
  ctx: WriteContext,
) => SqlOps<PurchaseOrderRow | null> = (caller, id, input, ctx) => {
  const fields = updateFragments(PO_FIELDS, input);
  const derived = derivedUpdate(PO_DERIVED, input);
  const scope = scopeClauseForOne(caller, PO_SCOPE_COLUMNS);
  return {
    sql: `
      UPDATE purchase_order po
         SET ${setAssignments(
           [fields.fragment, ...derived],
           "updated_at = now()",
           "created_by = :created_by",
         )}
        FROM job j, project p
       WHERE po.id = :id
         AND po.deleted = false
         AND j.id = po.job_id
         AND j.deleted = false
         AND p.id = j.project_id
         AND p.deleted = false
      ${scope.fragment}
      RETURNING ${poColumns("po")}
    `,
    parameters: [
      ...fields.parameters,
      ...scope.parameters,
      param("id", id, "id"),
      param("created_by", ctx.actor, "text"),
    ],
    // No job or project columns - RETURNING cannot reach the tables in the FROM clause of an
    // UPDATE. The manager re-reads, as it does after a create.
    mapper: (rows) => (rows.length > 0 ? toPurchaseOrderRow(rows[0]!) : null),
  };
};

/* -------------------------------------------------------------------------- */
/* Payment - the approval gate and the invoice grouping                       */
/* -------------------------------------------------------------------------- */

/**
 * Approve, or un-approve, one purchase order.
 *
 * The ONLY statement in the codebase that assigns `po_approved`. See the module header and the note
 * on `PO_FIELDS`: this is a separate statement because it is a separate authority, reached through
 * a route gated on `PAYMENT:update` rather than on `PURCHASE_ORDER:update`.
 *
 * ## The two stamps are written from the server, and only ever forward
 *
 * `po_approved_at` and `po_approved_by` are set from `now()` and the caller's `mgr_id` when
 * approving, and **left alone** when un-approving. That asymmetry is the point: "approved by X at
 * T, then revoked" is the useful record, and clearing the pair on revocation would erase the only
 * evidence that the approval ever happened. The flag says whether it holds NOW; the stamps say who
 * last granted it.
 *
 * `updated_at` is advanced.
 *
 * Scoped, through the same four columns every other PO write uses. Approval authority decides WHO
 * MAY approve; it does not widen WHICH POs a person can see.
 */
export const PoApprovalOps: (
  caller: NeotmsCaller,
  id: string,
  approved: boolean,
  ctx: WriteContext,
) => SqlOps<PurchaseOrderRow | null> = (caller, id, approved, ctx) => {
  const scope = scopeClauseForOne(caller, PO_SCOPE_COLUMNS);
  return {
    sql: `
      UPDATE purchase_order po
         SET po_approved    = :approved,
             po_approved_at = CASE WHEN :approved THEN now() ELSE po.po_approved_at END,
             po_approved_by = CASE WHEN :approved THEN :actor ELSE po.po_approved_by END,
             updated_at     = now(),
             created_by     = :actor
        FROM job j, project p
       WHERE po.id = :id
         AND po.deleted = false
         AND j.id = po.job_id
         AND j.deleted = false
         AND p.id = j.project_id
         AND p.deleted = false
      ${scope.fragment}
      RETURNING ${poColumns("po")}
    `,
    parameters: [
      param("id", id, "id"),
      param("approved", approved, "bool"),
      param("actor", ctx.actor, "text"),
      ...scope.parameters,
    ],
    mapper: (rows) => (rows.length > 0 ? toPurchaseOrderRow(rows[0]!) : null),
  };
};

/**
 * Put a set of POs onto one invoice, and return how many were actually moved.
 *
 * ## Every predicate here is a refusal, and each one is a specific wrong invoice
 *
 * The count comes back so the manager can compare it with the number of ids asked for and FAIL the
 * request rather than issue a short invoice. That is the whole design: an invoice quietly missing a
 * PO is a translator quietly underpaid, and nothing downstream would notice.
 *
 *   * `translator_id = :translator_id` - a PO belonging to somebody else cannot be billed to this
 *     translator. The most expensive mistake available on this screen.
  *   * `po_approved = true` - only a PO the PM has signed off for payment can be billed.
 *   * `invoice_translator_id IS NULL OR = :invoice_id` - a PO already on ANOTHER invoice is not
 *     silently moved. Re-running the same assignment is a no-op, which is what makes the update
 *     path's replace-the-set behaviour safe.
 *   * the scope clause - the caller must be able to see the PO.
 *
 * `inv_code` is written alongside, because it is the denormalised copy the ETL and the legacy
 * reports join by (db/015_payment.sql section 2). Writing one without the other is how the pair
 * starts disagreeing, so they are assigned in the same statement, never in two.
 */
export const PoInvoiceAssignOps: (
  caller: NeotmsCaller,
  invoiceId: string,
  invoiceCode: string,
  translatorId: string,
  poIds: readonly string[],
) => SqlOps<number> = (caller, invoiceId, invoiceCode, translatorId, poIds) => {
  const scope = scopeClauseForOne(caller, PO_SCOPE_COLUMNS);
  return {
    /*
     * db/004: a PO may be on SEVERAL invoices, so a PO already on another invoice is no longer
     * refused. Membership goes into `invoice_po`; `invoice_translator_id` / `inv_code` keep the most
     * recent invoice as a display copy. `ok` is the set that passes the four tests (translator,
     * approved, not deleted, in scope); the count returned is the size of that set, so a short count
     * still means "some PO was refused" and aborts the request.
     */
    sql: `
      WITH ok AS (
        SELECT po.id
          FROM purchase_order po, job j, project p
         WHERE po.id = ANY(:po_ids)
           AND po.deleted = false
           AND po.translator_id = :translator_id
           AND po.po_approved = true
           AND j.id = po.job_id
           AND j.deleted = false
           AND p.id = j.project_id
           AND p.deleted = false
        ${scope.fragment}
      ),
      linked AS (
        INSERT INTO invoice_po (invoice_id, po_id)
        SELECT :invoice_id, ok.id FROM ok
        ON CONFLICT DO NOTHING
        RETURNING po_id
      ),
      latest AS (
        UPDATE purchase_order po
           SET invoice_translator_id = :invoice_id,
               inv_code   = :invoice_code,
               inv_dt     = now(),
               updated_at = now()
          FROM ok
         WHERE po.id = ok.id
        RETURNING po.id
      )
      SELECT ok.id AS po_id FROM ok
    `,
    parameters: [
      // `ANY(array)` rather than an interpolated `IN` list: one placeholder whatever the length, so
      // the statement text is identical for one PO and for two hundred and the plan is cached once.
      param("po_ids", poIds, "idArray"),
      param("invoice_id", invoiceId, "id"),
      param("invoice_code", invoiceCode, "text"),
      param("translator_id", translatorId, "id"),
      ...scope.parameters,
    ],
    mapper: (rows) => rows.length,
  };
};

/**
 * Take every PO off one invoice.
 *
 * Run immediately before a re-assignment on the update path - "these and only these" - and on its
 * own when an invoice is voided. `inv_code` is cleared with the id for the reason
 * `PoInvoiceAssignOps` sets them together.
 *
 * Unscoped, and deliberately, for the reason `PoDetailClearOps` gives: it runs only inside a
 * transaction in which a scoped read of the INVOICE has already authorised the caller, and a fifth
 * copy of the four-column scope predicate is a worse risk than its absence here. Note what it is
 * keyed on - `invoice_translator_id`, not a list of PO ids - so it cannot reach a PO that was not
 * on this invoice in the first place.
 */
export const PoInvoiceDetachOps = (invoiceId: string): SqlWriteOps => ({
  /*
   * db/004: remove this invoice's links, and for every PO whose display copy pointed at THIS invoice
   * move the copy to the most recent OTHER invoice it is still on (or clear it). The subselects
   * exclude `:invoice_id` because they still see the rows the DELETE removes.
   */
  sql: `
    WITH gone AS (
      DELETE FROM invoice_po WHERE invoice_id = :invoice_id RETURNING po_id
    )
    UPDATE purchase_order po
       SET invoice_translator_id = (
             SELECT ip.invoice_id FROM invoice_po ip
              WHERE ip.po_id = po.id AND ip.invoice_id <> :invoice_id
              ORDER BY ip.created_at DESC, ip.invoice_id DESC LIMIT 1),
           inv_code = (
             SELECT it.inv_tran_code FROM invoice_po ip JOIN invoice_translator it ON it.id = ip.invoice_id
              WHERE ip.po_id = po.id AND ip.invoice_id <> :invoice_id
              ORDER BY ip.created_at DESC, ip.invoice_id DESC LIMIT 1),
           inv_dt = (
             SELECT ip.created_at FROM invoice_po ip
              WHERE ip.po_id = po.id AND ip.invoice_id <> :invoice_id
              ORDER BY ip.created_at DESC, ip.invoice_id DESC LIMIT 1),
           updated_at = now()
     WHERE po.invoice_translator_id = :invoice_id
       AND po.id IN (SELECT po_id FROM gone)
  `,
  parameters: [param("invoice_id", invoiceId, "id")],
});

/* -------------------------------------------------------------------------- */
/* The type-specific detail rows                                              */
/* -------------------------------------------------------------------------- */

/**
 * `po_detail_linguistic`'s writable columns - the language pair and how the cost was derived.
 *
 * The four pricing inputs are here and not in `PO_FIELDS` because only linguistic work is bought
 * per unit (db/012_job_pricing.sql). A MICE or IMC PO submits `po_price_sum` and `po_price_ksum`
 * directly, and those two never left `purchase_order`, so re-typing a PO away from LINGUISTICS
 * drops the volume and the unit price without touching what it costs.
 */
const PO_LINGUISTIC_FIELDS: readonly FieldSpec<PurchaseOrderUpdate>[] = [
  { column: "po_slang", kind: "text", read: (i) => i.poSlang },
  { column: "po_elang", kind: "text", read: (i) => i.poElang },
  { column: "po_volume", kind: "money", read: (i) => i.poVolume },
  { column: "po_unit_code", kind: "text", read: (i) => i.poUnitCode },
  { column: "po_price_sel", kind: "text", read: (i) => i.poPriceSel },
  { column: "po_price", kind: "money", read: (i) => i.poPrice },
];

/** `po_detail_non_linguistic`'s writable columns. */
const PO_NON_LINGUISTIC_FIELDS: readonly FieldSpec<PurchaseOrderUpdate>[] = [
  { column: "po_category", kind: "text", read: (i) => i.poCategory },
];

/**
 * Write the detail row for a PO of this type - or null, meaning there is nothing to write.
 *
 * The job module's `JobDetailUpsertOps` is the same function over the other two tables, and the
 * reasoning is recorded there in full. The short version: a PO with neither a language pair nor a
 * category needs no detail row, so "nothing supplied" must produce no statement rather than an
 * all-NULL row; and `po_type` is written alongside the payload because the composite FK can only
 * check a value that is stored.
 */
export const PoDetailUpsertOps = (
  poId: string,
  poType: string,
  input: PurchaseOrderUpdate,
): SqlWriteOps | null => {
  const linguistic = isLinguistic(poType);
  const table: PoDetailTable = poDetailTable(poType);
  const fields = upsertFragments(
    linguistic ? PO_LINGUISTIC_FIELDS : PO_NON_LINGUISTIC_FIELDS,
    input,
  );
  if (fields.columns.length === 0) return null;
  return {
    sql: `
      INSERT INTO ${table} (po_id, po_type, ${fields.columns.join(", ")})
      VALUES (:po_id, :po_type, ${fields.placeholders.join(", ")})
      ON CONFLICT (po_id) DO UPDATE
         SET po_type = EXCLUDED.po_type,
             ${fields.assignments.join(",\n             ")}
    `,
    parameters: [
      param("po_id", poId, "id"),
      param("po_type", poType, "text"),
      ...fields.parameters,
    ],
  };
};

/**
 * Delete a PO's row from one detail table. Run before a type change.
 *
 * Unscoped, for the reason set out on `JobDetailClearOps`: the scope predicate here is four columns
 * across three tables, and a copy of it in this statement would be the place it drifts. It runs
 * only after `PoGetOps` or `PoUpdateOps` - both scoped - has returned a row for this caller, in the
 * same transaction and on the same id.
 */
export const PoDetailClearOps = (poId: string, table: PoDetailTable): SqlWriteOps => ({
  sql: `DELETE FROM ${table} WHERE po_id = :po_id`,
  parameters: [param("po_id", poId, "id")],
});

export const PoSoftDeleteOps: (
  caller: NeotmsCaller,
  id: string,
  ctx: WriteContext,
) => SqlOps<string | null> = (caller, id, ctx) => {
  const scope = scopeClauseForOne(caller, PO_SCOPE_COLUMNS);
  return {
    sql: `
      UPDATE purchase_order po
         SET deleted = true, updated_at = now(), created_by = :created_by
        FROM job j, project p
       WHERE po.id = :id
         AND po.deleted = false
         AND j.id = po.job_id
         AND j.deleted = false
         AND p.id = j.project_id
         AND p.deleted = false
      ${scope.fragment}
      RETURNING po.id AS po_id
    `,
    parameters: [
      param("id", id, "id"),
      param("created_by", ctx.actor, "text"),
      ...scope.parameters,
    ],
    mapper: (rows) => (rows.length > 0 ? readId(rows[0]!, "po_id") : null),
  };
};
