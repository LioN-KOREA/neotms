// SPDX-License-Identifier: MIT
//
// 나의 업무 시트: 별도 관리 프로젝트 라벨 (2026-11-30).
//
//   * A label spans start row … end row by slot position; everything between belongs to it.
//   * Dragging any row of a label moves the whole label.
//   * Gather moves matching rows (outside every label) to the bottom of the label, leaving no gaps.
//   * New handovers matching the label's placement rule go into the label.
//   * Start-row state: all rows 납품 완료 → 완료, otherwise 진행; a manual pick holds until the auto state changes.
import { readFileSync } from "fs";
import { join } from "path";
import type { PmFreeRow, PmLabel } from "../frontend/src/apis/pmsheet.types";
import {
  autoLabelState,
  expandToLabels,
  gatherCandidates,
  isBlankItem,
  itemNo,
  labelOptionText,
  labelRoles,
  labelSpans,
  layoutWith,
  moveIntoSpan,
  parseClipboardTable,
  pasteOverflow,
  placeLabelFor,
  shownLabelState,
  spansNeedingBlank,
  sumText,
  withBlankItems,
  type SlotInfo,
} from "../frontend/src/features/pmsheet/labels";
import { groupDigits } from "../frontend/src/shared/utils/format";

// Slots: 0=jobA (start), 1=f:1 item, 2=jobB, 3=f:3 end, 4=jobC, 5=jobD
const free: PmFreeRow[] = [
  { pos: 1, values: { cusCodeName: "작업A" }, label: { id: "L1", role: "item" } },
  { pos: 3, values: {}, label: { id: "L1", role: "end" } },
];
const labels: PmLabel[] = [{ id: "L1", jobId: "jobA", place: "project" }];
const slots = ["jobA", "f:1", "jobB", "f:3", "jobC", "jobD"];
const info: Record<string, SlotInfo> = {
  jobA: { prjCode: "PR-1", projectId: "p1", jobGroup: "g1" },
  jobB: { prjCode: "PR-1", projectId: "p1", jobGroup: "g1" },
  jobC: { prjCode: "pr-1", projectId: "p1", jobGroup: "g2" },
  jobD: { prjCode: "PR-2", projectId: "p2", jobGroup: "g1" },
};
const infoOf = (s: string) => info[s] ?? null;

