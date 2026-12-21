// SPDX-License-Identifier: MIT
//
// 번역가별 CAT 가중치 — 레거시 TRAN_CAT_0..6 (팀장님 2026-12-18, db/054).
//
// The weights are a per-translator discount schedule: seven fuzzy-match bands, each a percentage of
// the unit price. They decide what a PO pays. So the things worth holding down are the ones that
// change money quietly:
//
//   1. **There is no house discount schedule.** Nothing configured means all zeroes (팀장님
//      2026-12-18). `[10, 0, 30, 30, 30, 30, 100]` sat in the code as a "default" for a while; it
//      was one translator's own settings, and applying it to everyone quietly priced other
//      people's POs off a schedule nobody had agreed to. Re-introducing a non-zero default is the
//      regression this file exists to catch.
//   2. **A save must not clear weights it was not asked about.** Editing a phone number goes
//      through the same endpoint.
//   3. **Order is identity.** The seven are positional; a shift moves 100%'s weight onto 95~99%.
//   4. **No translator is priced by their name.** Until 2026-12-20 one was: `[거래처] Taijia` got a
//      hard-coded schedule when nothing was stored. db/056 put those weights in the table and the
//      name match is gone, along with the name parameter - `catWeightsOf` cannot see a name. A new
//      name exception creeping back in is a regression this file catches.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";
import {
  CAT_BANDS,
  DEFAULT_CAT_WEIGHTS,
  catWeightsOf,
  catWeightsUnset,
} from "../frontend/src/features/purchaseorders/catMath.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]) => readFileSync(path.join(here, "..", ...p), "utf8");
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const form = () => read("frontend", "src", "features", "translators", "TranslatorFormModal.tsx");
const dbops = () =>
  read("lambdas", "neotms", "nodejs", "neotms", "translators", "NeotmsTranslator.dbops.ts");
const migration = () => read("db", "001_schemas.sql");
const catMath = () => read("frontend", "src", "features", "purchaseorders", "catMath.ts");

