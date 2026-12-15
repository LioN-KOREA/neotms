// 영업 업무 워크시트 > 데일리리스트 (팀장님 2026-12-15) — 칸 배치·수익율·날짜·의뢰일 자동·업체명 ↔ 고객사 id.
import {
  buildDailyGrid,
  cidKey,
  dailyDayLabel,
  DAILY_LABELS,
  DAILY_MIN_ROWS,
  DAILY_STATES,
  fixDailyEdits,
  INQUIRY_KINDS,
  profitRate,
} from "../frontend/src/features/salesdaily/dailyListModel";
import { dailyDocOf } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsSalesDaily";
import { readFileSync } from "node:fs";

const customers = [
  { id: "7", name: "라이온코리아" },
  { id: "9", name: "한빛상사" },
];
const now = new Date("2026-12-15T03:00:00Z");

describe("데일리리스트 칸 배치", () => {
  it("머리글 15열과 적는 줄 50줄", () => {
    const rows = buildDailyGrid({ mayEdit: true, customers, now });
    expect(rows[0]!.cells.A!.text).toBe("의뢰일");
    expect(Object.values(rows[0]!.cells).slice(0, 15).map((c) => c.text)).toEqual([...DAILY_LABELS]);
    expect(rows.length).toBe(1 + DAILY_MIN_ROWS);
    const d1 = rows[1]!;
    expect(d1.cells.C!.choices).toEqual(INQUIRY_KINDS);
    expect(d1.cells.M!.choices).toEqual(DAILY_STATES);
    expect(d1.cells.D!.complete).toEqual(["라이온코리아", "한빛상사"]);
    expect(d1.cells.H!.button?.label).toBe("입력");
    expect(d1.cells.L!.editable).toBe(false);
  });
  it("적은 마지막 줄 + 20 줄", () => {
    const rows = buildDailyGrid({ mayEdit: true, customers, values: { "d45:I": "번역" }, now });
    expect(rows.length).toBe(1 + 65);
  });
  it("금액 쉼표·수익율·기존 고객사 칸", () => {
    const rows = buildDailyGrid({
      mayEdit: true,
      customers,
      values: { "d1:J": "1500000", "d1:K": "900000", "d1:C": "기존(메일)", "d1:D": "라이온코리아", [cidKey("d1")]: "7" },
      now,
    });
    const d1 = rows[1]!;
    expect(d1.cells.J!.text).toBe("1,500,000");
    expect(d1.cells.L!.text).toBe("40.0%");
    expect(d1.cells.D!.quick).toBe("customer");
    expect(d1.cells.E!.quick).toBe("contact");
    expect(rows[2]!.cells.D!.quick).toBeUndefined();
  });
  it("수익율 — 소수 첫째 자리, 견적 없으면 빈 글", () => {
    expect(profitRate("3,000", "1,000")).toBe("66.7%");
    expect(profitRate("1000", "1200")).toBe("-20.0%");
    expect(profitRate("", "100")).toBe("");
    expect(profitRate("0", "0")).toBe("");
    expect(profitRate("1000", "")).toBe("");
  });
});

describe("데일리리스트 값 다듬기", () => {
  it("날짜 모양을 'yyyy. mm. dd(요)' 로, 금액 쉼표를 뺀다", () => {
    const r = fixDailyEdits(
      [
        { rowId: "d1", col: "B", text: "12/16" },
        { rowId: "d1", col: "J", text: "1,200,000원" },
      ],
      { "d1:A": "2026. 12. 15(화)" },
      customers,
      now,
    );
    expect(r.edits).toEqual([
      { rowId: "d1", col: "B", text: "2026. 12. 16(수)" },
      { rowId: "d1", col: "J", text: "1200000" },
    ]);
  });
  it("새 줄에 처음 적으면 의뢰일 = 오늘, 이미 적은 줄은 그대로", () => {
    const r = fixDailyEdits([{ rowId: "d3", col: "I", text: "번역" }], {}, customers, now);
    expect(r.edits).toContainEqual({ rowId: "d3", col: "A", text: dailyDayLabel("2026-12-15") });
    const r2 = fixDailyEdits([{ rowId: "d3", col: "I", text: "번역" }], { "d3:N": "상담" }, customers, now);
    expect(r2.edits.some((e) => e.col === "A")).toBe(false);
  });
  it("업체명이 고객사 이름과 같으면 고객사 id, 아니면 지운다", () => {
    expect(fixDailyEdits([{ rowId: "d1", col: "D", text: "한빛상사" }], { "d1:A": "x" }, customers, now).keys).toEqual({ [cidKey("d1")]: "9" });
    expect(fixDailyEdits([{ rowId: "d1", col: "D", text: "새회사" }], { "d1:A": "x" }, customers, now).keys).toEqual({ [cidKey("d1")]: "" });
  });
});

describe("데일리리스트 서버", () => {
  it("사람마다 문서 하나 '@DAILY:<id>' — 표 구조 변경 없음", () => {
    expect(dailyDocOf("12")).toBe("@DAILY:12");
  });
  it("영업 업무 워크시트 탭과 경로", () => {
    const view = readFileSync("frontend/src/features/pmsheet/PmSheetView.tsx", "utf8");
    expect(view).toContain("['daily', '데일리리스트']");
    expect(view).toContain("KINDS.filter(([id]) => id !== 'daily')");
    const handler = readFileSync("lambdas/neotms/nodejs/neotms/neotms.handler.ts", "utf8");
    expect(handler).toContain('const SALES_DAILY = "/api/v0/sales-daily"');
  });
});