describe("PM sheet labels (2026-11-30)", () => {
  const spans = labelSpans(slots, free, labels);

  test("span and roles come from slot positions", () => {
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({ start: "jobA", end: "f:3", members: ["f:1", "jobB"] });
    const roles = labelRoles(spans, free);
    expect(roles.get("jobA")?.role).toBe("start");
    expect(roles.get("f:1")?.role).toBe("item");
    expect(roles.get("jobB")?.role).toBe("member");
    expect(roles.get("f:3")?.role).toBe("end");
    expect(roles.has("jobC")).toBe(false);
    expect(itemNo(0)).toBe("01");
    expect(itemNo(11)).toBe("12");
  });

  test("a label without its end row is ignored", () => {
    expect(labelSpans(slots, free.slice(0, 1), labels)).toHaveLength(0);
  });

  test("dragging one row of a label moves the whole label", () => {
    expect(expandToLabels(slots, ["jobB"], spans)).toEqual(["jobA", "f:1", "jobB", "f:3"]);
    expect(expandToLabels(slots, ["jobC"], spans)).toEqual(["jobC"]);
  });

  test("gather by project / group picks rows outside labels and moves them up without gaps", () => {
    expect(gatherCandidates(slots, spans, spans[0]!, "project", infoOf)).toEqual(["jobC"]);
    expect(gatherCandidates(slots, spans, spans[0]!, "group", infoOf)).toEqual([]);
    const order = moveIntoSpan(slots, ["jobC"], spans[0]!);
    expect(order).toEqual(["jobA", "f:1", "jobB", "jobC", "f:3", "jobD"]);
    const r = layoutWith(order, free);
    expect(r.jobPos.get("jobC")).toBe(3);
    expect(r.freeRows.find((f) => f.label?.role === "end")?.pos).toBe(4);
  });

  test("new handovers follow the label's placement rule", () => {
    expect(placeLabelFor(spans, { prjCode: "PR-1", projectId: "p1", jobGroup: null }, infoOf)?.id).toBe("L1");
    expect(placeLabelFor(spans, { prjCode: "PR-9", projectId: "p9", jobGroup: null }, infoOf)).toBeNull();
    const grouped = labelSpans(slots, free, [{ id: "L1", jobId: "jobA", place: "group" }]);
    expect(placeLabelFor(grouped, { prjCode: "", projectId: "p1", jobGroup: "g1" }, infoOf)?.id).toBe("L1");
    expect(placeLabelFor(grouped, { prjCode: "PR-1", projectId: "p1", jobGroup: "g2" }, infoOf)).toBeNull();
  });

  test("layoutWith creates new marked rows and clears marks", () => {
    const r = layoutWith(["jobA", "n:item", "n:end", "jobB"], [], {
      "n:item": { values: { cusCodeName: "작업명" }, label: { id: "L2", role: "item" } },
      "n:end": { values: {}, label: { id: "L2", role: "end" } },
    });
    expect(r.freeRows.map((f) => [f.pos, f.label?.role])).toEqual([
      [1, "item"],
      [2, "end"],
    ]);
    expect(r.jobPos.get("jobB")).toBe(3);
    const cleared = layoutWith(slots, free, {}, new Map([["f:1", null]]));
    expect(cleared.freeRows.find((f) => f.pos === 1)?.label).toBeUndefined();
  });

  test("start-row state: all 납품 완료 → 완료, manual pick yields when auto changes", () => {
    expect(autoLabelState(["납품 완료", "납품 완료"])).toBe("완료");
    expect(autoLabelState(["납품 완료", null])).toBe("진행");
    expect(autoLabelState([])).toBe("진행");
    expect(shownLabelState({ id: "x", state: "대기", stateAuto: "진행" }, "진행")).toBe("대기");
    expect(shownLabelState({ id: "x", state: "대기", stateAuto: "진행" }, "완료")).toBe("완료");
  });

  test("sums and option text", () => {
    expect(sumText(["1,000", "250.5", "", "abc"])).toBe("1,250.5");
    expect(sumText(["", "-"])).toBe("");
    expect(labelOptionText({ id: "x", place: "group", gather: { kind: "project", at: "t" } }, () => "11/30 14:20")).toBe(
      "배치: 동일 그룹",
    );
    expect(labelOptionText({ id: "x" }, () => "")).toBe("배치 없음");
  });
});

describe("sheet wiring for labels (2026-11-30)", () => {
  const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
  test("row menu, old states hidden, drag expands, free-row PO, undo", () => {
    expect(sheet).toContain("<TagIcon color=\"#d93025\" /> 별도 관리 프로젝트 라벨링");
    expect(sheet).toContain("background: '#fde4e4'");
    expect(sheet).toContain('<MenuGlyph kind="pullOut">↗</MenuGlyph> 라벨에서 빼기');
    expect(sheet).toContain('<MenuGlyph kind="remove">✖</MenuGlyph> 라벨링 해제');
    expect(sheet).toContain('<MenuGlyph kind="move">↘</MenuGlyph> 라벨링 이동');
    expect(sheet).toContain("selectableStates(stateDefs).filter((n) => !n.startsWith('별도 관리'))");
    expect(sheet).toContain("expandToLabels(slots,");
    expect(sheet).toContain("mode: 'pick'");
    expect(sheet).toContain("latest.current?.saveLayout(before.jobPos, before.freeRows, beforeLabels, true)");
    expect(sheet).toContain("colspan: mergeOk ? mTo - mFrom + 1 : undefined");
  });
  test("job group is sent with sheet rows", () => {
    const ops = readFileSync(join(__dirname, "../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops.ts"), "utf8");
    expect(ops).toContain('jobGroup: readText(row, "job_group")');
  });
});