describe("catWeightsOf — the stored weights are the only weights", () => {
  test("a translator's own weights are used", () => {
    const mine = [5, 1, 2, 3, 4, 6, 99];
    expect(catWeightsOf(mine)).toEqual(mine);
  });

  test("the default is all zeroes — no house schedule is applied to anyone", () => {
    /*
     * The regression that matters. A non-zero default is not a neutral starting point: it pays
     * every unconfigured translator off a discount schedule that belongs to someone else, and it
     * does so silently, because a plausible-looking total is indistinguishable from a correct one.
     */
    expect(DEFAULT_CAT_WEIGHTS).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(catWeightsOf(null)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(catWeightsOf(undefined)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  test("explicit zeroes are kept, not treated as unset", () => {
    /*
     * `[0,0,0,0,0,0,0]` is falsy-looking in every way a careless check would test, so a
     * `.some(Boolean)` or `w || FALLBACK` would discard it. It must come back as itself - somebody
     * set those zeroes on purpose, and the value is also what 기본값 is, so a careless fallback
     * would be invisible here until a non-zero default came back.
     */
    const free = [0, 0, 0, 0, 0, 0, 0];
    expect(catWeightsOf(free)).toBe(free);
  });

  test("nothing stored returns the shared default object, so callers can detect 'unset'", () => {
    /*
     * The PO form distinguishes "this translator has weights" from "nothing is set" by identity
     * (`weights === DEFAULT_CAT_WEIGHTS`) to label the CAT table. Copying the array here would make
     * that check always false and the label always claim stored weights.
     */
    expect(catWeightsOf(null)).toBe(DEFAULT_CAT_WEIGHTS);
  });

  test("no name reaches the weights at all — the Taijia exception is gone (2026-12-20)", () => {
    /*
     * The one hard-coded account. Its weights are in translator_cat_tool now (db/056), so the code
     * must not know the name any more. Asserted three ways because each could come back alone:
     * the constant, the name match, and the parameter that made a name available to match on.
     *
     * `catWeightsOf.length === 1` is the structural half: with no name parameter there is nothing
     * for a future exception to branch on without changing every call site, which is the point.
     */
    const src = strip(catMath());
    expect(src).not.toMatch(/taijia/i);
    expect(src).not.toContain("translatorName");
    expect(catWeightsOf.length).toBe(1);
    /* And the weights themselves must not be anywhere in the console. */
    expect(strip(read("frontend", "src", "features", "purchaseorders", "PurchaseOrderFormModal.tsx")))
      .not.toMatch(/taijia/i);
  });

  test("a wrong-length array is refused rather than used short", () => {
    /*
     * Positional data: six weights would be read into the first six bands and leave 일치없음 at
     * whatever the seventh element isn't. Falling back is the safe answer.
     */
    expect(catWeightsOf([10, 0, 30])).toEqual(DEFAULT_CAT_WEIGHTS);
    expect(catWeightsOf([])).toEqual(DEFAULT_CAT_WEIGHTS);
    expect(catWeightsOf([1, 2, 3, 4, 5, 6, 7, 8])).toEqual(DEFAULT_CAT_WEIGHTS);
  });

  test("catWeightsUnset tells the PO form when to explain a zero total", () => {
    /*
     * With an all-zero default, a PO shows 물량 0 however many words are typed. Without the
     * notice driven by this, that reads as a broken form rather than as unconfigured weights.
     */
    expect(catWeightsUnset([0, 0, 0, 0, 0, 0, 0])).toBe(true);
    expect(catWeightsUnset(DEFAULT_CAT_WEIGHTS)).toBe(true);
    expect(catWeightsUnset([10, 0, 30, 60, 60, 100, 100])).toBe(false);
    expect(catWeightsUnset([0, 0, 0, 0, 0, 0, 1])).toBe(false);
  });

  test("the seven bands are in the legacy order", () => {
    /*
     * TRAN_CAT_0..6 are positional with no labels, which is how they were misread as a tool list in
     * the first place. Everything that reads or writes them agrees on this order or the weights
     * land on the wrong bands.
     */
    expect(CAT_BANDS).toEqual(["반복", "100%", "95%", "85%", "75%", "50%", "일치없음"]);
    expect(DEFAULT_CAT_WEIGHTS).toHaveLength(CAT_BANDS.length);
  });
});

describe("db/054 — the column order matches the band order", () => {
  test("the SELECT builds the array in CAT_BANDS order", () => {
    /*
     * The query assembles the array; `CAT_BANDS` names the positions. If the SELECT lists cat_95
     * before cat_100, every translator's 100% weight is read as their 95~99% weight and nothing
     * anywhere reports an error.
     */
    const order = ["cat_rep", "cat_100", "cat_95", "cat_85", "cat_75", "cat_50", "cat_no_match"];
    const sel = /ARRAY\[([^\]]*)\]/.exec(dbops())?.[1] ?? "";
    expect(sel.replace(/\s|w\./g, "").split(",")).toEqual(order);

    /* And the upsert writes them in that same order. */
    const ins = /INSERT INTO translator_cat_tool \(([\s\S]*?)\)/.exec(dbops())?.[1] ?? "";
    expect(ins.replace(/\s/g, "").split(",").slice(1, 8)).toEqual(order);
  });

  test("the table holds the seven bands and nothing the old shape had", () => {
    /*
     * db/054 rewrote this table, dropping a column on the premise that nothing had ever used it,
     * and guarded that premise with a row count that raised rather than deleting data. The squash
     * removed the guard with the migration - there is nothing to rewrite in a new database - so
     * what is asserted is the END shape: the seven bands and no survivor of the old one.
     */
    const table = /CREATE TABLE translator_cat_tool \([\s\S]*?\n\);/.exec(migration())?.[0] ?? "";
    expect(table).toBeTruthy();
    for (const c of ["cat_rep", "cat_100", "cat_95", "cat_85", "cat_75", "cat_50", "cat_no_match"]) {
      expect(table).toMatch(new RegExp(`^  ${c}\\s+\\S`, "m"));
    }
    // The column db/054 dropped. Its name is the one thing that must not come back.
    expect(table).not.toContain("tool_code");
  });

  test("the weights are range-checked in the database too", () => {
    const sql = migration();
    expect(sql).toContain("ck_translator_cat_weight_range");
    for (const c of ["cat_rep", "cat_100", "cat_95", "cat_85", "cat_75", "cat_50", "cat_no_match"]) {
      expect(sql).toContain(`${c} BETWEEN 0 AND 100`);
    }
  });

  test("one row per translator", () => {
    expect(migration()).toContain("UNIQUE (translator_id)");
  });
});

describe("the save path", () => {
  test("a save that does not mention weights leaves them alone", () => {
    /*
     * Changing a phone number uses the same endpoint. `undefined` means "not mentioned" and must
     * not become "set to zero" - the same undefined-vs-null rule the scalar columns follow.
     */
    const mgr = strip(
      read("lambdas", "neotms", "nodejs", "neotms", "translators", "NeotmsTranslatorManager.ts"),
    );
    const fn = /async function withCatWeights\([\s\S]*?\n\}/.exec(mgr)?.[0] ?? "";
    expect(fn).toBeTruthy();
    expect(fn).toContain("if (!weights) return row;");
  });

  test("the console always sends the seven boxes", () => {
    /*
     * Once the default is zero, "not mentioned" and "seven zeroes" have the same effect, so the
     * form stops trying to tell them apart and simply sends what is on screen. The manager still
     * honours `undefined` as "leave alone" for other callers (the test above).
     */
    const src = strip(form());
    expect(src).toContain("catWeights: catWeights.map((v) => readWeight(v) ?? 0)");
    expect(src).not.toContain("catWeightsDirty");
  });

  test("an empty box means 0, but a non-number means refuse", () => {
    const src = strip(form());
    /* 저장 is blocked rather than letting the database's CHECK answer for us. */
    expect(src).toContain("catWeightsBad");
    const btn = /disabled=\{[\s\S]*?catWeightsBad[\s\S]*?\}/.exec(src)?.[0] ?? "";
    expect(btn).toBeTruthy();
  });

  test("the form starts at 0 for a translator with no weights", () => {
    const src = strip(form());
    expect(src).toMatch(/String\(translator\?\.catWeights\?\.\[i\] \?\? 0\)/);
  });

  test("the console offers no button that fills in a 'default' schedule", () => {
    /*
     * There was a 기본값 넣기 button seeding 10/0/30/30/30/30/100. Those numbers were one
     * translator's settings, so the button was an invitation to copy somebody else's rates into
     * everyone - exactly the mistake that put them in the code as a default in the first place.
     */
    const widget = strip(
      read("frontend", "src", "features", "translators", "TranslatorCatWeights.tsx"),
    );
    expect(widget).not.toContain("기본값");
    expect(widget).not.toContain("DEFAULT_CAT_WEIGHTS");
    expect(widget).not.toContain("<button");
  });

  test("the schema takes exactly seven weights, each 0..100", () => {
    const sch = read("lambdas", "neotms", "nodejs", "neotms", "neotms.schemas.ts");
    const block = /catWeights: v\.optional\([\s\S]*?\n  \),/.exec(sch)?.[0] ?? "";
    expect(block).toContain("v.length(7)");
    expect(block).toContain("v.minValue(0)");
    expect(block).toContain("v.maxValue(100)");
  });
});

describe("계산방법 — the legacy A/B values", () => {
  test("the console stores A and B, not the Korean labels", () => {
    /*
     * Legacy TRAN_CALC is a radio whose values are A (절삭계산) and B (반올림계산), and the live
     * rows hold those letters. Writing Korean would leave one column holding both vocabularies.
     */
    const src = strip(form());
    expect(src).toMatch(/\{ value: 'A', label: '절삭계산' \}/);
    expect(src).toMatch(/\{ value: 'B', label: '반올림계산' \}/);
  });

  test("a value that is neither A nor B is kept, not cleared", () => {
    const src = strip(form());
    expect(src).toContain("CALC_CUSTOM");
    expect(src).toContain("계산방법 직접입력");
  });
});
