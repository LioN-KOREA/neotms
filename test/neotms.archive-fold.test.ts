import { archiveLines, collapsedExceptMonth, visibleLines } from "../frontend/src/features/pmsheet/archiveModel";

/* 완료 업무 [당월 외 모두 접기] (팀장님 2026-12-29). */
const row = (id: string, day: string) => ({ id, handoverAt: `${day}T03:00:00Z`, archivedAt: `${day}T03:00:00Z` });
const lines = archiveLines([row("1", "2025-03-10"), row("2", "2026-11-05"), row("3", "2026-12-01")], 2026);

test("이번 달만 펼치고 다른 월·반기는 접는다", () => {
  const shut = collapsedExceptMonth(lines, new Date("2026-12-29T03:00:00Z"));
  expect([...shut].sort()).toEqual(["h:2025-1", "m:2025-03", "m:2026-11"]);
  expect(visibleLines(lines, shut).flatMap((l) => (l.kind === "row" ? [l.id] : []))).toEqual(["3"]);
});

test("달은 한국 날짜로 — 이번 달 행이 없으면 모두 접힌다", () => {
  const shut = collapsedExceptMonth(lines, new Date("2026-12-31T16:00:00Z"));
  expect(visibleLines(lines, shut).some((l) => l.kind === "row")).toBe(false);
});