describe("PO list volume, print preview, handover label (2026-11-30)", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
  test("thousands separators keep decimals", () => {
    expect(groupDigits("12345")).toBe("12,345");
    expect(groupDigits("1234567.25")).toBe("1,234,567.25");
    expect(groupDigits("abc")).toBe("abc");
    expect(read("frontend/src/features/purchaseorders/PurchaseOrdersView.tsx")).toContain("tidyNumber(row.poVolume)");
  });
  test("PO view is shown at 60% with a KOR/ENG toggle; capture is unscaled", () => {
    expect(read("frontend/src/features/payment/print/PoPrintModal.tsx")).toContain("previewScale={0.6}");
    const m = read("frontend/src/features/payment/print/PrintDocModal.tsx");
    expect(m).toContain("flushSync(() => setBusy(kind))");
    expect(m).toContain("busy === null ? { zoom: previewScale }");
    expect(m).toContain("aria-pressed={lang === value}");
    expect(m).not.toContain("<select");
  });
  test("미 인계", () => {
    expect(read("frontend/src/features/projects/HandoverStateCell.tsx")).toContain(">미 인계<");
  });
});

describe("PO screen search row (2026-11-30)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { fieldSearchClause } = require("../lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPurchaseOrder.dbops");
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
  test("one-field search is whitelisted and escapes wildcards", () => {
    expect(fieldSearchClause("prjCode", "PR-1").fragment).toBe("AND p.prj_code ILIKE :f_field_term");
    expect(fieldSearchClause("pm", "김").fragment).toContain("po.po_pm_name");
    expect(fieldSearchClause("translator", "이").fragment).toContain("po.po_tran_name");
    expect(fieldSearchClause("constructor", "x").fragment).toBe("");
    expect(fieldSearchClause("p.prj_code; drop", "x").fragment).toBe("");
    expect(fieldSearchClause("pm", "   ").fragment).toBe("");
    expect(fieldSearchClause("pm", "50%_a").parameters[0].value).toBe(String.raw`%50\%\_a%`);
  });
  test("start-date range and the new filters reach the list query", () => {
    const ops = read("lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPurchaseOrder.dbops.ts");
    expect(ops).toContain('rangeClause("start", "po.po_sday", filters.startFrom, filters.startTo)');
    expect(ops).toContain("fieldSearchClause(filters.searchField, filters.searchTerm)");
    const mgr = read("lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPurchaseOrderManager.ts");
    for (const k of ["startFrom", "startTo", "searchField", "searchTerm"]) expect(mgr).toContain(`read("${k}")`);
  });
  test("PM users: own POs by default, no 계산서/지급, approval defaults", () => {
    const v = read("frontend/src/features/purchaseorders/PurchaseOrdersView.tsx");
    expect(v).toContain("const isPmUser = hasAttribute(profile, NEOTMS_USER_ATTRIBUTE_PM) && !isFinance && !isAdminRole");
    expect(v).toContain("profile?.roleCode === 'NEOTMS_SYSADMIN'");
    expect(v).toContain("pmId: mineOnly ? profile?.staffId : undefined");
    expect(v).toContain("const approvedDefault = isFinance ? 'true' : 'false'");
    // 열 순서 (2026-12-01) — 지급 열은 아무에게도 없다.
    expect(v).not.toContain("<th>지급</th>");
    expect(v).toMatch(/<th>PO코드<\/th>\s*<th>작업코드<\/th>\s*<th>담당PM<\/th>\s*<th>번역가<\/th>\s*<th>프로젝트명<\/th>\s*<th>시작일<\/th>\s*<th>마감일<\/th>\s*<th>물량<\/th>\s*<th>단가<\/th>\s*<th>총액<\/th>\s*<th>상태<\/th>\s*<th>승인 날짜<\/th>/);
    expect(v).toContain("PO 전체 보기");
    // 색 있는 시작일/마감일 토글은 공용 DateKindToggle (2026-12-02 — 밑에 [검색 조건 초기화]).
    expect(v).toContain("<DateKindToggle value={dateKind}");
    expect(read("frontend/src/shared/ui/SearchFieldPick.tsx")).toContain("DATE_KIND_COLOR");
  });
});

