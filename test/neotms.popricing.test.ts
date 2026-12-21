// SPDX-License-Identifier: MIT
//
// 단가표가 발주 단가를 정한다 — translator_rate → PO (팀장님 2026-12-20).
//
// Until now the PO form's 단가 came from ONE place: the most recent previous PO for the same
// translator, language pair and work type (`LastPoPriceOps`, 2026-11-26). The rate card got a screen
// on 2026-12-19 and priced nothing - a PM could agree a new rate, enter it, and still have the form
// quietly suggest last month's price. This file holds the order down.
//
// What is worth protecting:
//
//   1. **The agreement wins over the history.** The card is asked first; the last PO is the
//      fallback. Swapping them is invisible on screen - both produce a plausible number.
//   2. **The fallback survives.** Most cards are still empty. Dropping the last-PO path would turn
//      "suggests a price" into "suggests nothing" for almost every translator.
//   3. **A line with no price is not a price of zero.** A pair can be entered before the rate is
//      agreed. Such a line must not answer at all, so the last PO can.
//   4. **A typed price is never overwritten.** The suggestion fills an empty 단가 only, including
//      when a slow response lands after the PM has typed.
//   5. **Money stays a string.** numeric(18,2) through a JSON double loses the last digit.
//   6. **The console and the lambda do not have to ship together.** `source` is additive and the
//      console treats it as optional - the lesson from the `/translators/:id/rates` shape mismatch.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]) => readFileSync(path.join(here, "..", ...p), "utf8");
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const dbops = () =>
  read("lambdas", "neotms", "nodejs", "neotms", "translators", "NeotmsTranslator.dbops.ts");
const sheetManager = () =>
  read("lambdas", "neotms", "nodejs", "neotms", "pmsheet", "NeotmsPmSheetManager.ts");
const handler = () => read("lambdas", "neotms", "nodejs", "neotms", "neotms.handler.ts");
const api = () => read("frontend", "src", "apis", "pmsheet.api.ts");
const poForm = () => read("frontend", "src", "features", "purchaseorders", "PurchaseOrderFormModal.tsx");

