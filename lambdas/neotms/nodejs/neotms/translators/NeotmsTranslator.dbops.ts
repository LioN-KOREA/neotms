// SPDX-License-Identifier: MIT
//
// The translator / vendor master (legacy TRANTB_MAIN). The cost side of the chain.
//
// Same shape as the customer module - see NeotmsCustomer.dbops.ts for why the column list is a
// function of the table qualifier and why every column is aliased.
//
// One thing is specific to this table: it is the most heavily searched in the application. A PM
// assigning work searches by name, by romanisation, and by the duplicate-check field, and does it
// several times per PO. That is what `ix_tran_name_pgrn` is for, and it is the reason the search
// column list here is the longest in the codebase.

import {
  param,
  readBool,
  readId,
  readText,
  type SortTarget,
  type SqlOps,
  type SqlRow,
} from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { TRANSLATOR_CODE, codeExpression } from "../NeotmsCodes.js";
import {
  EMPTY_CLAUSE,
  cursorClause,
  filterClause,
  limitClause,
  mergeClauses,
  orderByClause,
  searchClause,
  type FilterSpec,
  type ListQuery,
} from "../NeotmsQuery.js";
import {
  insertFragments,
  setAssignments,
  updateFragments,
  type FieldSpec,
  type WriteContext,
} from "../NeotmsWrite.js";
import type {
  TranslatorCreate,
  TranslatorRateInput,
  TranslatorUpdate,
} from "../neotms.schemas.js";

/* -------------------------------------------------------------------------- */
/* Shape                                                                      */
/* -------------------------------------------------------------------------- */

export type TranslatorRow = {
  id: string;
  tranCode: string;
  tranName: string | null;
  tranPhone: string | null;
  tranEmail: string | null;
  tranDup: string | null;
  tranMsg: string | null;
  tranWorkCon: string | null;
  tranCatUse: boolean;
  tranCalc: string | null;
  tranUpro: string | null;
  tranField: string | null;
  tranUnfield: string | null;
  tranCoin: string | null;
  /** 지급 방법 (how): 계좌이체 / Paypal / free text. Free text, no FK -- see db/001's comment. */
  tranGive: string | null;
  /**
   * 지급기준 (when): a sys_code code of domain GIVE -- 2주(국내) / 1달(해외거주). Added by db/005 and
   * NOT legacy, so every migrated row is null. Distinct from tranGive, which is the channel.
   */
  tranGiveBasis: string | null;
  /** A string, not a number: the legacy column may hold a rate (3.3) or a classification code. */
  tranIctax: string | null;
  tranBank: string | null;
  tranAcc: string | null;
  tranPaypal: string | null;
  tranRegDay: string | null;
  active: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  /** 단가표(translator_rate)의 언어쌍 — `출발>도착` 을 쉼표로 이은 코드. PO 의 번역가 추천에 보인다. */
  tranLangs: string | null;
  /**
   * CAT 가중치 일곱 구간 (레거시 TRAN_CAT_0..6, db/054). `CAT_BANDS` 순서 그대로다:
   * 반복 / 100% / 95% / 85% / 75% / 50% / 일치없음.
   *
   * 행이 없으면 `null` 이고, 그건 "0 일곱 개" 와 다르다 — 0 일곱 개는 "전부 공짜로 한다" 는
   * 뜻이 되어 버린다. null 은 "정해 둔 것이 없으니 화면의 기본값을 쓰라" 는 뜻이다.
   */
  catWeights: number[] | null;
};

/**
 * The seven CAT weights, or null when this translator has no row in `translator_cat_tool`.
 *
 * `pg` hands back a `numeric[]` as an array of STRINGS - numeric is arbitrary precision and has no
 * lossless JS counterpart, so the driver refuses to guess. These are percentages between 0 and 100
 * with two decimals, which `Number` represents exactly, so the conversion is safe here and is done
 * here rather than in the browser: the console treats weights as numbers and a silent string would
 * turn its arithmetic into concatenation.
 *
 * Null rather than seven zeroes when there is no row. Seven zeroes is a real and very different
 * answer - it means every band is paid nothing.
 */
function readCatWeights(row: SqlRow): number[] | null {
  const raw = row["cat_weights"];
  if (!Array.isArray(raw)) return null;
  const nums = raw.map((v) => Number(v));
  return nums.length === 7 && nums.every((n) => Number.isFinite(n)) ? nums : null;
}

