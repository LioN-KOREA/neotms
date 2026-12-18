// SPDX-License-Identifier: MIT
//
// 번역가 단가표 — 언어쌍과 단가 (레거시 TRANTB_LANG / translator_rate, 팀장님 2026-12-18).
//
// A rate card is the agreement about what somebody gets paid, so the dangerous failures here are
// the quiet ones - a card that half-saves, a line that vanishes with the PO that cited it, a
// request that means "leave it alone" being read as "clear it".
//
//   1. **Absent rates and an empty array are different.** Absent = leave the card alone (a PATCH
//      of a phone number). Empty = retire every line. Collapse them and editing a phone number
//      wipes a rate card.
//   2. **The console will not send a card it has not loaded.** The fetch is separate from the
//      translator, so Save pressed early would otherwise post `rates: []` - an empty card read as
//      "retire everything".
//   3. **Removal retires, never deletes.** A past PO's price has to stay explainable.
//   4. **Translator and card move together.** One transaction, so a refused line cannot leave a
//      translator saved with the wrong rates.
//   5. **Money is a string end to end.** numeric(18,2) through a JSON double loses the last digit.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]) => readFileSync(path.join(here, "..", ...p), "utf8");
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const dbops = () =>
  read("lambdas", "neotms", "nodejs", "neotms", "translators", "NeotmsTranslator.dbops.ts");
const manager = () =>
  read("lambdas", "neotms", "nodejs", "neotms", "translators", "NeotmsTranslatorManager.ts");
const form = () => read("frontend", "src", "features", "translators", "TranslatorFormModal.tsx");
const widget = () => read("frontend", "src", "features", "translators", "TranslatorRates.tsx");

const syncSql = () => /TranslatorRatesSyncOps[\s\S]*?\n  `,/.exec(dbops())?.[0] ?? "";

describe("the card moves as one piece", () => {
  test("translator and rates are written in the same transaction, on both paths", () => {
    /*
     * The customer+contacts precedent, for the same reason: a rate line the database refuses must
     * not leave a translator created with no card, or an old card, and no way to tell.
     */
    const src = strip(manager());
    for (const fn of ["createTranslator", "updateTranslator"]) {
      const body = new RegExp(`export async function ${fn}\\([\\s\\S]*?\\n\\}`).exec(src)?.[0] ?? "";
      expect(body).toBeTruthy();
      expect(body).toContain("pgTransaction");
      expect(body).toContain("TranslatorRatesSyncOps");
      /* The sync must run inside the transaction's client, not on a fresh connection. */
      expect(body).toMatch(/TranslatorRatesSyncOps\([\s\S]{0,60}\), client\)/);
    }
  });

  test("the whole card is one statement", () => {
    /*
     * Retire + edit + insert + journal in a single CTE chain. Besides atomicity, every CTE reads
     * the same pre-statement snapshot - which is what makes the before-image genuinely "before"
     * and the sequence ceiling correct for the rows being added beside it.
     */
    const sql = syncSql();
    expect(sql).toBeTruthy();
    expect((sql.match(/\bWITH\b/g) ?? []).length).toBe(1);
    for (const cte of ["input AS", "changing AS", "journalled AS", "gone AS", "edited AS", "base AS", "added AS"]) {
      expect(sql).toContain(cte);
    }
  });

  test("a save that does not mention rates leaves the card alone", () => {
    const src = strip(manager());
    expect(src).toContain("if (input.rates) await pgExecute(TranslatorRatesSyncOps");
    expect(src).toContain("if (!made || !input.rates) return made;");
  });
});

describe("removal retires, it does not delete", () => {
  test("the sync never deletes a rate row", () => {
    /*
     * A rate is the evidence for what a past PO paid. Deleting the row leaves those POs explained
     * by nothing, and the amounts are already settled and invoiced by then.
     */
    const sql = syncSql();
    expect(sql).not.toMatch(/DELETE\s+FROM\s+translator_rate\b/i);
    expect(sql).toContain("SET active = false");
  });

  test("retiring is scoped to the translator being saved", () => {
    /*
     * Without the translator in the WHERE clause, saving one translator retires everybody's rate
     * lines - the single worst outcome available in this file.
     */
    const gone = /gone AS \([\s\S]*?RETURNING r\.id/.exec(syncSql())?.[0] ?? "";
    expect(gone).toBeTruthy();
    expect(gone).toContain("r.translator_id = :translator_id");
  });

  test("only live lines are read back, so a retired pair does not reappear", () => {
    const list = /TranslatorRatesOps[\s\S]*?\n  `,/.exec(dbops())?.[0] ?? "";
    expect(list).toContain("AND active");
  });

  test("editing is scoped to the translator too", () => {
    const edited = /edited AS \([\s\S]*?RETURNING r\.id/.exec(syncSql())?.[0] ?? "";
    expect(edited).toContain("r.translator_id = :translator_id");
  });
});

