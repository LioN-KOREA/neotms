import { arrangeByMonth, foldMonths, monthOpenByDefault, monthsOfRows, NO_DATE } from "../frontend/src/features/pmsheet/monthView";
type Entry = any;

const data = (id: string, day: string, label?: { id: string; role: "start" | "item" | "end" }) =>
  ({ kind: "data", row: { jobId: id, day }, merged: [], inGroup: !!label, groupRole: null, rowNo: 0, ...(label ? { label } : {}) }) as unknown as Entry;
const free = (pos: number, values: Record<string, string> = {}, label?: { id: string; role: "start" | "item" | "end" }) =>
  ({ kind: "free", id: `f:${String(pos)}`, pos, values, ...(label ? { label } : {}) }) as unknown as Entry;
const dateOf = (e: any): string => (e.kind === "data" ? e.row.day : (e.values.day ?? ""));
const hasContent = (e: any): boolean => e.kind === "data" || Object.values(e.values as Record<string, string>).some((v) => v !== "");
const ids = (list: readonly Entry[]) => list.map((e: any) => (e.kind === "month" ? e.label : e.kind === "data" ? e.row.jobId : e.id));

const sheet = [
  data("1", "2026-12-03"),
  free(1),
  data("2", "2026-11-20"),
  data("3", ""),
  free(4, { day: "", memo: "직접" }, { id: "L", role: "start" }),
  data("5", "2027-01-05", { id: "L", role: "item" }),
  free(6, {}, { id: "L", role: "end" }),
  free(7, { day: "2026-11-01" }),
  free(8),
  free(9),
  data("9", "2026-10-01"),
];
const dividerIds = new Set(["f:8"]);
const args = { dateOf, hasContent, dividerIds };
const nowYm = "2026-12";

describe("월별 라벨링", () => {
  const all = arrangeByMonth(sheet, args);
  it("달 오름차순 → 날짜 없음 → 빈 줄 → 구분선과 그 아래 그대로, 묶음은 통째로", () => {
    expect(ids(all)).toEqual([
      "2026년 11월 · 2건", "f:7", "2",
      "2026년 12월 · 1건", "1",
      "2027년 01월 · 2건", "f:4", "5", "f:6",
      "날짜 없음 · 1건", "3",
      "f:1", "f:8", "f:9", "9",
    ]);
  });
  it("지난 달만 접고 구분선 아래·빈 줄은 남긴다", () => {
    const shown = foldMonths(all, (m) => monthOpenByDefault(m, nowYm), dividerIds, hasContent);
    expect(ids(shown).slice(0, 3)).toEqual(["2026년 11월 · 2건", "2026년 12월 · 1건", "1"]);
    expect(ids(shown).slice(-4)).toEqual(["f:1", "f:8", "f:9", "9"]);
    expect((shown[0] as any).open).toBe(false);
    expect(monthOpenByDefault(NO_DATE, nowYm)).toBe(true);
  });
  it("행이 어느 달인지", () => {
    const of = monthsOfRows(all, dividerIds, hasContent);
    expect([of.get("2"), of.get("5"), of.get("3"), of.get("f:7"), of.get("9")]).toEqual(["2026-11", "2027-01", NO_DATE, "2026-11", undefined]);
  });
  it("필터 중(구분선 없음)에도 구역 작업은 아래에", () => {
    const out = arrangeByMonth([data("1", "2026-12-03"), data("9", "2026-10-01")], { ...args, zoneJobs: new Set(["9"]) });
    expect(ids(out)).toEqual(["2026년 12월 · 1건", "1", "9"]);
  });
});