const translatorColumns = (q: string): string => `
  ${q}.id            AS translator_id,
  ${q}.tran_code     AS tran_code,
  ${q}.tran_name     AS tran_name,
  ${q}.tran_phone    AS tran_phone,
  ${q}.tran_email    AS tran_email,
  ${q}.tran_dup      AS tran_dup,
  ${q}.tran_msg      AS tran_msg,
  ${q}.tran_work_con AS tran_work_con,
  ${q}.tran_cat_use  AS tran_cat_use,
  ${q}.tran_calc     AS tran_calc,
  ${q}.tran_upro     AS tran_upro,
  ${q}.tran_field    AS tran_field,
  ${q}.tran_unfield  AS tran_unfield,
  ${q}.tran_coin     AS tran_coin,
  ${q}.tran_give     AS tran_give,
  ${q}.tran_give_basis AS tran_give_basis,
  ${q}.tran_ictax    AS tran_ictax,
  ${q}.tran_bank     AS tran_bank,
  ${q}.tran_acc      AS tran_acc,
  ${q}.tran_paypal   AS tran_paypal,
  ${q}.tran_reg_day  AS tran_reg_day,
  ${q}.active        AS tran_active,
  ${q}.created_at    AS created_at,
  ${q}.updated_at    AS updated_at,
  (SELECT ARRAY[w.cat_rep, w.cat_100, w.cat_95, w.cat_85, w.cat_75, w.cat_50, w.cat_no_match]
     FROM translator_cat_tool w WHERE w.translator_id = ${q}.id) AS cat_weights,
  (SELECT string_agg(DISTINCT concat_ws('>', r.tran_la_slang, r.tran_la_elang), ',')
     FROM translator_rate r
    WHERE r.translator_id = ${q}.id AND r.active AND (r.tran_la_slang IS NOT NULL OR r.tran_la_elang IS NOT NULL)) AS tran_langs
`;

export const toTranslatorRow = (row: SqlRow): TranslatorRow => ({
  id: readId(row, "translator_id") ?? "",
  tranCode: readText(row, "tran_code") ?? "",
  tranName: readText(row, "tran_name"),
  tranPhone: readText(row, "tran_phone"),
  tranEmail: readText(row, "tran_email"),
  tranDup: readText(row, "tran_dup"),
  tranMsg: readText(row, "tran_msg"),
  tranWorkCon: readText(row, "tran_work_con"),
  tranCatUse: readBool(row, "tran_cat_use") ?? false,
  tranCalc: readText(row, "tran_calc"),
  tranUpro: readText(row, "tran_upro"),
  tranField: readText(row, "tran_field"),
  tranUnfield: readText(row, "tran_unfield"),
  tranCoin: readText(row, "tran_coin"),
  tranGive: readText(row, "tran_give"),
  tranGiveBasis: readText(row, "tran_give_basis"),
  tranIctax: readText(row, "tran_ictax"),
  tranBank: readText(row, "tran_bank"),
  tranAcc: readText(row, "tran_acc"),
  tranPaypal: readText(row, "tran_paypal"),
  tranRegDay: readText(row, "tran_reg_day"),
  active: readBool(row, "tran_active") ?? false,
  createdAt: readText(row, "created_at"),
  updatedAt: readText(row, "updated_at"),
  tranLangs: readText(row, "tran_langs"),
  catWeights: readCatWeights(row),
});

/* -------------------------------------------------------------------------- */
/* Sorting, searching, filtering                                              */
/* -------------------------------------------------------------------------- */

export const TRANSLATOR_SORTS = {
  created: { column: "t.created_at", cast: "timestamptz" },
  name: { column: "t.tran_name" },
  code: { column: "t.tran_code" },
  /** The onboarding date. Nullable, so it sorts nulls last - see `orderByClause`. */
  registered: { column: "t.tran_reg_day", cast: "date" },
} as const satisfies Record<string, SortTarget>;

export type TranslatorSortKey = keyof typeof TRANSLATOR_SORTS;

