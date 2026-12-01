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
    expect(DIVIDER_STYLES.map((d) => d.name)).toEqual(["무지개", "바다", "바람", "빗줄기"]);
    expect(DIVIDER_H).toBe(37); // 무늬 28px(처음의 두 배) + 여백 4·4 + 행 사이 선 1
    expect(dividerBackground("sea", 100).backgroundPosition).toBe("0 36px, -100px 4px");
    expect(dividerBackground("sea", 0).backgroundSize).toBe("100% 1px, 240px 28px");
    expect(dividerBackground("wind", 0).backgroundRepeat).toBe("no-repeat, repeat-x");
    expect(dividerBackground("rainbow", 50).backgroundImage).toContain("linear-gradient");
  });

  test("wind: three curled gusts that wrap across tiles; rain: slanted strokes (2026-12-01)", () => {
    const wind = decodeURIComponent(dividerBackground("wind", 0).backgroundImage);
    // 세 줄 모두 칸을 넘어가므로 한 칸 왼쪽에 한 번 더 그린다 → path 6개, 각 끝에 말림(arc).
    expect(wind.match(/<path /g)?.length).toBe(6);
    expect(wind.match(/translate\(-120 0\)/g)?.length).toBe(3);
    expect(wind).toContain(" A ");
    const rain = decodeURIComponent(dividerBackground("rain", 30).backgroundImage);
    expect(rain.match(/<line /g)?.length).toBe(12);
    expect(dividerBackground("rain", 30).backgroundPosition).toBe("0 36px, -30px 4px");
  });
});

describe("divider wiring (2026-11-30)", () => {
  const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
  test("menu, panel, line, borders while sorted", () => {
    expect(sheet).toContain(`<MenuGlyph kind="divider">〰</MenuGlyph> {props.divider ? '구분선 무늬 바꾸기' : '구분선 추가'} ▸`);
    expect(sheet).toContain(`<MenuGlyph kind="zone">⤵</MenuGlyph> 구분선 아래로 이동`);
    expect(sheet).toContain("구분선 위의 별도 관리 프로젝트");
    expect(sheet).toContain("height: String(r.rowId) === dividerSlot && dividerStyle ? h + Math.round(DIVIDER_H * z) : h");
    expect(sheet).toContain("withGroupEdges(c.style, { l: ci === 0, r: ci === cells.length - 1, t: true, b: true }, color, '2px')");
    expect(sheet).toContain("placeAboveDivider(order, dividerSlot, plain,");
    // 실행취소·재실행은 한 줄로 차례로 — 앞 저장이 끝난 뒤 (2026-12-01)
    expect(sheet).toContain("historyQueue.current = historyQueue.current.then(async () => {");
    expect(sheet).toContain("for (let i = 0; i < 320 && busy(); i++)");
    expect(sheet).toContain("await qc.invalidateQueries({ queryKey: pmKeys.sheet(ownerId ?? null) })");
  });
});

describe("prepayment form inputs (2026-12-01)", () => {
  const view = readFileSync(join(__dirname, "../frontend/src/features/prepayments/PrepaymentsView.tsx"), "utf8");
  test("supply/vat show thousands commas, paid day uses the shared date field", () => {
    expect(view).toContain('<NumberInput\n              id="pp-supply"');
    expect(view).toContain('<NumberInput\n              id="pp-vat"');
    expect(view).toContain('<DateField\n          id="pp-paid"');
  });
});

describe("PO list search bar (2026-12-01)", () => {
  const view = readFileSync(join(__dirname, "../frontend/src/features/purchaseorders/PurchaseOrdersView.tsx"), "utf8");
  const css = readFileSync(join(__dirname, "../frontend/src/shared/ui/ui.module.css"), "utf8");
  test("reset button beside search, no recent-term clear, steppers inside the field, top-aligned", () => {
    expect(view).toContain('<RecentSearchHints id="of-q-recent" recent={recent} clearable={false} />');
    expect(view).toContain("초기화");
    expect(view).not.toContain("조건 해제 (");
    expect(view).toContain("className={`${ui.poFieldStep} ${ui.poFieldPrev}`}");
    expect(css).toContain(".poSearchBar { flex-wrap: wrap; align-items: flex-start; row-gap: 10px; }");
  });
});