describe("free rows with 업체명 get a row ID in the same numbering (2026-11-30)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { sheetRowNumbers, isEnteredFreeRow } = require("../frontend/src/features/pmsheet/sheetModel");
  test("numbered by position with project rows; label item/end rows and empty 업체명 skipped", () => {
    const posOf = new Map([["j1", 0], ["j2", 3]]);
    const free = [
      { pos: 1, values: { cusCodeName: "임의 업체" } },
      { pos: 2, values: { memo: "글만" } },
      { pos: 4, values: { cusCodeName: "라벨 추가 행" } },
      { pos: 5, values: { cusCodeName: "  " } },
    ];
    const labelOf = new Map([["f:4", { role: "item" }]]);
    const no = sheetRowNumbers([{ jobId: "j1" }, { jobId: "j2" }], posOf, free, labelOf);
    expect([...no.entries()]).toEqual([["j1", 1], ["f:1", 2], ["j2", 3]]);
    expect(isEnteredFreeRow({ cusCodeName: "x" }, "end")).toBe(false);
    expect(sheetRowNumbers([{ jobId: "a" }], undefined, free, new Map()).get("a")).toBe(1);
  });
  test("the 행ID cell shows the auto number and cannot be typed over", () => {
    const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
    expect(sheet).toContain("c.key === 'rowNo' && entry.rowNo !== undefined");
  });
});

describe("labeling does not push the next row to the bottom (2026-11-30)", () => {
  test("layout saves hold the auto-position effect and update row positions first", () => {
    const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
    expect(sheet).toContain("if (layoutBusy.current > 0 || !movesKey || savedMoves.current === movesKey) return");
    expect(sheet).toContain("await holdLayout(jobPos, async () => {");
    expect(sheet).toContain("await holdLayout(result.jobPos, async () => {");
    expect(sheet).toContain("const storedDiffers = (jobId: string, pos: number) => (rowById.get(jobId)?.ordNo ?? null) !== pos");
  });
  test("label row: start, item, end, then the next row right below", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { layoutWith: lw } = require("../frontend/src/features/pmsheet/labels");
    const r = lw(["j1", "j2", "j3", "n:item", "n:end", "j4", "j5"], [], {
      "n:item": { values: {}, label: { id: "L", role: "item" } },
      "n:end": { values: {}, label: { id: "L", role: "end" } },
    });
    expect(r.jobPos.get("j4")).toBe(5);
    expect(r.jobPos.get("j5")).toBe(6);
  });
});