/**
 * `tran_dup` is in here, and what it means changed under it (2026-12-18).
 *
 * The reason it was added: the column held alternate spellings and romanisations of one person, so
 * a PM searching a romanised name would find the translator registered under the Korean spelling.
 *
 * What the column actually holds now, confirmed by the team: the translator's 주민등록번호, and
 * nothing else. The console labels it that way and db/048 records it on the column itself. So this
 * entry no longer matches a romanised name - it runs LIKE over a resident registration number, and
 * a search for a birthdate prefix lists everyone born that day.
 *
 * Kept deliberately for now (팀장님 2026-12-18 chose to change the label only), NOT because it is
 * still right. Removing the line is the whole change if that decision is revisited; db/048's
 * header lists this alongside the list-screen display and the plaintext storage.
 */
const TRANSLATOR_SEARCH_COLUMNS = [
  "t.tran_name",
  "t.tran_dup",
  "t.tran_code",
  "t.tran_email",
  "t.tran_phone",
];

/**
 * The low-cardinality facets the translator search screen offers.
 *
 * All five are `sys_code` values, so all five are text. See `filterClause` in NeotmsQuery for why
 * they come from an allow-list and why an empty value is no filter at all.
 */
const TRANSLATOR_FILTERS = {
  field: { column: "t.tran_field", kind: "text" },
  unfield: { column: "t.tran_unfield", kind: "text" },
  upro: { column: "t.tran_upro", kind: "text" },
  workCon: { column: "t.tran_work_con", kind: "text" },
  coin: { column: "t.tran_coin", kind: "text" },
} as const satisfies Record<string, FilterSpec>;

export type TranslatorFacets = Partial<Record<keyof typeof TRANSLATOR_FILTERS, string>>;

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * One page of translators.
 *
 * Like the customer master, this is reference data with no row-level scope: a PM cannot assign work
 * to a translator they cannot see. What a translator's row does NOT contain is the commercially
 * sensitive part - the rates are in `translator_rate` and the amounts paid are on the POs, both of
 * which are reached through their own menus.
 *
 * `activeOnly` defaults to true at the call site, because the overwhelmingly common reason to open
 * this list is to assign work, and a departed translator is not a candidate. The inactive ones are
 * still reachable, because a PM looking at a two-year-old PO needs to see who did it.
 */
export const TranslatorListOps: (
  query: ListQuery<TranslatorSortKey>,
  facets: TranslatorFacets,
  activeOnly: boolean,
) => SqlOps<SqlRow[]> = (query, facets, activeOnly) => {
  const where = mergeClauses(
    cursorClause(query, "t.id"),
    searchClause(TRANSLATOR_SEARCH_COLUMNS, query.search),
    filterClause(TRANSLATOR_FILTERS, facets),
    activeOnly ? { fragment: "AND t.active = true", parameters: [] } : EMPTY_CLAUSE,
  );
  const limit = limitClause(query);
  return {
    sql: `
      SELECT ${translatorColumns("t")}
        FROM translator t
       WHERE t.deleted = false
      ${where.fragment}
      ${orderByClause(query, "t.id")}
      ${limit.fragment}
    `,
    parameters: [...where.parameters, ...limit.parameters],
    mapper: (rows) => rows,
  };
};

export const TranslatorGetOps: (id: string) => SqlOps<TranslatorRow | null> = (id) => ({
  sql: `
    SELECT ${translatorColumns("t")}
      FROM translator t
     WHERE t.id = :id
       AND t.deleted = false
     LIMIT 1
  `,
  parameters: [param("id", id, "id")],
  mapper: (rows) => (rows.length > 0 ? toTranslatorRow(rows[0]!) : null),
});

/**
 * The translator's name, for the denormalised copy a PO carries.
 *
 * `purchase_order.po_tran_name` is a maintained copy, and it is one of the most-searched columns in
 * the system. Read here rather than accepted from the request, so the name on a PO cannot disagree
 * with the translator it was issued to. Doubles as the existence check.
 */
export const TranslatorNameOps: (id: string) => SqlOps<string | null> = (id) => ({
  sql: `
    SELECT t.tran_name AS tran_name
      FROM translator t
     WHERE t.id = :id
       AND t.deleted = false
     LIMIT 1
  `,
  parameters: [param("id", id, "id")],
  mapper: (rows) => (rows.length > 0 ? (readText(rows[0]!, "tran_name") ?? "") : null),
});