describe("job list columns (2026-12-01)", () => {
  const view = readFileSync(join(__dirname, "../frontend/src/features/jobs/JobsView.tsx"), "utf8");
  test("작업코드 / 작업명 / 프로젝트 / 고객사 / 종류 / 담당PM / 출발어 / 도착어 / 물량 / 단가 / 총액", () => {
    expect(view).toMatch(
      /<th>작업코드<\/th>\s*<th>작업명<\/th>\s*<th>프로젝트<\/th>\s*<th>고객사<\/th>\s*<th>종류<\/th>\s*<th>담당PM<\/th>\s*<th>출발어<\/th>\s*<th>도착어<\/th>\s*<th>물량<\/th>\s*<th>단가<\/th>\s*<th>총액<\/th>/,
    );
    expect(view).toContain("onOpen={() => setSwappingType(row)}");
  });
});

describe("project list columns (2026-12-01)", () => {
  const view = readFileSync(join(__dirname, "../frontend/src/features/projects/ProjectsView.tsx"), "utf8");
  test("코드 / 프로젝트명 / 고객사 / 영업담당 / 총괄PM / 기간 / 진행 / 수락 / 입금 / 관리", () => {
    expect(view).toMatch(/<th>코드<\/th>\s*<th>프로젝트명<\/th>\s*<th>고객사<\/th>[\s\S]*?<th>영업담당<\/th>\s*<th>총괄PM<\/th>\s*<th>기간<\/th>\s*<th>진행<\/th>/);
    expect(view).toContain("<td className={ui.cellMuted}>{row.prjPmName || '-'}</td>");
  });
});

describe("job & project search bars follow the PO list (2026-12-01)", () => {
  const read = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
  test("screens: date-kind toggle, date range, field pick, reset", () => {
    for (const f of ["frontend/src/features/jobs/JobsView.tsx", "frontend/src/features/projects/ProjectsView.tsx"]) {
      const v = read(f);
      expect(v).toContain("className={`${ui.filterBar} ${ui.poSearchBar}`}");
      expect(v).toContain("<DateKindToggle");
      expect(v).toContain("<SearchFieldPick");
      expect(v).toContain("clearable={false}");
      expect(v).toContain("초기화");
      expect(v).not.toContain("조건 해제 (");
    }
  });
  test("server: whitelisted one-field search and the job start range", () => {
    const { fieldSearchClauseFor } = require("../lambdas/neotms/nodejs/neotms/NeotmsQuery");
    const { JOB_FIELD_SEARCH, JobListOps } = require("../lambdas/neotms/nodejs/neotms/jobs/NeotmsJob.dbops");
    const { PROJECT_FIELD_SEARCH } = require("../lambdas/neotms/nodejs/neotms/projects/NeotmsProject.dbops");
    expect(fieldSearchClauseFor(JOB_FIELD_SEARCH, "customer", "서울").fragment).toBe("AND p.cus_code_name ILIKE :f_field_term");
    expect(fieldSearchClauseFor(PROJECT_FIELD_SEARCH, "sales", "김").fragment).toContain("p.prj_mgr_name");
    expect(fieldSearchClauseFor(PROJECT_FIELD_SEARCH, "constructor", "x").fragment).toBe("");
    expect(fieldSearchClauseFor(JOB_FIELD_SEARCH, "pm", "50%_a").parameters[0].value).toBe(String.raw`%50\%\_a%`);
    const caller = { staffId: "s", viewScope: "all", roleCode: "X", permissions: [] } as never;
    const sql = JobListOps(caller, { limit: 10, sort: "created", dir: "desc" } as never, { startFrom: "2026-12-01", searchField: "jobName", searchTerm: "감수" }).sql;
    expect(sql).toContain("j.job_sday >= :start_from");
    expect(sql).toContain("j.job_name ILIKE :f_field_term");
  });
});
