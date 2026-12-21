// SPDX-License-Identifier: MIT
//
// The two 작업 구분 codes the server itself has to recognise.
//
// 작업 구분 (`sys_code`, domain WORK) is an editable list - an administrator adds and renames
// entries in 유지보수 - so almost nothing here may reason about a particular one. These two are the
// exception, and the exception is narrow: the 나의 업무 sheet has a 번역가 column and a 감수자
// column, and deciding which of a job's purchase orders belongs in which means asking whether a PO
// is the review one. That question is asked in SQL, in four queries, and once more in TypeScript
// when the sheet records what changed.
//
// ## Why the value is opaque, and why that is the improvement
//
// `sys_code.code` used to hold the Korean label itself, so this constant was `'감수'` and read like
// prose. It now holds the legacy identifier (db/002_initial_seeding.sql transcribes sy_code.csv,
// where 감수 is WORK_000001) and the Korean lives in `code_name`. That is worth the loss of
// readability for one reason that matters here: an administrator may now RENAME 감수 - to
// 감수(1차), say - without this module, four SQL queries and the sheet's column mapping all
// becoming wrong at once and silently. A renamed label leaves the code alone.
//
// ## The test is written as "is it review" and never as "is it translation"
//
// The translator column takes every PO that is NOT the review one, rather than only the ones coded
// 번역, because a job's cost side is not limited to those two codes: a 편집 or 딕테이션 PO is the
// translator's work as far as the sheet is concerned, and a PO whose code an administrator added
// last week has to land somewhere rather than vanish. `IS DISTINCT FROM` is what the queries use -
// not `<>` - so that a PO with no work code at all still counts as a translator PO instead of
// dropping out of the comparison as NULL.

/**
 * 감수 - the review work code (`sys_code.code`, domain WORK).
 *
 * Interpolated into SQL as a literal in NeotmsPmSheet.dbops.ts. That is safe because it is this
 * constant and never input: the value is fixed here, not taken from a request.
 */
export const WORK_CODE_REVIEW = "WORK_000001";

/**
 * 번역 - the translation work code.
 *
 * The server does not branch on this one; it is here because the console's PO defaults use it and
 * the two constants belong together. Keeping it exported also means a future reader looking for
 * "where is 번역" finds this file rather than inventing a second literal.
 */
export const WORK_CODE_TRANSLATION = "WORK_000002";

/** Whether this purchase order is the job's 감수 PO rather than its 번역가 PO. */
export const isReviewWork = (workCode: string | null | undefined): boolean =>
  (workCode ?? "") === WORK_CODE_REVIEW;