/** How many live POs reference this translator. Asked before a delete, for the 409 message. */
export const TranslatorLivePoCountOps: (id: string) => SqlOps<number> = (id) => ({
  sql: `
    SELECT count(*) AS po_count
      FROM purchase_order po
     WHERE po.translator_id = :id
       AND po.deleted = false
  `,
  parameters: [param("id", id, "id")],
  mapper: (rows) => Number(rows[0]?.["po_count"] ?? 0),
});

/* -------------------------------------------------------------------------- */
/* Writes                                                                     */
/* -------------------------------------------------------------------------- */

const TRANSLATOR_FIELDS: readonly FieldSpec<TranslatorUpdate>[] = [
  { column: "tran_name", kind: "text", read: (i) => i.tranName },
  { column: "tran_phone", kind: "text", read: (i) => i.tranPhone },
  { column: "tran_email", kind: "text", read: (i) => i.tranEmail },
  { column: "tran_dup", kind: "text", read: (i) => i.tranDup },
  { column: "tran_msg", kind: "text", read: (i) => i.tranMsg },
  { column: "tran_work_con", kind: "text", read: (i) => i.tranWorkCon },
  { column: "tran_cat_use", kind: "bool", read: (i) => i.tranCatUse },
  { column: "tran_calc", kind: "text", read: (i) => i.tranCalc },
  { column: "tran_upro", kind: "text", read: (i) => i.tranUpro },
  { column: "tran_field", kind: "text", read: (i) => i.tranField },
  { column: "tran_unfield", kind: "text", read: (i) => i.tranUnfield },
  { column: "tran_coin", kind: "text", read: (i) => i.tranCoin },
  { column: "tran_give", kind: "text", read: (i) => i.tranGive },
  { column: "tran_give_basis", kind: "text", read: (i) => i.tranGiveBasis },
  { column: "tran_ictax", kind: "text", read: (i) => i.tranIctax },
  { column: "tran_bank", kind: "text", read: (i) => i.tranBank },
  { column: "tran_acc", kind: "text", read: (i) => i.tranAcc },
  { column: "tran_paypal", kind: "text", read: (i) => i.tranPaypal },
  { column: "tran_reg_day", kind: "date", read: (i) => i.tranRegDay },
  { column: "active", kind: "bool", read: (i) => i.active },
];

/**
 * Write one translator's CAT weights.
 *
 * An upsert, because the row may or may not exist and the caller has no cheap way to know - a
 * translator registered before anyone filled the weights in has none, and the same save that first
 * supplies them must create it. The same reasoning as the job/PO detail tables in db/011.
 *
 * Called only when `catWeights` was actually supplied. A save that does not mention them leaves the
 * stored row alone, which is what makes editing a phone number safe.
 */
export const TranslatorCatWeightsUpsertOps: (
  translatorId: string,
  weights: readonly number[],
) => SqlOps<string | null> = (translatorId, weights) => ({
  sql: `
    INSERT INTO translator_cat_tool (
      translator_id, cat_rep, cat_100, cat_95, cat_85, cat_75, cat_50, cat_no_match, updated_at
    ) VALUES (
      :translator_id, :w0, :w1, :w2, :w3, :w4, :w5, :w6, now()
    )
    ON CONFLICT (translator_id) DO UPDATE
       SET cat_rep      = EXCLUDED.cat_rep,
           cat_100      = EXCLUDED.cat_100,
           cat_95       = EXCLUDED.cat_95,
           cat_85       = EXCLUDED.cat_85,
           cat_75       = EXCLUDED.cat_75,
           cat_50       = EXCLUDED.cat_50,
           cat_no_match = EXCLUDED.cat_no_match,
           updated_at   = now()
    RETURNING id
  `,
  parameters: [
    param("translator_id", translatorId, "id"),
    /*
     * Sent as text and cast by the column's own numeric type. `param`'s "money" kind is the one
     * that exists for "a number that must not go through a float", which is what numeric(5,2) is.
     */
    ...weights.map((w, i) => param(`w${String(i)}`, String(w), "money")),
  ],
  mapper: (rows) => (rows[0] ? (readId(rows[0], "id") ?? null) : null),
});

/* -------------------------------------------------------------------------- */
/* Rate card (translator_rate, legacy TRANTB_LANG)                            */
/* -------------------------------------------------------------------------- */

