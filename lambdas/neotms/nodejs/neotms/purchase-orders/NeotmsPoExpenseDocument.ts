// SPDX-License-Identifier: MIT
//
// The 지출결의서 품의 document, built from purchase orders.
//
// One row per PO, plus the 합계 row the form ends with. The markup is the company's own form
// (formId 1779) reproduced exactly - the inline styles, the `data-template-id="1"`, the 3px outer
// borders - because Hiworks renders what it is given and an approver comparing this against the
// paper form should not be able to tell which one came from here.
//
// ## Why the server builds it
//
// The same reason the server builds the PO request mail body: this document says how much money
// leaves the company and to whom, and those figures come from rows this server owns. The console
// supplies only what a person types - the 적요 line and the 비고 - and even those are escaped on
// the way in. A console that could compose the whole document could compose a different amount.
//
// ## What is NOT in here
//
// No totals arithmetic beyond the sum of what is shown, and no currency conversion. `poPriceKrw` is
// read as the KRW figure the rest of the application already shows for that PO; recomputing it here
// would create a second answer to "what is this PO worth in won", and the two would disagree on the
// day a rate changed.

/** One line of the document, already resolved from a purchase order. */
export interface ExpenseDocumentRow {
  /** 지출일자. The payment date when the PO has one, else its deadline - see `expenseDate`. */
  readonly month: string;
  readonly day: string;
  /** 업체명 - the translator the money goes to. */
  readonly vendor: string;
  /** 적요 - typed by the submitter. Empty is normal and renders as a blank cell. */
  readonly summary: string;
  /** 지출금액, in won, already formatted with separators. */
  readonly amount: string;
  /** 비고 - pre-filled with the PO code so finance can trace the line back. Editable. */
  readonly remark: string;
}

/**
 * Escape for HTML text content.
 *
 * Every value that reaches the document goes through this, including the ones that came from the
 * database. A translator's name is typed by a person and a 적요 line is typed by the submitter, so
 * an unescaped `<` is the difference between a document and a broken one - and this markup is
 * posted into somebody else's approval system, where we cannot see what it did.
 */
const esc = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/* The form's own cell styles, named once so a row cannot drift from the header. */
const CELL = "padding: 0px 6.6px; border-color: rgb(0, 0, 0); border-style: none solid solid; border-width: 3px 1px 1px;";
const CELL_NEXT = "padding: 0px 6.6px; border-color: rgb(0, 0, 0); border-style: none solid solid none; border-width: 3px 1px 1px 3px;";
const CELL_NEXT_RIGHT = `text-align: right; ${CELL_NEXT}`;
const CELL_CENTER = `text-align: center; ${CELL}`;
const CELL_NEXT_CENTER = `text-align: center; ${CELL_NEXT}`;
const HEAD_FONT = "font-weight: bold; font-family: dotum; font-size: 14px;";

const cell = (style: string, text: string): string =>
  `<td style="${style}"><p style="margin: 0px;"><span>${text.length > 0 ? esc(text) : "&nbsp;"}</span></p></td>`;

const headCell = (style: string, text: string, span = ""): string =>
  `<td style="${style}"${span}><p style="margin: 0px;"><span style="${HEAD_FONT}">${text}</span></p></td>`;

/**
 * 지출일자 for one PO.
 *
 * The settlement date when the PO has been paid, and the deadline otherwise (팀장님 2026-12-10).
 * A 지출결의서 is about money leaving, so a PO that already moved should carry the day it moved;
 * one that has not yet is being approved against its due date.
 *
 * Returns empty strings rather than a placeholder when there is no date at all: a blank cell in a
 * paper form is a cell somebody fills in, whereas "-" is a claim that there is nothing to fill.
 */
export function expenseDate(poMoneyDay: string | null, poEday: string | null): { month: string; day: string } {
  const source = (poMoneyDay ?? "").trim() || (poEday ?? "").trim();
  const parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(source);
  if (!parts) return { month: "", day: "" };
  // Leading zeros stripped: the form's columns are 월 and 일, and "08" in a 50px cell reads as a
  // code rather than a date.
  return { month: String(Number(parts[2])), day: String(Number(parts[3])) };
}