/** Just the SQL of the rate lookup, so a match is about the query and not about a comment. */
const matchSql = () => /TranslatorRateMatchOps[\s\S]*?\n  `,/.exec(dbops())?.[0] ?? "";

describe("the rate card is asked first, the last PO second", () => {
  test("the suggestion reads the card, and only falls through when it has no line", () => {
    /*
     * The order is the whole feature. Asserted on the source because there is no database here:
     * the rate lookup must come first, its result must short-circuit, and the last-PO query must
     * still be reachable. A reordering would leave both queries present and every test passing.
     */
    const m = strip(sheetManager());
    const suggestion = /export async function poPriceSuggestion[\s\S]*?\n}/.exec(m)?.[0] ?? "";
    expect(suggestion).not.toBe("");
    expect(suggestion).toContain("TranslatorRateMatchOps(translatorId, slang, elang, workCode)");
    expect(suggestion).toContain("LastPoPriceOps(translatorId, slang, elang, workCode)");
    expect(suggestion.indexOf("TranslatorRateMatchOps")).toBeLessThan(
      suggestion.indexOf("LastPoPriceOps"),
    );
    /* The card's answer must return, not merely be computed. */
    expect(suggestion).toContain('if (rate) return ok({ ...rate, source: "rate" as const });');
  });

  test("the two sources are told apart in the answer", () => {
    /*
     * 단가표의 단가 and 지난 발주의 단가 mean different things to a PM - one is agreed, the other is
     * what happened last time and may be exactly what they are trying to change. A single number
     * with no label cannot be checked.
     */
    const m = strip(sheetManager());
    expect(m).toContain('source: "rate" as const');
    expect(m).toContain('source: "po" as const');
    expect(strip(poForm())).toContain("setPriceSource(hit.source ?? null)");
    expect(poForm()).toContain("번역가 단가표의 단가입니다.");
    expect(poForm()).toContain("단가표에 이 언어쌍이 없어 가장 최근 발주의 단가를 넣었습니다.");
  });

  test("the fallback is still wired - it was not replaced", () => {
    /*
     * Most translators have no card yet. If this ever becomes "rate or nothing", the form silently
     * stops suggesting anything for them, which looks like the feature was never built.
     */
    expect(strip(sheetManager())).toContain("LastPoPriceOps");
    expect(strip(read("lambdas", "neotms", "nodejs", "neotms", "pmsheet", "NeotmsPmSheet.dbops.ts")))
      .toContain("export const LastPoPriceOps");
  });
});

describe("which rate line answers", () => {
  test("the language pair must match exactly, NULL included", () => {
    /*
     * `IS NOT DISTINCT FROM`, not `=`. With `=` a PO that has no languages (a non-linguistic PO)
     * matches no line and, worse, a line with no languages would match every pair.
     */
    const sql = matchSql();
    expect(sql).toContain("r.tran_la_slang IS NOT DISTINCT FROM :slang");
    expect(sql).toContain("r.tran_la_elang IS NOT DISTINCT FROM :elang");
  });

  test("a line with no 작업구분 answers for any work, but an exact match outranks it", () => {
    /*
     * The legacy screen was filled in both ways. A line without a work type is "this pair, whatever
     * the work"; it must be usable, and it must lose to a line entered for this work specifically.
     * Without the ORDER BY both match and the winner is whatever the planner returns first.
     */
    const sql = matchSql();
    expect(sql).toContain("OR r.work_code IS NULL");
    expect(sql).toContain(
      "ORDER BY (r.work_code IS NOT DISTINCT FROM CAST(:work_code AS text)) DESC",
    );
  });

  test("a line with no price does not answer", () => {
    /*
     * A pair can be entered before the rate is agreed. Answering with NULL would be read as "there
     * is a rate and it is nothing" and would also block the last-PO fallback, which is the only
     * number available in exactly that case.
     */
    expect(matchSql()).toContain("r.tran_la_cost IS NOT NULL");
  });

  test("retired lines do not answer", () => {
    /* `active = false` is how a removed line is kept for the journal - see TranslatorRatesSyncOps. */
    expect(matchSql()).toContain("r.active");
  });

  test("the price comes back as text, never a number", () => {
    /*
     * numeric(18,2) is money. Through `Number` the last digits of a large rate are not recoverable,
     * and the PO's 합계 is computed from this string by decimal arithmetic in the console.
     */
    const ops = /export const TranslatorRateMatchOps[\s\S]*?\n}\);/.exec(dbops())?.[0] ?? "";
    expect(ops).toContain('readText(row, "tran_la_cost")');
    expect(ops).not.toContain("Number(");
    expect(ops).toContain("price: string");
  });
});

describe("the PO form", () => {
  test("asks on every new PO, not only the ones opened from the sheet", () => {
    /*
     * This was `draft && !po && translator` - only the sheet's [발행]. A card that prices nothing
     * when a PM opens the PO form themselves is a card nobody will keep up to date.
     */
    expect(strip(poForm())).toContain("const priceFor = !po && translator ? translator.id : null");
  });

  test("asks with the form's own languages and work type", () => {
    /*
     * A PO opened by hand has no draft, and the PM picks the language pair inside the dialog. Asking
     * with `draft?.poSlang` would send undefined and match only the lines that have no languages.
     */
    const f = strip(poForm());
    expect(f).toContain("slang: form.poSlang");
    expect(f).toContain("elang: form.poElang");
    expect(f).toContain("workCode: form.poWorkCode");
    expect(f).toContain("[priceFor, form.poSlang, form.poElang, form.poWorkCode]");
  });

  test("never overwrites a price the PM typed", () => {
    /*
     * The guard is inside the `setForm` updater on purpose: a response that arrives after the PM
     * has typed sees the value they typed, which a check made before the await would not.
     */
    const effect = /fetchPoPriceSuggestion\(\{[\s\S]*?\n  \}, \[priceFor/.exec(strip(poForm()))?.[0] ?? "";
    expect(effect).not.toBe("");
    expect(effect).toContain("if (prev.poPrice) return prev");
    expect(effect.indexOf("if (prev.poPrice) return prev")).toBeLessThan(
      effect.indexOf("poPrice: hit.price"),
    );
  });

  test("the label is dropped the moment the PM edits the price", () => {
    /*
     * The source is set outside the `setForm` updater, so that the updater stays pure and survives
     * StrictMode calling it twice. That is only correct because editing 단가 by hand clears the
     * label - otherwise a typed price could keep standing under "번역가 단가표의 단가".
     */
    const f = strip(poForm());
    expect(f).toContain("if (key === 'poPrice') setPriceSource(null)");
    const effect = /fetchPoPriceSuggestion\(\{[\s\S]*?\n  \}, \[priceFor/.exec(f)?.[0] ?? "";
    expect(effect.indexOf("setPriceSource(hit.source ?? null)")).toBeLessThan(
      effect.indexOf("setForm((prev)"),
    );
  });

  test("an edit is never repriced", () => {
    /*
     * `!po` - a saved PO's price is a fact about that PO. Re-suggesting on open would let a rate
     * change rewrite history the moment somebody opens an old PO to fix a date.
     */
    expect(strip(poForm())).toContain("!po && translator");
  });
});

describe("console and lambda can ship apart", () => {
  test("source is optional on the console's side of the wire", () => {
    /*
     * The `/translators/:id/rates` lesson: client and server are separate TypeScript programs with
     * no shared response type, so a disagreement typechecks on both sides and only a browser finds
     * it. A console deployed ahead of the lambda gets no `source`; it must show no label, not crash
     * and not claim the wrong source.
     */
    expect(api()).toContain("source?: 'rate' | 'po'");
    expect(strip(poForm())).toContain("hit.source ?? null");
  });

  test("the route keeps its path, so neither side is forced to wait for the other", () => {
    /* Renaming /pm-sheet/last-price would make the two deploys lockstep for no behaviour gained. */
    expect(handler()).toContain('{ path: "/api/v0/pm-sheet/last-price", method: "GET"');
    expect(handler()).toContain("handler: handlePoPriceSuggestion");
    expect(api()).toContain("/api/v0/pm-sheet/last-price?");
  });

  test("the old name is gone from both sides", () => {
    /*
     * `fetchLastPoPrice` would now be a lie - the function returns the agreed rate first. A wrong
     * name is how the last shape bug got shipped, so the rename is asserted rather than optional.
     */
    expect(api()).not.toContain("fetchLastPoPrice");
    expect(poForm()).not.toContain("fetchLastPoPrice");
    expect(sheetManager()).not.toContain("export async function lastPoPrice");
  });
});

describe("the Taijia weights move into the table", () => {
  // An ETL-time data step, not schema: it is named by what it does rather than by a number,
  // because production has no translators to match until the LKTMS load has run.
  const sql = () => read("db", "etl_taijia_cat_weights.sql");

  test("it seeds exactly the weights the code had", () => {
    /*
     * 10/0/30/60/60/100/100, in band order. The whole claim of this migration is "nothing about
     * this account's pricing changes", and that is only true if these seven numbers are these seven
     * numbers in this order.
     */
    expect(sql()).toContain("SELECT g.id, 10, 0, 30, 60, 60, 100, 100, now()");
    expect(sql()).toContain(
      "(translator_id, cat_rep, cat_100, cat_95, cat_85, cat_75, cat_50, cat_no_match, updated_at)",
    );
  });

  test("it finds the row the same way the code did", () => {
    /*
     * The code matched `name.replace(/\s+/g, '').toLowerCase() === '[거래처]taijia'`. Writing a
     * translator id into the migration instead would be a guess about which row the code was
     * actually hitting; normalising the same way makes the claim checkable.
     */
    expect(sql()).toContain("regexp_replace(lower(t.tran_name), '[[:space:]]+', '', 'g') = '[거래처]taijia'");
  });

  test("weights already set in the console win", () => {
    /*
     * Somebody may already have entered this account's weights on the 번역가 등록 창 - that is a
     * deliberate decision and more current than a constant that was in the code. DO NOTHING, never
     * DO UPDATE.
     */
    expect(sql()).toContain("ON CONFLICT (translator_id) DO NOTHING");
    expect(sql()).not.toContain("DO UPDATE");
  });

  test("it does not fail when the name is not there", () => {
    /*
     * A fresh database has no Taijia, and a migration that aborts there blocks every deploy. It
     * reports instead - and says so loudly, because 0 rows on the live database means the name is
     * spelled differently and somebody has to set the weights by hand.
     */
    const s = sql();
    expect(s).not.toContain("RAISE EXCEPTION");
    expect(s).toContain("RAISE NOTICE");
    expect(s).toContain("IF matched = 0 THEN");
  });

  test("it says it must run before the console", () => {
    /*
     * Order of operations, and the one way this change can go wrong: the console no longer knows
     * the name, so if the weights are not in the table yet the account's CAT 물량 comes out 0.
     */
    expect(sql()).toContain("프런트엔드 배포보다 먼저");
  });
});