export type TranslatorRateRow = {
  id: string;
  tranLaSeq: string;
  workCode: string | null;
  slang: string | null;
  elang: string | null;
  unit: string | null;
  coinCode: string | null;
  /** A string, not a number. numeric(18,2) is money and must not travel through a float. */
  cost: string | null;
};

export const toTranslatorRateRow = (row: SqlRow): TranslatorRateRow => ({
  id: readId(row, "id") ?? "",
  tranLaSeq: readText(row, "tran_la_seq") ?? "",
  workCode: readText(row, "work_code"),
  slang: readText(row, "tran_la_slang"),
  elang: readText(row, "tran_la_elang"),
  unit: readText(row, "tran_la_unit"),
  coinCode: readText(row, "tran_la_coin"),
  cost: readText(row, "tran_la_cost"),
});

/**
 * One translator's live rate card.
 *
 * Retired lines are left out. They are kept as rows (see the sync below) so the journal and the
 * history survive, but a form that showed them would offer somebody a rate that no longer applies.
 */
export const TranslatorRatesOps: (translatorId: string) => SqlOps<TranslatorRateRow[]> = (
  translatorId,
) => ({
  sql: `
    SELECT id, tran_la_seq, work_code, tran_la_slang, tran_la_elang,
           tran_la_unit, tran_la_coin, tran_la_cost
      FROM translator_rate
     WHERE translator_id = :translator_id AND active
     ORDER BY CASE WHEN tran_la_seq ~ '^[0-9]{1,15}$' THEN tran_la_seq::bigint END, id
  `,
  parameters: [param("translator_id", translatorId, "id")],
  mapper: (rows) => rows.map(toTranslatorRateRow),
});

/**
 * The agreed rate for one (language pair, work type) off a translator's rate card - what a new PO
 * should be priced at (2026-12-20). Null when the card has no line for it.
 *
 * This is the FIRST source the PO form asks. Before this existed the form asked `LastPoPriceOps`
 * only, which answers "what this translator was paid last time", and that is a different question:
 * the last PO is evidence of history, the rate card is the agreement. When they disagree the
 * agreement is right, and the card was silently losing.
 *
 * ## Which line wins
 *
 * The language pair must match exactly, NULL included - `IS NOT DISTINCT FROM`, so a PO with no
 * languages matches only a line with no languages. Position in the seven-band CAT table is not
 * involved here; this is the unit price, one number.
 *
 * The work type is looser on purpose. A card line with no 작업구분 is the translator's rate for that
 * pair whatever the work is, which is how the legacy screen was filled in - most lines have a work
 * type, some do not. So a line matches when its work type is the one asked for OR it has none, and
 * the ORDER BY puts the exact match first. Asking with NO work type is the mirror of that: every
 * line for the pair matches and the one with no work type is preferred, because a question with no
 * work type is best answered by the rate that does not depend on one. `r.id DESC` breaks the
 * remaining ties - the most recently entered line is the most recently agreed.
 *
 * Verified against a throwaway Postgres on 2026-12-20, seven cases: exact beats any-work, an
 * unlisted work type falls to the any-work line, a priced line of another pair is never borrowed,
 * a retired line and a priceless line both stay silent, and a PO with no languages matches only a
 * line with no languages.
 *
 * `tran_la_cost IS NOT NULL` because a line can be entered for the pair alone, with the price still
 * to be agreed. Such a line must not answer "the rate is nothing"; it must not answer at all, so
 * the last PO can.
 *
 * Retired lines (`active = false`) are out, same as everywhere else - see `TranslatorRatesOps`.
 */
export const TranslatorRateMatchOps = (
  translatorId: string,
  slang: string | null,
  elang: string | null,
  workCode: string | null,
): SqlOps<{ price: string; unit: string | null; coin: string | null } | null> => ({
  sql: `
    SELECT r.tran_la_cost, r.tran_la_unit, r.tran_la_coin
      FROM translator_rate r
     WHERE r.translator_id = :translator_id
       AND r.active
       AND r.tran_la_cost IS NOT NULL
       AND r.tran_la_slang IS NOT DISTINCT FROM :slang
       AND r.tran_la_elang IS NOT DISTINCT FROM :elang
       AND (CAST(:work_code AS text) IS NULL
            OR r.work_code IS NOT DISTINCT FROM :work_code
            OR r.work_code IS NULL)
     ORDER BY (r.work_code IS NOT DISTINCT FROM CAST(:work_code AS text)) DESC, r.id DESC
     LIMIT 1
  `,
  parameters: [
    param("translator_id", translatorId, "id"),
    param("slang", slang, "text"),
    param("elang", elang, "text"),
    param("work_code", workCode, "text"),
  ],
  mapper: (rows) => {
    const row = rows[0];
    if (!row) return null;
    const price = readText(row, "tran_la_cost");
    return price === null ? null : { price, unit: readText(row, "tran_la_unit"), coin: readText(row, "tran_la_coin") };
  },
});

