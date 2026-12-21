// SPDX-License-Identifier: MIT
//
// 인보이스 발행 from PO 승인·정산 (팀장님 2026-12-16) — two new ways to issue a translator invoice
// out of a selection of POs, and one shared rule for who may be on one.
//
// This is a document that says how much money a translator is owed, built from a selection somebody
// made in a table. Four ways to get that wrong look like success:
//
//   1. **Billing the wrong person.** An invoice is one translator's. A selection is not.
//   2. **Billing a PO twice.** A PO already on an invoice must never reach a second one - the
//      translator would be paid once and invoiced twice, and the second document looks valid.
//   3. **A total that is not a total.** Summing KRW and USD gives a number with no unit, and
//      summing only the rows that HAVE an amount gives one that is short by the rest.
//   4. **Invoicing a payment that failed.** 정산 + 발행 settles first; a PO whose settlement was
//      refused must not appear on the invoice that says it was paid.
//
// All of it runs: `splitForInvoice` is pure, which is why the rule lives in a module of its own
// rather than inside the view.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";

import {
  describeSkipped,
  splitForInvoice,
} from "../frontend/src/features/payment/poInvoiceGroups";
import { runSequential } from "../frontend/src/shared/utils/bulk";

const here = path.dirname(fileURLToPath(import.meta.url));
const client = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "frontend", "src", ...segments), "utf8");
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

/** Only the fields the splitter reads; the rest of a PO row is irrelevant here. */
const po = (over: Record<string, unknown> = {}) =>
  ({
    id: "po-1",
    translatorId: "t-1",
    poTranName: "김번역",
    poApproved: true,
    invoiceTranslatorId: null,
    poCoinCode: "KRW",
    poPriceSum: "100000",
    ...over,
  }) as never;

