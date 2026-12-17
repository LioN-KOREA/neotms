// 영업 업무 워크시트 > 데일리리스트 (팀장님 2026-12-15) — 칸 배치·수익율·날짜·의뢰일 자동·업체명 ↔ 고객사 id.
import {
  buildDailyGrid,
  cidKey,
  dailyDayLabel,
  dailyPrefill,
  dailyStage,
  DAILY_LABELS,
  DAILY_MIN_ROWS,
  DAILY_STATES,
  fixDailyEdits,
  INQUIRY_KINDS,
  isDailyBaseCol,
  isDailyStickyKey,
  jobKey,
  normalizeDailyCols,
  pcodeKey,
  pidKey,
  pnameKey,
  profitRate,
  srcKey,
  tgtKey,
  WORK_TIP,
} from "../frontend/src/features/salesdaily/dailyListModel";
import { dailyDocOf } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsSalesDaily";
import { readFileSync } from "node:fs";

const customers = [
  { id: "7", name: "라이온코리아" },
  { id: "9", name: "한빛상사" },
];
const now = new Date("2026-12-15T03:00:00Z");

describe("데일리리스트 칸 배치", () => {
  it("머리글 17열(생성·A~O·PRCODE)과 적는 줄 50줄", () => {
    const rows = buildDailyGrid({ mayEdit: true, customers, now });
    expect(rows[0]!.cells.A!.text).toBe("의뢰일");
    expect(Object.values(rows[0]!.cells).slice(0, 17).map((c) => c.text)).toEqual(["생성", ...DAILY_LABELS, "PRCODE"]);
    expect(rows[0]!.cells.I!.tip).toBe(WORK_TIP);
    expect(rows[1]!.cells.I!.tip).toBe(WORK_TIP);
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
    // 업체명·담당자는 한 번 누르는 고르기 창 없이 직접 입력 + 회색 자동완성이다 (팀장님 2026-12-17).
    expect(d1.cells.D!.quick).toBeUndefined();
    expect(d1.cells.E!.quick).toBeUndefined();
  });
  it("수익율 — 소수 첫째 자리, 견적 없으면 빈 글", () => {
    expect(profitRate("3,000", "1,000")).toBe("66.7%");
    expect(profitRate("1000", "1200")).toBe("-20.0%");
    expect(profitRate("", "100")).toBe("");
    expect(profitRate("0", "0")).toBe("");
    expect(profitRate("1000", "")).toBe("");
  });
});

