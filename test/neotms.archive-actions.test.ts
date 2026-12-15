import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PmFreeRow } from "../frontend/src/apis/pmsheet.types";
import { firstEmptySlots, freeRowOfArchive, planLanding, rawOfShown } from "../frontend/src/features/pmsheet/archiveActions";

/* 완료 업무 [내 업무 이동]·[추가 업무] (팀장님 2026-12-02). */
const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const cols = [
  { key: "handoverAt", kind: "date", source: "readonly" },
  { key: "cusCodeName", kind: "text", source: "readonly" },
  { key: "task", kind: "combo", source: "row" },
  { key: "translator", kind: "picker", source: "tr" },
  { key: "trEday", kind: "date", source: "tr" },
  { key: "trTime", kind: "hour", source: "tr" },
  { key: "rvTime", kind: "hour", source: "rv" },
  { key: "jobEday", kind: "date", source: "job" },
  { key: "jobTime", kind: "hour", source: "job" },
  { key: "pmState", kind: "dropdown", source: "row" },
  { key: "prjCode", kind: "link", source: "readonly" },
  { key: "c:1", kind: "text", source: "custom" },
];
const row = {
  id: "9",
  jobId: "77",
  archivedAt: "2026-11-30T05:00:00Z",
  rowStyle: { bg: "#fff2cc" },
  cells: {
    handoverAt: { t: "11/20(목)" },
    cusCodeName: { t: "고객사", s: { bold: true } },
    task: { t: "번역" },
    translator: { t: "홍길동" },
    trEday: { t: "25/12/31(수)" },
    trTime: { t: "9:30" },
    rvTime: { t: "24" },
    jobEday: { t: "11/28(금)" },
    jobTime: { t: "18" },
    pmState: { t: "납품 완료" },
    prjCode: { t: "PR_0001" },
    "c:1": { t: "메모" },
  },
};

describe("보이던 글자 → 빈 줄 값", () => {
  test("날짜·시간", () => {
    expect(rawOfShown(cols[0], "11/20(목)", "2026-11-30T05:00:00Z")).toBe("2026-11-20");
    expect(rawOfShown(cols[4], "25/12/31(수)", "2026-11-30T05:00:00Z")).toBe("2025-12-31");
    expect(rawOfShown(cols[5], "9:30", "")).toBe("09:30");
    expect(rawOfShown(cols[5], "18", "")).toBe("18:00");
    expect(rawOfShown(cols[5], "24", "")).toBe("23:59");
    expect(rawOfShown(cols[1], "고객사", "")).toBe("고객사");
  });
});

describe("보관 행 → 빈 줄", () => {
  test("내 업무 이동(빈 줄): 값·서식 그대로, 행 서식은 칸마다", () => {
    const f = freeRowOfArchive({ ...row, jobId: null }, cols, 3, null);
    expect(f.pos).toBe(3);
    expect(f.values).toMatchObject({ handoverAt: "2026-11-20", translator: "홍길동", trTime: "09:30", jobTime: "18:00", pmState: "납품 완료", prjCode: "PR_0001", "c:1": "메모" });
    expect(f.styles?.cusCodeName).toEqual({ bg: "#fff2cc", bold: true });
    expect(f.styles?.task).toEqual({ bg: "#fff2cc" });
  });
  test("추가 업무: 인계일 오늘, 업무·번역가~D·시간 빈칸, 진행 상태 인계 수령, 비고 '* 추가 업무', 나머지·서식 그대로 (2026-12-15)", () => {
    const f = freeRowOfArchive(row, cols, 0, { today: "2026-12-02" });
    expect(f.values.handoverAt).toBe("2026-12-02");
    expect(f.values.pmState).toBe("인계 수령");
    expect(f.values.remark).toBe("* 추가 업무");
    for (const k of ["task", "translator", "trEday", "trTime", "rvTime", "jobEday", "jobTime"]) expect(f.values[k]).toBeUndefined();
    expect(f.values).toMatchObject({ cusCodeName: "고객사", prjCode: "PR_0001", "c:1": "메모" });
    expect(f.styles?.translator).toEqual({ bg: "#fff2cc" });
  });
});

describe("들어오는 행 자리 — 구분선 위 첫 전체 공란 행 (2026-12-15)", () => {
  const jobs = [
    { jobId: "1", ordNo: 0 },
    { jobId: "2", ordNo: 2 },
  ];
  test("색만 칠한 줄도 공란, 구분선 위에서 위부터", () => {
    const free: PmFreeRow[] = [
      { pos: 1, values: {}, styles: { remark: { bg: "#eee" } } },
      { pos: 3, values: { remark: "글" } },
      { pos: 5, values: {}, divider: "rainbow" as const },
    ];
    const p = planLanding(jobs, free, 2);
    expect(p.slots).toEqual([1, 4]);
    // 색만 칠한 줄은 자리를 내주고 사라진다
    expect(p.freeRows.find((f) => f.pos === 1)).toBeUndefined();
  });
  test("구분선 위에 공란이 없으면 구분선 바로 위에 끼우고 아래를 민다", () => {
    const free: PmFreeRow[] = [
      { pos: 1, values: { remark: "a" } },
      { pos: 3, values: {}, divider: "rainbow" as const },
      { pos: 4, values: { remark: "아래" } },
    ];
    const p = planLanding(jobs, free, 1);
    expect(p.slots).toEqual([3]);
    expect(p.freeRows.find((f) => f.divider)?.pos).toBe(4);
    expect(p.freeRows.find((f) => f.values.remark === "아래")?.pos).toBe(5);
  });
  test("구분선이 없으면 위에서부터 첫 공란, 없으면 맨 아래 다음", () => {
    expect(planLanding(jobs, [{ pos: 1, values: { remark: "a" } }], 2).slots).toEqual([3, 4]);
    expect(planLanding([], [], 1).slots).toEqual([0]);
  });
});