describe("인보이스 발행 — splitting a selection", () => {
  test("one invoice per translator, named and ordered", () => {
    /*
     * The decision this module exists for. A selection spanning three translators is three
     * documents, not one - `invoice_translator` bills one person - and the order is the
     * translators' names so that the same selection always produces the same sequence of dialogs
     * and the same summary line.
     */
    const { groups } = splitForInvoice([
      po({ id: "a", translatorId: "t-2", poTranName: "박번역" }),
      po({ id: "b", translatorId: "t-1", poTranName: "김번역" }),
      po({ id: "c", translatorId: "t-2", poTranName: "박번역" }),
    ]);
    expect(groups.map((g) => g.translatorName)).toEqual(["김번역", "박번역"]);
    expect(groups.map((g) => g.rows.length)).toEqual([1, 2]);
    expect(groups[1]!.rows.map((r) => (r as { id: string }).id)).toEqual(["a", "c"]);
  });

  test("a PO already on an invoice is never put on a second one", () => {
    /*
     * The one that would be invisible. The server refuses it too (`PoInvoiceAssignOps`), but the
     * server's refusal is all-or-nothing: one already-invoiced PO in the selection would fail the
     * WHOLE invoice, and the message does not say which PO - deliberately, since naming it would
     * disclose a PO the caller may not own. Filtering here is what makes the ordinary case - "I
     * selected the month, two of them are already billed" - work at all.
     */
    const { groups, skipped } = splitForInvoice([
      po({ id: "a" }),
      po({ id: "b", invoiceTranslatorId: "inv-9" }),
    ]);
    /* 팀장님 2026-12-21 (db/004): 이미 인보이스가 있는 PO 도 다시 담는다 — 같은 PO 를 여러 인보이스에 넣을 수 있다. */
    expect(skipped.alreadyInvoiced).toBe(0);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rows.map((r) => (r as { id: string }).id)).toEqual(["a", "b"]);
  });

  test("a PO with no translator, or not yet approved, is left out", () => {
    const { groups, skipped } = splitForInvoice([
      po({ id: "a" }),
      /* 이름도 비운다 — 이름만 남은 행은 아래 'unlinked' 테스트가 따로 본다. */
      po({ id: "b", translatorId: null, poTranName: null }),
      po({ id: "c", poApproved: false }),
      po({ id: "d", poApproved: false }),
    ]);
    expect(skipped).toEqual({
      noTranslator: 1,
      unlinkedTranslator: 0,
      notInvoiceable: 2,
      alreadyInvoiced: 0,
    });
    expect(groups).toHaveLength(1);
    expect(describeSkipped(skipped)).toContain("번역가가 없는 1건");
    expect(describeSkipped(skipped)).not.toContain("연결되지 않은");
    expect(describeSkipped(skipped)).toContain("아직 청구할 수 없는 2건");
  });

  test("a PO showing a translator NAME but no id is reported as unlinked, not as 'no translator'", () => {
    /*
     * 팀장님 2026-12-16, from the live console: four POs with a translator plainly visible in the
     * table were refused with "번역가가 없는 4건", which reads as a lie.
     *
     * Both rows below are skipped for the same technical reason - no `translatorId`, so there is
     * nothing for `PoInvoiceAssignOps`' `AND po.translator_id = :translator_id` to match - but they
     * are DIFFERENT problems to the person reading the message. An empty PO needs a translator
     * chosen. A named one is a row the app could not have written: `po_tran_name` is derived from
     * `translator_id` on every save, so a name without an id came in from the LKTMS load and never
     * got reconciled. It needs re-linking, and until then it cannot be invoiced from ANY screen.
     */
    const { skipped } = splitForInvoice([
      po({ id: "a", translatorId: null, poTranName: "김번역" }),
      po({ id: "b", translatorId: null, poTranName: null }),
    ]);
    expect(skipped.unlinkedTranslator).toBe(1);
    expect(skipped.noTranslator).toBe(1);

    const said = describeSkipped(skipped);
    expect(said).toContain("번역가가 연결되지 않은 1건");
    /* And it says what to do about it, because the table shows a name and the refusal does not. */
    expect(said).toContain("번역가 교체");
    expect(said).toContain("번역가가 없는 1건");
  });

  test("only an APPROVED PO is invoiceable — a settled one still is, because approval stays", () => {
    /*
     * 팀장님 2026-12-18: approval is the PM telling accounts the PO may be paid, so it is the one gate
     * for invoicing. A settled PO stays approved (an approval cannot be taken back once money has
     * moved), so a copy of its invoice can still be asked for and produced.
     */
    expect(splitForInvoice([po({ poApproved: true, poMoneyState: "정산완료" })]).groups).toHaveLength(1);
    expect(splitForInvoice([po({ poApproved: false })]).groups).toHaveLength(0);
  });

  test("`assumeInvoiceable` exists for 정산+발행, where the rows are PRE-settlement", () => {
    /*
     * 정산 + 발행 settles first - but the rows in hand were read BEFORE that. Settlement requires an
     * approved PO, so these rows are approved on the server even if the copy in hand is stale.
     * Filtering on the stale copy would drop exactly the POs that were just settled.
     */
    const stale = [po({ poApproved: false })];
    expect(splitForInvoice(stale).groups).toHaveLength(0);
    expect(splitForInvoice(stale, { assumeInvoiceable: true }).groups).toHaveLength(1);

    /* It does NOT relax the translator rule (data, not timing). An already-invoiced PO is allowed since db/004. */
    expect(splitForInvoice([po({ translatorId: null })], { assumeInvoiceable: true }).groups).toHaveLength(0);
    expect(splitForInvoice([po({ invoiceTranslatorId: "inv-1" })], { assumeInvoiceable: true }).groups).toHaveLength(1);
  });
});