/**
 * Replace a translator's rate card with the lines the form submitted.
 *
 * Modelled on `CustomerContactsSyncOps` - the same shape of problem (a parent plus a child list
 * that the user adds to and removes from in one dialog) and so deliberately the same solution. One
 * statement, so the whole card moves or none of it does, and every CTE below reads the SAME
 * pre-statement snapshot, which is what makes the before-image and the sequence ceiling correct.
 *
 * **Removal retires the line, it does not delete it.** `active = false`, matching the customer
 * contacts and the legacy STATE flag. A rate is the evidence for what a past PO paid; deleting the
 * row would leave those POs explained by nothing. `tran_langs` on the translator row already
 * filters on `active`, so a retired pair stops being advertised immediately.
 *
 * **The journal keeps before-images, not after-images.** `translator_rate_log` has no column
 * saying what kind of change happened, so a log of new values could not be told apart from the live
 * row. Writing the OLD values gives the table one clear meaning: everything in it is a rate that
 * is no longer in force. An insert writes nothing - the row's own `created_at` is that record.
 *
 * Unchanged lines are not journalled. Opening a translator, fixing a phone number and saving must
 * not append a copy of the whole rate card.
 */
export const TranslatorRatesSyncOps: (
  translatorId: string,
  rates: readonly TranslatorRateInput[],
  ctx: WriteContext,
) => SqlOps<number> = (translatorId, rates, ctx) => ({
  sql: `
    WITH input AS (
      SELECT x.id, x.work_code, x.slang, x.elang, x.unit, x.coin,
             /* Cost arrives as text and is cast here: JSON numbers are doubles, and this is money. */
             nullif(x.cost, '')::numeric AS cost, x.ord
        FROM jsonb_to_recordset(:rates) AS x(
               id bigint, work_code text, slang text, elang text,
               unit text, coin text, cost text, ord int)
    ),
    changing AS (
      SELECT r.*
        FROM translator_rate r
        LEFT JOIN input i ON i.id = r.id
       WHERE r.translator_id = :translator_id
         AND r.active
         AND (
           i.id IS NULL
           OR (i.work_code, i.slang, i.elang, i.unit, i.coin, i.cost)
              IS DISTINCT FROM
              (r.work_code, r.tran_la_slang, r.tran_la_elang, r.tran_la_unit,
               r.tran_la_coin, r.tran_la_cost)
         )
    ),
    journalled AS (
      INSERT INTO translator_rate_log (
        tran_la_seq, tran_code, work_code, tran_la_slang, tran_la_elang,
        tran_la_unit, tran_la_coin, tran_la_cost, created_by, created_ip
      )
      SELECT c.tran_la_seq, t.tran_code, c.work_code, c.tran_la_slang, c.tran_la_elang,
             c.tran_la_unit, c.tran_la_coin, c.tran_la_cost, :created_by, :created_ip::inet
        FROM changing c
        JOIN translator t ON t.id = c.translator_id
      RETURNING id
    ),
    gone AS (
      UPDATE translator_rate r
         SET active = false, updated_at = now()
       WHERE r.translator_id = :translator_id
         AND r.active
         AND r.id NOT IN (SELECT i.id FROM input i WHERE i.id IS NOT NULL)
      RETURNING r.id
    ),
    edited AS (
      UPDATE translator_rate r
         SET work_code = i.work_code, tran_la_slang = i.slang, tran_la_elang = i.elang,
             tran_la_unit = i.unit, tran_la_coin = i.coin, tran_la_cost = i.cost,
             active = true, updated_at = now()
        FROM input i
       WHERE r.id = i.id
         AND r.translator_id = :translator_id
      RETURNING r.id
    ),
    base AS (
      SELECT COALESCE(
               max(CASE WHEN r.tran_la_seq ~ '^[0-9]{1,15}$' THEN r.tran_la_seq::bigint END), 0
             ) AS top
        FROM translator_rate r
       WHERE r.translator_id = :translator_id
    ),
    added AS (
      INSERT INTO translator_rate (
        translator_id, tran_la_seq, work_code, tran_la_slang, tran_la_elang,
        tran_la_unit, tran_la_coin, tran_la_cost, created_by, created_ip
      )
      SELECT :translator_id, (b.top + row_number() OVER (ORDER BY i.ord))::text,
             i.work_code, i.slang, i.elang, i.unit, i.coin, i.cost,
             :created_by, :created_ip::inet
        FROM input i CROSS JOIN base b
       WHERE i.id IS NULL
      RETURNING id
    )
    SELECT (SELECT count(*) FROM gone)
         + (SELECT count(*) FROM edited)
         + (SELECT count(*) FROM added) AS touched
  `,
  parameters: [
    param("translator_id", translatorId, "id"),
    param(
      "rates",
      rates.map((r, ord) => ({
        id: r.id ?? null,
        work_code: r.workCode ?? null,
        slang: r.slang ?? null,
        elang: r.elang ?? null,
        unit: r.unit ?? null,
        coin: r.coinCode ?? null,
        cost: r.cost ?? null,
        ord,
      })),
      "json",
    ),
    param("created_by", ctx.actor, "text"),
    param("created_ip", ctx.ip, "text"),
  ],
  mapper: (rows) => Number(rows[0]?.["touched"] ?? 0),
});