describe("비어 있는 첫 자리", () => {
  test("작업 행·글 있는 빈 줄을 건너뛰고 앞에서부터", () => {
    const jobs = [
      { jobId: "1", ordNo: 0 },
      { jobId: "2", ordNo: 2 },
      { jobId: "3", ordNo: null },
    ];
    // 0=작업1, 1=빈 줄(글), 2=작업2, 3=작업3(자리 없음 → 첫 빈 자리 3)
    expect(firstEmptySlots(jobs, [{ pos: 1, values: { remark: "x" } }, { pos: 5, values: {} }], 3)).toEqual([4, 5, 6]);
  });
});

describe("머리글 정렬은 구분선 위만 (2026-12-02)", () => {
  // sheetModel 은 화면 경로(@/)를 가져와 서버 tsc 에 넣을 수 없다 — 글자로 확인한다.
  test("unsorted 행은 정렬하지 않고 정렬한 행 아래에 자리 순서대로", () => {
    const m = read("frontend/src/features/pmsheet/sheetModel.ts");
    expect(m).toContain("const tail = fixed ? list.filter((r) => fixed.has(r.jobId)) : []");
    expect(m).toContain("list = [...(fixed ? list.filter((r) => !fixed.has(r.jobId)) : list)].sort(");
    expect(m).toContain("list.push(...tail)");
  });
});

describe("화면 연결", () => {
  test("완료 업무: 선택 열·이동 열·위 단추·확인 창(옮김/복사)", () => {
    const a = read("frontend/src/features/pmsheet/ArchiveSheet.tsx");
    expect(a).toContain('aria-label="모두 선택"');
    expect(a).toContain("i === moveAfter ? <th key=\"__move\">이동</th> : null");
    expect(a).toContain("onClick={() => void run('move', selected)}");
    expect(a).toContain("message: `${n}건을 내 업무에 복사합니다.`");
    expect(a).toContain("if (ordered.length > 0) await orderPmRows(owner, ordered)");
    expect(read("frontend/src/features/pmsheet/PmSheet.tsx")).toContain("unsorted: zoneSlots,");
  });
});

describe("승인된 PO 의 [보기] 는 옅은 파랑 (2026-12-02)", () => {
  test("번역가·감수자 칸 — 보기이고 PO 승인일 때만", () => {
    const s = read("frontend/src/features/pmsheet/PmSheet.tsx");
    expect(s).toContain("poOfGroup(row, column.spec.source === 'rv' ? 'rv' : 'tr')?.approved === true");
    expect(read("frontend/src/features/pmsheet/sheetCells.tsx")).toContain("cell.openApproved ? `${css.pickBtn} ${css.pickBtnApproved}` : cell.openMuted ? `${css.pickBtn} ${css.pickBtnMuted}` : css.pickBtn");
    expect(read("frontend/src/features/pmsheet/PmSheet.module.css")).toContain(".pickBtnApproved { background: #e3f0ff;");
  });
});

describe("행 통합 안내는 2초 뒤 사라짐 (2026-12-02)", () => {
  test("mergeProblem → onError(problem, 2000), fail 이 hideMs 뒤 지움", () => {
    expect(read("frontend/src/features/pmsheet/PmSheet.tsx")).toContain("if (problem) return onError(problem, 2000)");
    expect(read("frontend/src/features/pmsheet/PmSheetView.tsx")).toContain("window.setTimeout(() => setError((e) => (e === m ? null : e)), hideMs)");
  });
  // 모든 오류 알림은 2초 뒤 사라진다 (팀장님 2026-12-03) — 시트 알림 기본값과 공용 ErrorNotice.
  test("시트 오류 알림 기본 2초 · ErrorNotice 자동 숨김(불러오기 실패만 sticky)", () => {
    expect(read("frontend/src/features/pmsheet/PmSheetView.tsx")).toContain("const fail = (m: string, hideMs = ERROR_HIDE_MS) => {");
    const fb = read("frontend/src/shared/ui/Feedback.tsx");
    expect(fb).toContain("export const ERROR_HIDE_MS = 2000");
    // 2026-12-10: 떠 있는 알림(FloatingNotice)으로 — 오류는 ERROR_HIDE_MS 뒤 사라진다.
    expect(fb).toContain("<FloatingNotice tone=\"error\" id={text} ms={ERROR_HIDE_MS}");
  });
});