/**
 * Won, with thousand separators and no decimals.
 *
 * `poPriceKrw` arrives as a decimal string from `numeric`, so it is parsed rather than
 * concatenated - and a value that will not parse becomes an empty cell instead of `NaN`, because a
 * document that says NaN under 지출금액 is worse than one with a gap an approver can query.
 */
export function wonAmount(value: string | null): string {
  const raw = (value ?? "").trim();
  /*
   * Empty FIRST, because `Number("")` is 0 rather than NaN - so a PO with no KRW figure would
   * otherwise print "0" under 지출금액. In a document somebody signs, a zero is a claim that the
   * expense is nothing; a blank is a cell to be asked about. They must not be the same.
   */
  if (raw.length === 0) return "";
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return "";
  return Math.round(parsed).toLocaleString("ko-KR");
}

/**
 * The whole document.
 *
 * The total is summed from the SAME strings the rows show, not from the source numbers, so the
 * 합계 cell can never disagree with the column above it - which is the one arithmetic error an
 * approver would notice and could not explain.
 */
export function buildExpenseDocumentHtml(rows: readonly ExpenseDocumentRow[]): string {
  const total = rows.reduce((sum, row) => sum + Number(row.amount.replace(/,/g, "") || 0), 0);

  const header =
    `<tr style="break-inside: avoid;">` +
    headCell("text-align: center; padding: 0px 6.6px; border-color: rgb(0, 0, 0); border-style: solid; border-width: 1px;", "&nbsp;지출일자", ' colspan="2"') +
    headCell("text-align: center; padding: 0px 6.6px; border-color: rgb(0, 0, 0); border-style: solid solid solid none; border-width: 1px 1px 1px 3px;", "지출내역", ' colspan="2"') +
    headCell("text-align: center; padding: 0px 6.6px; border-color: rgb(0, 0, 0); border-style: solid solid solid none; border-width: 1px 1px 1px 3px;", "지출금액", ' rowspan="2"') +
    headCell("text-align: center; padding: 0px 6.6px; border-color: rgb(0, 0, 0); border-style: solid solid solid none; border-width: 1px 1px 1px 3px;", "비고", ' rowspan="2"') +
    `</tr>` +
    `<tr style="break-inside: avoid;">` +
    headCell(CELL_CENTER, "월") +
    headCell(CELL_NEXT_CENTER, "일") +
    headCell(CELL_NEXT_CENTER, "업체명") +
    headCell(CELL_NEXT_CENTER, "적요") +
    `</tr>`;

  const body = rows
    .map(
      (row) =>
        `<tr style="break-inside: avoid; height: 19px;">` +
        cell(CELL_CENTER, row.month) +
        cell(CELL_NEXT_CENTER, row.day) +
        cell(CELL_NEXT, row.vendor) +
        cell(CELL_NEXT, row.summary) +
        cell(CELL_NEXT_RIGHT, row.amount) +
        cell(CELL_NEXT, row.remark) +
        `</tr>`,
    )
    .join("");

  const footer =
    `<tr style="break-inside: avoid; height: 24px;">` +
    headCell(CELL_CENTER, "합 계", ' colspan="4"') +
    cell(CELL_NEXT_RIGHT, total.toLocaleString("ko-KR")) +
    cell(CELL_NEXT, "") +
    `</tr>`;

  return (
    `<div class="se-contents" style="box-sizing: content-box; font-family: &quot;맑은 고딕&quot;; font-size: 16px; line-height: 1.6; margin: 0px;" ` +
    `data-document-padding-top="18" data-document-padding-left="23" data-document-padding-right="23">` +
    `<div id="hw_dext_default_style" class="se-div"><div class="se-div">` +
    `<table style="text-transform: none; vertical-align: text-bottom; border-spacing: 0px; color: rgb(51, 51, 51); ` +
    `line-height: 19.2px; text-indent: 0px; width: 720px; border-color: rgb(128, 128, 128); border-style: none; ` +
    `border-width: 3px;" cellpadding="0" data-template-id="1">` +
    `<colgroup><col style="width: 50px;"><col style="width: 58px;"><col style="width: 155px;">` +
    `<col style="width: 255px;"><col style="width: 112px;"><col style="width: 90px;"></colgroup>` +
    `<tbody>${header}${body}${footer}</tbody></table></div></div></div>`
  );
}