describe("데일리리스트 생성 열·PRCODE (팀장님 2026-12-17)", () => {
  const contacts = { "7": [{ name: "김영희", phone: "010-1111-2222", email: "kim@lion.kr" }, { name: "박철수", phone: "02-333-4444", email: "park@lion.kr" }] };
  it("열 순서 — 생성은 의뢰일 왼쪽, PRCODE 는 특이사항 오른쪽 (저장된 순서가 있어도)", () => {
    expect(normalizeDailyCols()[0]).toBe("GEN");
    expect(normalizeDailyCols().slice(-1)).toEqual(["PRC"]);
    const saved = normalizeDailyCols(["x1", "A", "B", "O", "x2", "C"]);
    expect(saved.indexOf("GEN")).toBe(saved.indexOf("A") - 1);
    expect(saved.indexOf("PRC")).toBe(saved.indexOf("O") + 1);
    expect(isDailyBaseCol("GEN") && isDailyBaseCol("PRC")).toBe(true);
    expect(isDailyBaseCol("x1")).toBe(false);
  });
  it("단계 — PR생성 → JOB생성 → 완료, 진행상태 뒤 ⓟ ⓙ 는 보이기만 한다", () => {
    const base = { "d1:C": "기존(메일)", "d1:D": "라이온코리아", [cidKey("d1")]: "7", "d1:M": "착수" };
    const cell = (v: Record<string, string>, c: string) => buildDailyGrid({ mayEdit: true, customers, contacts, values: v, now })[1]!.cells[c]!;
    expect(cell(base, "GEN").button).toEqual({ action: "gen", label: "PR생성", only: true });
    expect(cell(base, "M").tag).toBeUndefined();
    const withPr = { ...base, [pidKey("d1")]: "55", [pcodeKey("d1")]: "TRJ-26-001" };
    expect(cell(withPr, "GEN").button?.label).toBe("JOB생성");
    expect(cell(withPr, "PRC").text).toBe("TRJ-26-001");
    expect(cell(withPr, "PRC").href).toBe("/projects/55");
    expect(cell(withPr, "PRC").editable).toBe(false);
    expect(cell(withPr, "M").tag?.text).toBe("ⓟ");
    expect(cell(withPr, "M").text).toBe("착수");
    const done = { ...withPr, [jobKey("d1")]: "JOB-1" };
    expect(cell(done, "GEN").button?.label).toBe("완료");
    expect(cell(done, "M").tag?.text).toBe("ⓟ ⓙ");
    expect(cell(done, "M").text).toBe("착수");
    expect(dailyStage(done, "d1")).toBe("done");
  });
  it("프로젝트 연결 열쇠는 실행취소가 건드리지 않는 열쇠", () => {
    for (const k of [pidKey("d1"), pcodeKey("d1"), pnameKey("d1"), jobKey("d1")]) expect(isDailyStickyKey(k)).toBe(true);
    expect(isDailyStickyKey(cidKey("d1"))).toBe(false);
    expect(isDailyStickyKey("d1:D")).toBe(false);
  });
  it("담당자·연락처·메일주소는 고객사가 정해진 뒤에 — 이미 값이 있는 칸은 잠그지 않는다", () => {
    const rows = buildDailyGrid({ mayEdit: true, customers, contacts, values: { "d1:D": "새회사", "d2:E": "예전 담당", [cidKey("d3")]: "7" }, now });
    for (const c of ["E", "F", "G"]) expect(rows[1]!.cells[c]!.editable).toBe(false);
    expect(rows[2]!.cells.E!.editable).toBe(true);
    expect(rows[2]!.cells.F!.editable).toBe(false);
    for (const c of ["E", "F", "G"]) expect(rows[3]!.cells[c]!.editable).toBe(true);
  });
  it("그 고객사 담당자 이름·연락처·메일이 회색 자동완성", () => {
    const rows = buildDailyGrid({ mayEdit: true, customers, contacts, values: { [cidKey("d1")]: "7", "d1:E": "박철수" }, now });
    const c = rows[1]!.cells;
    expect(c.E!.complete).toEqual(["김영희", "박철수"]);
    // 이름이 맞는 담당자의 연락처·메일이 맨 앞.
    expect(c.F!.complete).toEqual(["02-333-4444", "010-1111-2222"]);
    expect(c.G!.complete).toEqual(["park@lion.kr", "kim@lion.kr"]);
    expect(rows[2]!.cells.E!.complete).toBeUndefined();
  });
  it("담당자 이름이 목록과 같으면 비어 있는 연락처·메일을 채운다 (이미 있으면 그대로)", () => {
    const keys = { [cidKey("d1")]: "7" };
    const r = fixDailyEdits([{ rowId: "d1", col: "E", text: "김영희" }], { "d1:A": "x", ...keys }, customers, now, contacts);
    expect(r.edits).toContainEqual({ rowId: "d1", col: "F", text: "010-1111-2222" });
    expect(r.edits).toContainEqual({ rowId: "d1", col: "G", text: "kim@lion.kr" });
    const r2 = fixDailyEdits([{ rowId: "d1", col: "E", text: "김영희" }], { "d1:A": "x", "d1:F": "02-999", ...keys }, customers, now, contacts);
    expect(r2.edits.some((e) => e.col === "F")).toBe(false);
    expect(r2.edits).toContainEqual({ rowId: "d1", col: "G", text: "kim@lion.kr" });
  });
  it("PR·JOB 창에 가져갈 정보 — 견적금액·예상원가는 뺀다", () => {
    const p = dailyPrefill(
      { "d1:A": "2026. 12. 15(화)", "d1:D": "라이온코리아", "d1:E": "김영희", "d1:H": "한국어 → 영어", "d1:I": "번역", "d1:J": "1000000", "d1:K": "500000", "d1:N": "급건", "d1:O": "서류 첨부", [cidKey("d1")]: "7", [srcKey("d1")]: "ko", [tgtKey("d1")]: "en,ja" },
      "d1",
      now,
    );
    expect(p).toMatchObject({ customerId: "7", customerName: "라이온코리아", contactName: "김영희", title: "라이온코리아 번역 한국어 → 영어", content: "급건", requestDay: "2026-12-15", source: "ko", targets: ["en", "ja"], memo: "서류 첨부" });
    expect(JSON.stringify(p)).not.toContain("1000000");
  });
});

describe("데일리리스트 탭 숨기기·순서 (팀장님 2026-12-17)", () => {
  const view = readFileSync("frontend/src/features/pmsheet/PmSheetView.tsx", "utf8");
  it("영업 탭은 내 업무·데일리리스트·완료 업무 순, 우클릭으로 묶음마다 숨기고 보인다 (개인 설정, DB 변경 없음)", () => {
    expect(view.indexOf("['daily', '데일리리스트']")).toBeLessThan(view.indexOf("['archive', '완료 업무']"));
    expect(view).toContain("useSaveOtherPms('hiddenDaily')");
    expect(view).toContain("데일리리스트 탭 숨기기");
    expect(view).toContain("onContextMenu={sales ? (e) => openTabMenu(e, null) : undefined}");
    expect(readFileSync("frontend/src/apis/pmsheet.api.ts", "utf8")).toContain("hiddenDaily?: string[]");
  });
});

describe("데일리리스트 흐름 창 연결 (소스)", () => {
  const sheet = readFileSync("frontend/src/features/salesdaily/SalesDailySheet.tsx", "utf8");
  it("프로젝트·작업을 만든 기록은 조용히 쓴다 (실행취소 목록에 올리지 않는다)", () => {
    expect(sheet).toContain("pnameKey(flow.rowId)]: p.prjName ?? prefill.title }, true)");
    expect(sheet).toContain("write('JOB생성', { [jobKey(flow.rowId)]: codes.join(',') }, true)");
    const grid = readFileSync("frontend/src/features/imcdash/ImcDashGrid.tsx", "utf8");
    expect(grid).toContain("if (!opts?.quiet)");
    expect(grid).toContain("spec.stickyKey");
  });
  it("직접 쳐서 고친 한 칸만 등록 창을 띄운다 — 붙여넣기·여러 칸 제외", () => {
    const grid = readFileSync("frontend/src/features/imcdash/ImcDashGrid.tsx", "utf8");
    expect(grid).toContain("edits.length === 1 && changes.length === 1");
    expect(grid).toContain("!pasteJustNow()");
  });
  it("행 우클릭 메뉴와 생성 열 단추가 같은 흐름", () => {
    expect(sheet).toContain("rowMenuItems=");
    expect(sheet).toContain("a.action === 'gen' ? startGen(a)");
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
