import { bulkDoneTargets } from "../frontend/src/features/pmsheet/bulkDone";

const row = (id: string, day: string, state = "") => ({ id, day, state });

describe("일괄 완료 대상", () => {
  it("인계일이 범위(양 끝 포함) 안인 행만, 끝난·보류·라벨 시작/끝 행은 빼고", () => {
    const rows = [
      row("a", "2026-12-01"),
      row("b", "2026-12-31", "번역 중"),
      row("c", "2026-11-30"),
      row("d", "2027-01-01"),
      row("e", ""),
      row("f", "2026-12-10", "납품 완료"),
      row("g", "2026-12-10", "홀딩/캔슬"),
      row("start", "2026-12-10"),
      row("member", "2026-12-10"),
      row("end", "2026-12-10"),
    ];
    expect(bulkDoneTargets(rows, "2026-12-01", "2026-12-31", new Set(["start", "end"])).map((r) => r.id)).toEqual(["a", "b", "member"]);
  });
});