export const TranslatorCreateOps: (
  input: TranslatorCreate,
  ctx: WriteContext,
) => SqlOps<TranslatorRow | null> = (input, ctx) => {
  const fields = insertFragments(TRANSLATOR_FIELDS, input);
  return {
    sql: `
      INSERT INTO translator (
        tran_code, ${fields.columns.join(", ")}, created_by, created_ip
      ) VALUES (
        ${codeExpression(TRANSLATOR_CODE)}, ${fields.placeholders.join(", ")},
        :created_by, :created_ip
      )
      RETURNING ${translatorColumns("translator")}
    `,
    parameters: [
      ...fields.parameters,
      param("created_by", ctx.actor, "text"),
      param("created_ip", ctx.ip, "text"),
    ],
    mapper: (rows) => (rows.length > 0 ? toTranslatorRow(rows[0]!) : null),
  };
};

export const TranslatorUpdateOps: (
  id: string,
  input: TranslatorUpdate,
  ctx: WriteContext,
) => SqlOps<TranslatorRow | null> = (id, input, ctx) => {
  const fields = updateFragments(TRANSLATOR_FIELDS, input);
  return {
    sql: `
      UPDATE translator
         SET ${setAssignments([fields.fragment], "updated_at = now()", "created_by = :created_by")}
       WHERE id = :id
         AND deleted = false
      RETURNING ${translatorColumns("translator")}
    `,
    parameters: [
      ...fields.parameters,
      param("id", id, "id"),
      param("created_by", ctx.actor, "text"),
    ],
    mapper: (rows) => (rows.length > 0 ? toTranslatorRow(rows[0]!) : null),
  };
};

/**
 * Soft-delete a translator.
 *
 * Never a hard delete: every PO ever issued to this person references the row, and
 * `ON DELETE RESTRICT` on `purchase_order.translator_id` would refuse anyway. In practice a
 * translator is usually deactivated rather than deleted - `active = false` takes them out of the
 * assignment pickers while leaving the history legible, which is what "we no longer work with them"
 * actually means.
 */
export const TranslatorSoftDeleteOps: (id: string, ctx: WriteContext) => SqlOps<string | null> = (
  id,
  ctx,
) => ({
  sql: `
    UPDATE translator
       SET deleted = true, active = false, updated_at = now(), created_by = :created_by
     WHERE id = :id
       AND deleted = false
    RETURNING translator.id AS translator_id
  `,
  parameters: [param("id", id, "id"), param("created_by", ctx.actor, "text")],
  mapper: (rows) => (rows.length > 0 ? readId(rows[0]!, "translator_id") : null),
});
