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
//   4. **The stored weights beat the name-matching fallback**, which survives only for
//      `[거래처] Taijia` - dropping it would silently reprice that account's POs.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";
import {
  CAT_BANDS,
  DEFAULT_CAT_WEIGHTS,
  TAIJIA_CAT_WEIGHTS,
  catWeightsFor,
  catWeightsUnset,
} from "../frontend/src/features/purchaseorders/catMath.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]) => readFileSync(path.join(here, "..", ...p), "utf8");
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const form = () => read("frontend", "src", "features", "translators", "TranslatorFormModal.tsx");
const dbops = () =>
  read("lambdas", "neotms", "nodejs", "neotms", "translators", "NeotmsTranslator.dbops.ts");
const migration = () => read("db", "054_translator_cat_weights.sql");

describe("catWeightsFor — stored weights win, the fallback survives", () => {
  test("a translator's own weights are used", () => {
    const mine = [5, 1, 2, 3, 4, 6, 99];
    expect(catWeightsFor("아무개", mine)).toEqual(mine);
    /* Even for the one name that has a hard-coded exception. */
    expect(catWeightsFor("[거래처] Taijia", mine)).toEqual(mine);
  });

  test("the default is all zeroes — no house schedule is applied to anyone", () => {
    /*
     * The regression that matters. A non-zero default is not a neutral starting point: it pays
     * every unconfigured translator off a discount schedule that belongs to someone else, and it
     * does so silently, because a plausible-looking total is indistinguishable from a correct one.
     */
    expect(DEFAULT_CAT_WEIGHTS).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(catWeightsFor("아무개", null)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  test("explicit zeroes beat the hard-coded name exception", () => {
    /*
     * `[0,0,0,0,0,0,0]` is falsy-looking in every way a careless check would test, so a
     * `.some(Boolean)` or `w || FALLBACK` would discard it. For Taijia that would mean the
     * hard-coded schedule overriding what somebody deliberately set to zero in the console.
     */
    const free = [0, 0, 0, 0, 0, 0, 0];
    expect(catWeightsFor("[거래처] Taijia", free)).toEqual(free);
    expect(catWeightsFor("[거래처] Taijia", null)).toEqual(TAIJIA_CAT_WEIGHTS);
  });

  test("no stored weights falls back to the name rule, which still works", () => {
    for (const stored of [null, undefined]) {
      expect(catWeightsFor("아무개", stored)).toEqual(DEFAULT_CAT_WEIGHTS);
      expect(catWeightsFor("[거래처] Taijia", stored)).toEqual(TAIJIA_CAT_WEIGHTS);
      expect(catWeightsFor("[거래처]taijia", stored)).toEqual(TAIJIA_CAT_WEIGHTS);
    }
  });

  test("catWeightsUnset tells the PO form when to explain a zero total", () => {
    /*
     * With an all-zero default, a PO shows 물량 0 however many words are typed. Without the
     * notice driven by this, that reads as a broken form rather than as unconfigured weights.
     */
    expect(catWeightsUnset([0, 0, 0, 0, 0, 0, 0])).toBe(true);
    expect(catWeightsUnset(DEFAULT_CAT_WEIGHTS)).toBe(true);
    expect(catWeightsUnset(TAIJIA_CAT_WEIGHTS)).toBe(false);
    expect(catWeightsUnset([0, 0, 0, 0, 0, 0, 1])).toBe(false);
  });

  test("a wrong-length array is refused rather than used short", () => {
    /*
     * Positional data: six weights would be read into the first six bands and leave 일치없음 at
     * whatever the seventh element isn't. Falling back is the safe answer.
     */
    expect(catWeightsFor("아무개", [10, 0, 30])).toEqual(DEFAULT_CAT_WEIGHTS);
    expect(catWeightsFor("아무개", [])).toEqual(DEFAULT_CAT_WEIGHTS);
    expect(catWeightsFor("아무개", [1, 2, 3, 4, 5, 6, 7, 8])).toEqual(DEFAULT_CAT_WEIGHTS);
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

  test("the migration refuses to run if the table it rewrites has rows", () => {
    /*
     * db/054 drops a column on the premise that nothing ever used this table. The premise is
     * checked rather than assumed, because the cost of being wrong is deleted data.
     */
    const sql = migration();
    expect(sql).toContain("SELECT count(*) INTO n FROM translator_cat_tool");
    expect(sql).toContain("RAISE EXCEPTION");
    const guardAt = sql.indexOf("RAISE EXCEPTION");
    expect(guardAt).toBeLessThan(sql.indexOf("DROP COLUMN"));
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
