import { archiveLines } from "../frontend/src/features/pmsheet/archiveModel";

/* 완료 업무 [전년 라벨링] — 고른 단위 줄만, 올해는 월 그대로 (팀장님 2026-12-29). */
const row = (id: string, day: string) => ({ id, handoverAt: `${day}T03:00:00Z`, archivedAt: `${day}T03:00:00Z` });
const rows = [row("1", "2025-02-03"), row("2", "2025-02-10"), row("3", "2025-03-05"), row("4", "2025-08-01"), row("5", "2026-12-01")];
const heads = (unit: "half" | "quarter" | "month" | null) =>
  archiveLines(rows, 2026, () => false, unit).flatMap((l) => (l.kind === "row" ? [] : [`${l.label} ${String(l.count)}`]));

test("분기·반기·월 — 지난해는 그 단위 줄만", () => {
  expect(heads("quarter")).toEqual(["2025년 1분기 3", "2025년 3분기 1", "2026년 12월 1"]);
  expect(heads("half")).toEqual(["2025년 상반기 3", "2025년 하반기 1", "2026년 12월 1"]);
  expect(heads("month")).toEqual(["2025년 02월 2", "2025년 03월 1", "2025년 08월 1", "2026년 12월 1"]);
});

test("고르지 않으면 지금처럼 반기 안에 월", () => {
  expect(heads(null)).toEqual(["2025년 상반기 3", "2025년 02월 2", "2025년 03월 1", "2025년 하반기 1", "2025년 08월 1", "2026년 12월 1"]);
});

test("행의 윗줄", () => {
  const first = archiveLines(rows, 2026, () => false, "quarter").find((l) => l.kind === "row");
  expect(first?.kind === "row" ? first.parents : null).toEqual(["q:2025-1"]);
});
