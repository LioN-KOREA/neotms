// SPDX-License-Identifier: MIT
//
// 나의 업무 시트 구분선 (팀장님 2026-11-30).
//
//   * 구분선은 행을 따로 차지하지 않는 '선' — 표시가 붙은 빈 줄 위 가장자리에 그린다(칸을 합치지 않는다).
//   * 구분선 아래: 구분선(빈 행) → 라벨 → 빈 행 → 라벨 … → (빈 행 → 라벨 아닌 행).
//   * 새 일반 인계 행은 구분선 위로 — 빈 자리가 없으면 구분선 바로 위에 끼운다.
import { readFileSync } from "fs";
import { join } from "path";
import {
  DIVIDER_H,
  DIVIDER_STYLES,
  dividerBackground,
  labelsBelow,
  placeAboveDivider,
  relayoutZone,
} from "../frontend/src/features/pmsheet/divider";
import { liveFreeRows } from "../frontend/src/features/pmsheet/freeRows";
import type { LabelSpan } from "../frontend/src/features/pmsheet/labels";

const span = (id: string, start: string, members: string[], end: string, order: string[]): LabelSpan => ({
  id,
  label: { id, jobId: start.startsWith("f:") ? null : start, place: null },
  start,
  end,
  startIdx: order.indexOf(start),
  endIdx: order.indexOf(end),
  members,
});

describe("divider zone layout (2026-11-30)", () => {
  // j1 · A(jA, f:2 item, f:3 end) · f:4 구분선 · f:5(빈) · B(jB, f:7 item, f:8 end) · j9
  const order = ["j1", "jA", "f:2", "f:3", "f:4", "f:5", "jB", "f:7", "f:8", "j9"];
  const A = span("A", "jA", ["f:2"], "f:3", order);
  const B = span("B", "jB", ["f:7"], "f:8", order);
  const live = (s: string) => !s.startsWith("f:") || ["f:2", "f:3", "f:4", "f:7", "f:8"].includes(s);

  test("labels below the divider", () => {
    expect(labelsBelow(order, "f:4", [A, B]).map((s) => s.id)).toEqual(["B"]);
    expect(labelsBelow(order, "f:99", [A, B])).toEqual([]);
  });

  test("move a label below: divider, then labels one blank row apart, plain rows last", () => {
    const next = relayoutZone(order, "f:4", [A, B], ["B", "A"], live);
    expect(next).toEqual(["j1", "f:4", "jB", "f:7", "f:8", "f:-1", "jA", "f:2", "f:3", "f:-1", "j9"]);
  });

  test("reorder inside the zone", () => {
    const moved = relayoutZone(order, "f:4", [A, B], ["B", "A"], live);
    const A2 = span("A", "jA", ["f:2"], "f:3", moved);
    const B2 = span("B", "jB", ["f:7"], "f:8", moved);
    expect(relayoutZone(moved, "f:4", [A2, B2], ["A", "B"], live)).toEqual(["j1", "f:4", "jA", "f:2", "f:3", "f:-1", "jB", "f:7", "f:8", "f:-1", "j9"]);
  });

  test("new handover goes above the divider: first empty row, else a new row right above", () => {
    const free = (s: string) => s === "f:1";
    expect(placeAboveDivider(["j0", "f:1", "f:2", "jN"], "f:2", ["jN"], free).order).toEqual(["j0", "jN", "f:2", "f:-1"]);
    const r = placeAboveDivider(["j0", "f:1", "jN"], "f:1", ["jN"], () => false);
    expect(r).toEqual({ order: ["j0", "jN", "f:1", "f:-1"], moved: true });
    expect(placeAboveDivider(["jN", "f:1"], "f:1", ["jN"], () => true).moved).toBe(false);
  });

  test("a divider-only row stays (it is not an empty row)", () => {
    expect(liveFreeRows([{ pos: 3, values: {}, divider: "sea" }]).length).toBe(1);
  });

  test("three thin patterns that join across cells", () => {
    expect(DIVIDER_STYLES.map((d) => d.name)).toEqual(["무지개", "바다", "바람"]);
    expect(DIVIDER_H).toBe(37); // 무늬 28px(처음의 두 배) + 여백 4·4 + 행 사이 선 1
    expect(dividerBackground("sea", 100).backgroundPosition).toBe("0 36px, -100px 4px");
    expect(dividerBackground("sea", 0).backgroundSize).toBe("100% 1px, 240px 28px");
    expect(dividerBackground("wind", 0).backgroundRepeat).toBe("no-repeat, repeat-x");
    expect(dividerBackground("rainbow", 50).backgroundImage).toContain("linear-gradient");
  });
});

describe("divider wiring (2026-11-30)", () => {
  const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
  test("menu, panel, line, borders while sorted", () => {
    expect(sheet).toContain("〰 {props.divider ? '구분선 무늬 바꾸기' : '구분선 추가'} ▸");
    expect(sheet).toContain("⤵ 구분선 아래로 이동");
    expect(sheet).toContain("구분선 위의 별도 관리 프로젝트");
    expect(sheet).toContain("height: String(r.rowId) === dividerSlot && dividerStyle ? h + Math.round(DIVIDER_H * z) : h");
    expect(sheet).toContain("withGroupEdges(c.style, { l: ci === 0, r: ci === cells.length - 1, t: true, b: true }, color, '2px')");
    expect(sheet).toContain("placeAboveDivider(order, dividerSlot, plain,");
  });
});