describe("인보이스 발행 — the total", () => {
  test("one currency: the amounts are summed in that currency", () => {
    const { groups } = splitForInvoice([
      po({ id: "a", poPriceSum: "100000" }),
      po({ id: "b", poPriceSum: "50000.50" }),
    ]);
    expect(groups[0]!.coinCode).toBe("KRW");
    expect(groups[0]!.total).toBe("150000.50");
  });

  test("a foreign-currency group keeps ITS currency, not KRW", () => {
    /*
     * The invoice prints what the translator is paid. Opening a USD group as a KRW invoice would
     * put a USD figure under a KRW heading, which is a wrong document rather than a wrong default.
     */
    const { groups } = splitForInvoice([
      po({ id: "a", poCoinCode: "usd", poPriceSum: "100" }),
      po({ id: "b", poCoinCode: "USD", poPriceSum: "200" }),
    ]);
    expect(groups[0]!.coinCode).toBe("USD");
    expect(groups[0]!.total).toBe("300.00");
  });

  test("mixed currencies: the POs are still grouped, the total is BLANK", () => {
    /*
     * Converting and adding would produce a number made with today's rate, and the invoice is
     * supposed to carry the figure actually agreed. Blank sends somebody to type it; a converted
     * figure would be believed.
     */
    const { groups } = splitForInvoice([
      po({ id: "a", poCoinCode: "KRW", poPriceSum: "100000" }),
      po({ id: "b", poCoinCode: "USD", poPriceSum: "100" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rows).toHaveLength(2);
    expect(groups[0]!.coinCode).toBeNull();
    expect(groups[0]!.total).toBeNull();
  });

  test("one missing amount blanks the total rather than under-stating it", () => {
    /*
     * `decimalSum` happily skips what it cannot parse and returns the rest. That number looks like
     * a total and is short by exactly the rows it ignored - on an invoice, that is money the
     * translator does not get billed for.
     */
    const { groups } = splitForInvoice([
      po({ id: "a", poPriceSum: "100000" }),
      po({ id: "b", poPriceSum: null }),
    ]);
    expect(groups[0]!.rows).toHaveLength(2);
    expect(groups[0]!.total).toBeNull();
  });

  test("a blank currency code means KRW, and does not count as 'mixed'", () => {
    const { groups } = splitForInvoice([
      po({ id: "a", poCoinCode: null, poPriceSum: "1000" }),
      po({ id: "b", poCoinCode: "  ", poPriceSum: "2000" }),
      po({ id: "c", poCoinCode: "KRW", poPriceSum: "3000" }),
    ]);
    expect(groups[0]!.coinCode).toBe("KRW");
    expect(groups[0]!.total).toBe("6000.00");
  });
});

describe("정산 + 발행 — a failed settlement is not invoiced", () => {
  test("runSequential reports WHICH items failed, not just how many", async () => {
    /*
     * The count alone cannot drive the next step. This is what lets the view invoice only the POs
     * that were really settled - billing one whose settlement was refused would send a translator a
     * document saying they were paid when they were not.
     */
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const result = await runSequential(items, (item) =>
      item.id === "b" ? Promise.reject(new Error("refused")) : Promise.resolve(null),
    );
    expect(result.ok).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.failedItems).toEqual([{ id: "b" }]);
    /* The same objects, so the caller can filter by identity. */
    expect(result.failedItems[0]).toBe(items[1]);
  });

  test("every run reports an array, so empty means 'none failed' and never 'unknown'", async () => {
    const result = await runSequential([{ id: "a" }], () => Promise.resolve(null));
    expect(result.failedItems).toEqual([]);
  });

  test("the view invoices only what settled, and only after settling", () => {
    const view = code(client("features", "payment", "PoPaymentView.tsx"));
    /* Failed settlements are filtered out of the set that gets invoiced. */
    expect(view).toContain("targets.filter((row) => !result.failedItems.includes(row) && (byId.get(row.id)?.state ?? MONEY_STATE_PAID) === MONEY_STATE_PAID)");
    /* And the issue step runs after the settle loop, never before it. */
    const settle = /const runBulkSettle = async[\s\S]*?\n  \}/.exec(view)?.[0] ?? "";
    expect(settle).toBeTruthy();
    expect(settle.indexOf("runSequential(")).toBeLessThan(settle.indexOf("issueInvoicesFor("));
  });

  test("the issued invoice says paid, on the settlement date", () => {
    /*
     * 팀장님 2026-12-16: 정산 and 발행 in one operation record a payment that has already happened.
     * Leaving the invoice unpaid would put it in somebody's "to pay" list for money already sent.
     */
    const view = client("features", "payment", "PoPaymentView.tsx");
    const issue = /const issueInvoicesFor = async[\s\S]*?\n  \}/.exec(view)?.[0] ?? "";
    expect(issue).toBeTruthy();
    expect(issue).toContain("invDay: day");
    expect(issue).toContain("invMoDay: day");
    expect(issue).toContain("invMoState: MONEY_STATE_PAID");
    /* The amount is the group's own, which is null for a mixed-currency group - and that is said. */
    expect(issue).toContain("invSum: group.total");
    expect(issue).toContain("assumeInvoiceable: true");
  });
});