describe("the journal", () => {
  test("records the values that are being replaced, not the new ones", () => {
    /*
     * translator_rate_log has no column saying what kind of change happened, so after-images would
     * be indistinguishable from the live row. Before-images give the table one meaning: everything
     * in it is a rate that is no longer in force.
     */
    const changing = /changing AS \([\s\S]*?\n    \),/.exec(syncSql())?.[0] ?? "";
    expect(changing).toBeTruthy();
    /* Read from the rate table, not from the incoming values. */
    expect(changing).toContain("FROM translator_rate r");
    expect(changing).toContain("IS DISTINCT FROM");

    const journal = /journalled AS \([\s\S]*?RETURNING id/.exec(syncSql())?.[0] ?? "";
    expect(journal).toContain("FROM changing c");
    /* tran_code is a snapshot, per the table's own comment - so it is joined, not passed in. */
    expect(journal).toContain("JOIN translator t ON t.id = c.translator_id");
  });

  test("an unchanged line is not journalled", () => {
    /*
     * Opening a translator, fixing a phone number and saving sends the card back unchanged. If
     * that appended a copy of every line, the journal would fill with noise and stop being
     * readable as a history of actual rate changes.
     */
    const changing = /changing AS \([\s\S]*?\n    \),/.exec(syncSql())?.[0] ?? "";
    expect(changing).toMatch(/i\.id IS NULL\s*\n\s*OR \(i\.work_code/);
  });
});

describe("money and sequence", () => {
  test("the cost travels as text and is cast by the database", () => {
    /*
     * numeric(18,2) is money. jsonb numbers are IEEE doubles, so a cost that round-trips through
     * one can come back a cent short - silently, and on the number somebody gets paid.
     */
    const sql = syncSql();
    expect(sql).toContain("cost text");
    expect(sql).toContain("nullif(x.cost, '')::numeric AS cost");
    expect(strip(dbops())).toContain("cost: readText(row, \"tran_la_cost\")");
  });

  test("a new line's seq continues from the translator's highest, ignoring non-numeric ones", () => {
    /*
     * tran_la_seq is legacy text and the UNIQUE constraint is (translator_id, tran_la_seq), so a
     * repeated value is a constraint violation on save. Legacy rows may hold non-numeric values.
     */
    const base = /base AS \([\s\S]*?\n    \),/.exec(syncSql())?.[0] ?? "";
    expect(base).toContain("tran_la_seq ~ '^[0-9]{1,15}$'");
    expect(base).toContain("COALESCE(");
    const added = /added AS \([\s\S]*?RETURNING id/.exec(syncSql())?.[0] ?? "";
    expect(added).toContain("(b.top + row_number() OVER (ORDER BY i.ord))::text");
    expect(added).toContain("WHERE i.id IS NULL");
  });
});

describe("the response shape the console actually reads", () => {
  /*
   * This is the bug that shipped. `listTranslatorRates` returned the bare array while the console
   * read `.items`, so `undefined.map` threw and took the whole translator dialog down - and it
   * threw only in a browser, because a bare array is perfectly good JSON and every typecheck and
   * test here passed. Client and server are separate TypeScript programs with no shared type for
   * a response body, so nothing but a test can hold the two ends together.
   */
  const SERVER = "lambdas/neotms/nodejs/neotms";
  const pairs = [
    { fn: "listTranslatorRates", file: `${SERVER}/translators/NeotmsTranslatorManager.ts`, client: "fetchTranslatorRates" },
    { fn: "listTranslatorFiles", file: `${SERVER}/translators/NeotmsTranslatorFiles.ts`, client: "fetchTranslatorFiles" },
  ];

  test.each(pairs)("$fn and $client agree on { items }", ({ fn, file, client }) => {
    const server = read(...file.split("/"));
    const decl = new RegExp(`export async function ${fn}\\([\\s\\S]*?\\n\\}`).exec(server)?.[0] ?? "";
    expect(decl).toBeTruthy();

    /* The declared return type is an object with items, not a bare array. */
    expect(decl).toMatch(new RegExp(`ResponseData<\\{ items: \\w+\\[\\] \\} \\| string>`));
    /* And the value actually returned is wrapped, with a fallback for a missing result. */
    expect(decl).toMatch(/ok\(\{ items: \w+ \?\? \[\] \}\)/);

    const api = read("frontend", "src", "apis", "neotms.api.ts");
    const call = new RegExp(`export const ${client} =[\\s\\S]*?\\)\\n`).exec(api)?.[0] ?? "";
    expect(call).toBeTruthy();
    expect(call).toMatch(/neotmsApi<\{ items: \w+\[\] \}>/);
  });

  test("a load failure cannot leave the form thinking it loaded an empty card", () => {
    /*
     * Ordering, and it is not cosmetic. `ratesLoaded` is what stops 저장 from posting an empty
     * card, and an empty card means "retire every line". Set it before building the rows and any
     * throw in between arms exactly the state the guard exists to prevent.
     */
    const src = strip(form());
    const effect = /if \(ratesLoaded\.current \|\| !rateQuery\.data\) return[\s\S]*?\}, \[rateQuery\.data\]\)/.exec(src)?.[0] ?? "";
    expect(effect).toBeTruthy();
    expect(effect.indexOf("const next =")).toBeLessThan(effect.indexOf("ratesLoaded.current = true"));
    /* And a missing `items` degrades to an empty table rather than a crashed dialog. */
    expect(effect).toContain("(rateQuery.data.items ?? [])");
  });
});

describe("the console", () => {
  test("will not send a card it has not loaded yet", () => {
    /*
     * The highest-consequence line in the form. The card is fetched separately, so between opening
     * an existing translator and the fetch landing, `rates` is []. Sending that means "retire every
     * line" - a rate card deleted by pressing Save too quickly.
     */
    const src = strip(form());
    expect(src).toMatch(/translator\?\.id && !ratesLoaded\.current[\s\S]{0,40}\?\s*\{\}/);
  });

  test("the fetched card is applied once, so typing is not overwritten", () => {
    const src = strip(form());
    expect(src).toContain("if (ratesLoaded.current || !rateQuery.data) return");
  });

  test("a blank line added and abandoned is not saved", () => {
    const src = strip(form());
    expect(src).toContain("rates.filter(rateHasContent)");
    const fn = /export const rateHasContent[\s\S]*?\n\n/.exec(widget())?.[0] ?? "";
    /* But a half-filled line IS saved - legacy has them, and refusing would make them unsavable. */
    expect(fn).toMatch(/r\.workCode \|\| r\.slang \|\| r\.elang \|\| r\.unit \|\| r\.cost\.trim\(\)/);
  });

  test("an existing line keeps its id, a new one sends none", () => {
    /*
     * The id is what tells the server "edit this row" rather than "add one". Sending a blank id
     * for a new line would make it an edit of nothing; dropping it from an existing line would
     * retire that line and insert a duplicate.
     */
    const src = strip(form());
    expect(src).toContain("...(r.id ? { id: r.id } : {})");
  });

  test("reading a card needs no more permission than reading the translator", () => {
    const line = read("lambdas", "neotms", "nodejs", "neotms", "neotms.handler.ts")
      .split("\n")
      .find((l) => l.includes("/rates") && l.includes("method:"));
    expect(line).toBeTruthy();
    expect(line).toContain('method: "GET"');
    expect(line).toContain("NEOTMS_PERMISSION_TRANSLATOR_READ");
    /* There is no write route: the card is saved with the translator, in its transaction. */
    const all = read("lambdas", "neotms", "nodejs", "neotms", "neotms.handler.ts")
      .split("\n")
      .filter((l) => l.includes("/rates") && l.includes("method:"));
    expect(all).toHaveLength(1);
  });
});
