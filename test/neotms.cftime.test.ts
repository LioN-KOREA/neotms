import { conditionalStyle, formulaProblem } from "../frontend/src/features/pmsheet/conditional";
import { DEFAULT_SHEET_CF } from "../frontend/src/features/pmsheet/cfDefaults";
import { googleSheetRules } from "../frontend/src/features/pmsheet/cfPresets";

/* 시간 열(T·E·D) 알림 — 오늘 것만, 지금 시 주황·지난 시 빨강, 진행 상태가 기준 이상이면 끈다 (팀장님 2026-12-16). */
const keys = ["trEday", "trTime", "rvEday", "rvTime", "jobEday", "jobTime", "pmState", "reviewer", "translator", "rvPo", "trPo", "remark"];
const labels = new Map(keys.map((k) => [k, k]));
const now = new Date(2026, 11, 16, 14, 20);
let n = 0;
const sets = [
  ["기본값", DEFAULT_SHEET_CF.rules],
  ["구글 시트 규칙", googleSheetRules(() => `g${String(++n)}`)],
] as const;

describe.each(sets)("시간 열 알림 — %s", (_name, rules) => {
  const bg = (col: string, dayKey: string, time: string, pmState: string, day = "2026-12-16") => {
    const row: Record<string, string> = { [dayKey]: day, [col]: time, pmState };
    return conditionalStyle({
      rules: [...rules],
      colKey: col,
      read: (k) => ({ raw: row[k] ?? "", shown: k === col ? time.slice(0, 2) : (row[k] ?? "") }),
      defaultKind: null,
      defaultState: null,
      defaults: false,
      now,
      labels,
    })?.bg;
  };

  test("수식이 모두 맞다", () => {
    for (const r of rules) for (const c of r.clauses) if (c.op === "formula") expect([r.name, formulaProblem(c.value ?? "", labels)]).toEqual([r.name, null]);
  });
  test.each([
    ["trTime", "trEday", ["", "인계 수령", "번역 의뢰", "번역 중"], ["번역 완", "감수 중", "납품 완료"]],
    ["rvTime", "rvEday", ["", "번역 완", "감수 의뢰", "감수 중"], ["감수 완", "후편집 중", "납품 대기"]],
    ["jobTime", "jobEday", ["", "감수 완", "후편집 중", "후편집 완"], ["납품 대기", "납품 완료"]],
  ])("%s", (col, dayKey, open, closed) => {
    for (const s of open) {
      expect([s, bg(col, dayKey, "14:00", s)]).toEqual([s, "#FF9900"]);
      expect([s, bg(col, dayKey, "10:00", s)]).toEqual([s, "#FF0000"]);
    }
    for (const s of closed) {
      for (const t of ["14:00", "10:00"]) expect([s, ["#FF9900", "#FF0000"].includes(bg(col, dayKey, t, s) ?? "")]).toEqual([s, false]);
    }
    expect(bg(col, dayKey, "16:00", "")).toBeUndefined();
    expect(bg(col, dayKey, "10:00", "", "2026-12-15")).toBeUndefined();
  });
});