describe("인보이스 발행 — the dialog and the gate", () => {
  test("the button asks for INVOICE_CREATE, not the PO approval permission", () => {
    /*
     * Reaching this screen means you may approve and settle POs. Issuing a document that bills a
     * translator is a different grant, and the server asks the same question on POST /invoices -
     * a button that 403s is worse than one that is not there.
     */
    const view = client("features", "payment", "PoPaymentView.tsx");
    expect(view).toContain("may(profile, NEOTMS_PERMISSION_INVOICE_CREATE)");
    expect(view).toMatch(/mayIssueInvoice \?[\s\S]{0,400}인보이스 발행/);
  });

  test("the preset carries the ROWS, not just ids", () => {
    /*
     * The dialog reads 30 uninvoiced POs per translator. A selection can name POs outside that
     * page, and an id that is checked but not in the list is invisible on screen and missing from
     * the reference total - while still being submitted. Passing the rows the caller already holds
     * removes the question.
     */
    const modal = client("features", "payment", "InvoiceFormModal.tsx");
    expect(modal).toMatch(/export interface InvoicePreset \{[\s\S]*?rows: readonly PurchaseOrderRow\[\]/);
    expect(modal).toContain("for (const row of preset?.rows ?? [])");
    /* And the preset's currency wins over the KRW default. */
    expect(modal).toContain("preset?.coinCode ?? 'KRW'");
  });

  test("the dialog hands the created invoice back as an object", () => {
    /*
     * The sequence of dialogs collects document numbers for its summary. Taking them out of the
     * Korean sentence with a regex would make that sentence load-bearing - it is prose for a
     * person, and rewording it would quietly break the summary.
     */
    const modal = client("features", "payment", "InvoiceFormModal.tsx");
    expect(modal).toContain("onSaved: (message: string, created?: InvoiceRow) => void");
    expect(modal).toMatch(/onSaved\(`인보이스 \$\{made\.invTranCode\}[^`]*`, made\)/);
    const view = client("features", "payment", "PoPaymentView.tsx");
    expect(view).toContain("advanceInvoice(created?.invTranCode ?? null)");
  });

  test("each translator's dialog is a fresh one", () => {
    /*
     * Without a `key`, React reuses the component across translators and keeps its state - the
     * next dialog would open carrying the previous person's checked POs and typed amounts.
     */
    const view = client("features", "payment", "PoPaymentView.tsx");
    expect(view).toMatch(/key=\{invoiceQueue\.groups\[invoiceQueue\.at\]!\.translatorId\}/);
  });

  test("정산 창의 체크는 기본으로 꺼져 있다", () => {
    /*
     * One checkbox creates as many documents as there are translators, and a wrong invoice is
     * cancelled rather than deleted - it leaves a record. Opt-in, with the count and the names
     * shown before it is ticked.
     */
    const modal = client("features", "payment", "BulkSettleModal.tsx");
    expect(modal).toContain("useState(false)");
    expect(modal).toContain("정산과 함께 인보이스도 발행");
    /* Nothing to issue -> the box cannot be ticked, and says why. */
    expect(modal).toContain("disabled={groups.length === 0}");
    expect(modal).toContain("발행할 수 있는 PO 가 없습니다");
  });
});
