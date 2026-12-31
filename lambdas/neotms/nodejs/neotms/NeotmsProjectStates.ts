// SPDX-License-Identifier: MIT
//
// The project workflow vocabulary, written down once.
//
// `project.prj_state` is unconstrained `text`: no CHECK, no `sys_code` FK, no default. That is
// deliberate and documented in db/002_tables.sql - the legacy column is free-text `nvarchar` whose
// value set lived hardcoded in ASP pages, so pinning it would make half the migrated rows
// unsaveable. Everything that needs to know what a state MEANS therefore has to carry the
// vocabulary itself.
//
// ## Why this module exists, and the exact hazard it answers
//
// NeotmsReport.dbops.ts refused to build state-based dashboard counters for a precise reason, and
// the reason is still true:
//
//     A counter built on a guessed literal ('DONE', 'COMPLETE', or a mistyped state word) does not
//     fail; it silently reads zero, and a dashboard tile that always shows zero is read as good
//     news.
//
// The dashboard asks for exactly those counters, so the hazard has to be answered rather than
// avoided. It is answered in two parts:
//
//   1. **One definition.** The literals live here and nowhere else on the server. They already
//      existed in the client (`PROJECT_STATES` in frontend/src/apis/neotms.codes.ts, which fills
//      the state dropdown and is what every saved row was chosen from) and in three screens' "not
//      finished" overdue tests. Two independent guesses drift; one guess can be corrected in one
//      place.
//   2. **The count of rows it could not classify.** `DashboardSummary.unrecognisedState` reports
//      how many of the caller's projects hold a state that is not in this list. That is what turns
//      the silent failure loud: a tile reading zero next to "3 states were not recognised" is a
//      vocabulary problem, and a tile reading zero with nothing beside it is genuinely zero.
//      Without that number the two are the same screen.
//
// So these values are still PROVISIONAL - they must be checked against production data - but being
// wrong is now visible instead of flattering.

/** Quoted, not yet won. Counted in neither the in-progress nor the overdue tile. */
export const PROJECT_STATE_QUOTE = "견적";

/** Live work. The in-progress projects tile. */
export const PROJECT_STATE_ACTIVE = "진행";

/**
 * Delivered - work handed to the customer, money not yet asked for. Was "완료" until db/026 (팀장님
 * 2026-12-04 renamed it); `PROJECT_STATE_DONE_LEGACY` is the old word, still found in PM sheet
 * settings saved before the rename.
 */
export const PROJECT_STATE_DONE = "납품";
export const PROJECT_STATE_DONE_LEGACY = "완료";

/** Parked. The screenshot's "Holding" tile. */
export const PROJECT_STATE_HOLD = "보류";

/** Called off. */
export const PROJECT_STATE_CANCELLED = "취소";

/*
 * '청구·정산'·'종료' 는 db/027 (팀장님 2026-12-04) 에서 진행 상태에서 빠졌다 — 납품과 청구·정산은 다른 곳에서 다룬다.
 * 청구는 프로젝트의 청구상태(neotms_project_bill_state), 정산은 정산상태(neotms_project_settle_state) 가 말한다.
 */

/**
 * Every state this build knows, in the order the client's dropdown offers them.
 *
 * The order is not load-bearing anywhere; it is kept aligned with the client so the two lists can
 * be compared by eye when production values are finally profiled.
 */
/**
 * IMC·MICE 프로젝트 (IMC 2026-12-08, MICE 2026-12-31): '납품' 대신 '완료', 업무 워크시트에서 [아카이빙] 하면 '종료'
 * (시트 왼쪽 '종료 프로젝트' 로 간다). 번역 프로젝트는 쓰지 않는다.
 */
export const PROJECT_STATE_IMC_DONE = "완료";
export const PROJECT_STATE_IMC_ENDED = "종료";

export const PROJECT_STATES: readonly string[] = [
  PROJECT_STATE_QUOTE,
  PROJECT_STATE_ACTIVE,
  PROJECT_STATE_DONE,
  PROJECT_STATE_HOLD,
  PROJECT_STATE_CANCELLED,
];

/** 화면이 아는 모든 진행 상태 — 위 다섯 + IMC 의 완료·종료 (대시보드 '알 수 없는 상태' 거르기에 쓴다). */
export const PROJECT_STATES_KNOWN: readonly string[] = [...PROJECT_STATES, PROJECT_STATE_IMC_DONE, PROJECT_STATE_IMC_ENDED];

/**
 * The states that end a project: nothing about it can be late any more.
 *
 * Used as the negative half of "overdue", and negative on purpose - the same reasoning as
 * `isLinguistic` in NeotmsJobTypes.ts. A sixth state added later ("under discussion", say) is then
 * treated as still-live and can appear in the overdue tile, which is the safe direction: a project
 * that is actually finished shows up as late and somebody corrects its state, whereas the other
 * spelling would hide a genuinely late project behind an unrecognised word.
 *
 * It matches the test the three list screens already make inline - the state is neither done nor
 * cancelled - in ProjectDetailView, JobsView and PurchaseOrdersView. Which is why those two and not
 * the quoted state: a quoted project has a due date that can pass, and a sales manager wants to be
 * told.
 */
export const PROJECT_STATES_CLOSED: readonly string[] = [
  PROJECT_STATE_DONE,
  PROJECT_STATE_CANCELLED,
  PROJECT_STATE_IMC_DONE,
  PROJECT_STATE_IMC_ENDED,
];