describe("a label always keeps one blank row; a long paste grows the label (2026-12-17)", () => {
  // 0=jobA(start) 1=f:1 item(prefilled) 2=jobB 3=f:3 end 4=jobC
  const order = ["jobA", "f:1", "jobB", "f:3", "jobC"];
  test("a prefilled item row is not blank; a label without a blank row needs one", () => {
    expect(isBlankItem(free[0])).toBe(false);
    expect(isBlankItem({ pos: 5, values: {}, label: { id: "L1", role: "item" } })).toBe(true);
    expect(isBlankItem({ pos: 5, values: { cusCodeName: " " }, label: { id: "L1", role: "item" } })).toBe(true);
    expect(isBlankItem({ pos: 5, values: {}, label: { id: "L1", role: "end" } })).toBe(false);
    expect(isBlankItem(undefined)).toBe(false);
    const spans = labelSpans(order, free, labels);
    expect(spansNeedingBlank(spans, free).map((s) => s.id)).toEqual(["L1"]);
  });
  test("the blank row goes right above the end band and satisfies the rule", () => {
    const spans = labelSpans(order, free, labels);
    const made = withBlankItems(order, spans);
    expect(made.order).toEqual(["jobA", "f:1", "jobB", "n:blank0", "f:3", "jobC"]);
    const next = layoutWith(made.order, free, made.added);
    expect(next.jobPos.get("jobC")).toBe(5);
    const slots2 = ["jobA", "f:1", "jobB", "f:3", "f:4", "jobC"];
    expect(next.freeRows.map((r) => [r.pos, r.label?.role])).toEqual([
      [1, "item"],
      [3, "item"],
      [4, "end"],
    ]);
    expect(slots2.length).toBe(6);
    const spans2 = labelSpans(["jobA", "f:1", "jobB", "f:3", "f:4", "jobC"], next.freeRows, labels);
    expect(spansNeedingBlank(spans2, next.freeRows)).toEqual([]);
  });
  test("typing into the only blank row makes the label need a new one", () => {
    const withBlank: PmFreeRow[] = [...free, { pos: 2, values: {}, label: { id: "L1", role: "item" } }];
    const slotsB = ["jobA", "f:1", "f:2", "f:3", "jobC"];
    expect(spansNeedingBlank(labelSpans(slotsB, withBlank, labels), withBlank)).toEqual([]);
    const typed = withBlank.map((r) => (r.pos === 2 ? { ...r, values: { cusCodeName: "새 건" } } : r));
    expect(spansNeedingBlank(labelSpans(slotsB, typed, labels), typed).map((s) => s.id)).toEqual(["L1"]);
  });
  test("paste overflow counts the lines that reach the end band", () => {
    // blank row right above the end band: anchor row 5, end band row 6
    expect(pasteOverflow(5, 6, 1)).toBe(0);
    expect(pasteOverflow(5, 6, 2)).toBe(1);
    expect(pasteOverflow(5, 6, 4)).toBe(3);
    // two blank rows above the band: the first two lines fit
    expect(pasteOverflow(4, 6, 2)).toBe(0);
    expect(pasteOverflow(4, 6, 5)).toBe(3);
    expect(pasteOverflow(-1, 6, 3)).toBe(0);
    expect(pasteOverflow(7, 6, 3)).toBe(0);
  });
  test("clipboard text becomes rows and columns", () => {
    expect(parseClipboardTable("a\tb\r\nc\td\r\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(parseClipboardTable("x\ny")).toEqual([["x"], ["y"]]);
    expect(parseClipboardTable("")).toEqual([]);
    expect(parseClipboardTable("a\t\tb")).toEqual([["a", "", "b"]]);
  });
  test("the sheet wires the guarantee and the growing paste into one undo step", () => {
    const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
    expect(sheet).toContain("spansNeedingBlank(spans, freeRows)");
    expect(sheet).toContain("'n:blank': { values: {}, label: { id, role: 'item' } }");
    expect(sheet).toContain("void commitLabels('붙여넣기', layoutWith(");
    expect(sheet).toContain("const changes = growLabelForPaste(rawChanges) ?? rawChanges");
  });
});

describe("condition-rule fold button uses a drawn icon, not arrows (2026-12-17)", () => {
  test("no ▶/▼ glyph on the fold buttons that sit beside the ▲▼ move buttons", () => {
    const modals = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheetModals.tsx"), "utf8");
    expect(modals).toContain("<FoldIcon open={opened.has(rule.id)} />");
    expect(modals).not.toContain("'▶ 펼치기'");
    expect(modals).not.toContain("'▼ 접기'");
    expect(modals).not.toContain("'▼ 모두 펼치기'");
  });
});

describe("sales worksheet starts without conditional formatting (2026-12-17)", () => {
  test("no default rules in sales mode, the PM default stays", () => {
    const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
    expect(sheet).toContain("prefs.cf ?? (mode === 'sales' ? { rules: [], defaults: false } : DEFAULT_SHEET_CF)");
  });
});

describe("today bar shows only the date, without the counting note (2026-12-17)", () => {
  test("the explanation text is gone", () => {
    const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
    expect(sheet).not.toContain("빼고 셉니다");
  });
});

describe("one-click dropdown opens on mouse release, not on a delayed click (2026-12-17)", () => {
  test("no 230ms timer; decided from press and release positions", () => {
    const cells = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/sheetCells.tsx"), "utf8");
    expect(cells).not.toContain("setTimeout(() => cell.onQuickPick");
    expect(cells).toContain("onMouseUp={");
    expect(cells).toContain("cell.onQuickPick?.(r.left, r.bottom)");
  });
});
