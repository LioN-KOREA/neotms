import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  conditionalStyle,
  formulaProblem,
  decodeFormula,
  encodeFormula,
  pickColumns,
  resolveDate,
  summarizeColumns,
  testRule,
} from "../frontend/src/features/pmsheet/conditional";
import { googleSheetRules } from "../frontend/src/features/pmsheet/cfPresets";
import { parseSheetDate } from "../frontend/src/features/pmsheet/sheetFormat";
import { evaluateFormula } from "../frontend/src/features/pmsheet/sheetFormula";

/* 조건부 서식 창 개편 (팀장님 2026-12-03). */
const NOW = new Date(2026, 11, 3, 10, 0);
const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const COLS = [
  { key: "rowNo", label: "행ID" },
  { key: "handoverAt", label: "인계일" },
  { key: "cusCodeName", label: "업체명" },
  { key: "task", label: "업무" },
  { key: "translator", label: "번역가" },
  { key: "trPo", label: "T-PO" },
];

describe("적용할 열 요약", () => {
  test("이어진 열은 ~, 떨어진 열은 ·", () => {
    expect(summarizeColumns([], COLS, true)).toBe("행 전체");
    expect(summarizeColumns(["rowNo", "cusCodeName"], COLS)).toBe("행ID·업체명");
    expect(summarizeColumns(["translator", "cusCodeName", "task"], COLS)).toBe("업체명~번역가");
    expect(summarizeColumns(["rowNo", "handoverAt", "translator", "trPo"], COLS)).toBe("행ID~인계일·번역가~T-PO");
    expect(summarizeColumns([], COLS)).toBe("고른 열 없음");
  });
});

describe("열 칸 누르기", () => {
  const order = COLS.map((c) => c.key);
  test("그냥 = 하나, Ctrl = 더하기·빼기, Shift = 이어서", () => {
    expect(pickColumns(order, ["task"], 1, null, { ctrl: false, shift: false })).toEqual(["handoverAt"]);
    expect(pickColumns(order, ["task"], 1, 3, { ctrl: true, shift: false })).toEqual(["task", "handoverAt"]);
    expect(pickColumns(order, ["task", "handoverAt"], 3, 1, { ctrl: true, shift: false })).toEqual(["handoverAt"]);
    expect(pickColumns(order, ["rowNo"], 4, 2, { ctrl: false, shift: true })).toEqual(["cusCodeName", "task", "translator"]);
    expect(pickColumns(order, ["rowNo"], 4, 2, { ctrl: true, shift: true })).toEqual(["rowNo", "cusCodeName", "task", "translator"]);
  });
});

describe("기준일 입력", () => {
  test("오늘 기준 (=today()+1 포함)", () => {
    expect(resolveDate("today", NOW)).toBe("2026-12-03");
    expect(resolveDate("=today()+1", NOW)).toBe("2026-12-04");
    expect(resolveDate("TODAY() - 2", NOW)).toBe("2026-12-01");
    expect(resolveDate("today+3", NOW)).toBe("2026-12-06");
    expect(resolveDate("내일", NOW)).toBe("2026-12-04");
  });
  test("날짜 여러 모양", () => {
    for (const v of ["1205", "12/05", "12-05", "20261205", "2026-12-05", "12월5일", "12월 5일", "12월 05일", "12월05일"]) {
      expect([v, resolveDate(v, NOW)]).toEqual([v, "2026-12-05"]);
    }
    expect(resolveDate("1월 5일", NOW)).toBe("2027-01-05"); // 연도 없으면 가장 가까운 해
    expect(resolveDate("아무거나", NOW)).toBeNull();
    expect(parseSheetDate("2026년 12월 5일", true, NOW)).toEqual({ ok: true, value: "2026-12-05" });
  });
});

describe("맞춤 수식", () => {
  const labels = new Map(COLS.map((c) => [c.label, c.key]));
  labels.set("납품일", "jobEday");
  const row: Record<string, { raw: string; shown: string }> = {
    task: { raw: "번역", shown: "번역" },
    jobEday: { raw: "2026-12-04", shown: "12/04(금)" },
    translator: { raw: "", shown: "" },
    trPo: { raw: "1,500", shown: "1,500" },
  };
  const cell = (k: string) => row[k] ?? { raw: "", shown: "" };
  const rule = (formula: string) => ({ id: "f", columns: ["task"], join: "and" as const, clauses: [{ op: "formula" as const, value: formula }], style: { bg: "#FF0000" } });

  test("같은 행의 열로 참·거짓", () => {
    expect(testRule(rule('=AND([업무]="번역", [납품일]<=TODAY()+1)'), "task", cell, NOW, labels)).toBe(true);
    expect(testRule(rule("=[납품일]<=TODAY()"), "task", cell, NOW, labels)).toBe(false);
    expect(testRule(rule('=ISBLANK([번역가])'), "task", cell, NOW, labels)).toBe(true);
    expect(testRule(rule('=CONTAINS([업무], "번")'), "task", cell, NOW, labels)).toBe(true);
    expect(testRule(rule('=[납품일]="12/04"'), "task", cell, NOW, labels)).toBe(true);
    expect(testRule(rule("=[T-PO]>1000"), "task", cell, NOW, labels)).toBe(true);
    expect(testRule(rule("=[없는 열]=1"), "task", cell, NOW, labels)).toBe(false);
  });
  test("날짜 계산", () => {
    expect(evaluateFormula("=TODAY()+1", () => "", NOW)).toEqual({ ok: true, value: "2026-12-04" });
    expect(evaluateFormula('=TODAY()-"2026-12-01"', () => "", NOW)).toEqual({ ok: true, value: 2 });
  });
  test("수식 검사", () => {
    expect(formulaProblem('=[업무]="번역"', labels)).toBeNull();
    expect(formulaProblem("=[없는 열]=1", labels)).toContain("없는 열");
    expect(formulaProblem("=AND(", labels)).not.toBeNull();
    expect(formulaProblem("", labels)).not.toBeNull();
  });
  test("입력한 모양대로 보이고, 열이 옮겨지거나 이름이 바뀌면 따라감", () => {
    const names = new Map(COLS.map((c) => [c.key, c.label]));
    const cols = { order: COLS.map((c) => c.key), labels, names };
    const stored = encodeFormula('=AND(D="번역", $E2<>"", [업체명]<>"C")', cols);
    expect(stored).toBe('=AND({L|task||}="번역", {L|translator|$|2}<>"", {N|cusCodeName}<>"C")');
    expect(decodeFormula(stored, cols)).toBe('=AND(D="번역", $E2<>"", [업체명]<>"C")');
    // 업무 앞에 열이 하나 끼어들고, 업체명 이름이 바뀜
    const moved = { order: ["rowNo", "handoverAt", "cusCodeName", "new", "task", "translator", "trPo"], labels, names: new Map([...names, ["cusCodeName", "고객사"]]) };
    expect(decodeFormula(stored, moved)).toBe('=AND(E="번역", $F2<>"", [고객사]<>"C")');
    // 숨긴 열은 [이름]으로
    expect(decodeFormula(stored, { ...cols, order: cols.order.filter((k) => k !== "task") })).toBe('=AND([업무]="번역", $D2<>"", [업체명]<>"C")');
    // 저장 글 그대로 계산
    expect(testRule(rule(stored), "task", cell, NOW, labels)).toBe(false); // 번역가가 비어 있음
    expect(testRule(rule(encodeFormula('=AND(D="번역", ISBLANK(E))', cols)), "task", cell, NOW, labels)).toBe(true);
    expect(formulaProblem(stored, labels)).toBeNull();
    expect(formulaProblem("={L|gone||}=1", labels)).toContain("지워진 열");
    // 함수 이름·따옴표 안은 그대로
    expect(encodeFormula('=OR(C="D")', cols)).toBe('=OR({L|cusCodeName||}="D")');
  });
});

describe("규칙 우선순위 — 가장 위의 규칙 하나만 (팀장님 (나))", () => {
  test("겹치면 위 규칙 서식만, 기본 규칙은 빈 속성만 채움", () => {
    const cell = () => ({ raw: "2026-12-03", shown: "12/03(목)" });
    const top = { id: "1", columns: ["jobEday"], join: "and" as const, clauses: [{ op: "notEmpty" as const }], style: { bg: "#111111" } };
    const below = { id: "2", columns: ["jobEday"], join: "and" as const, clauses: [{ op: "notEmpty" as const }], style: { fg: "#222222", bold: true } };
    expect(conditionalStyle({ rules: [top, below], colKey: "jobEday", read: cell, defaultKind: null, defaultState: null, defaults: true, now: NOW })).toEqual({ bg: "#111111" });
    expect(conditionalStyle({ rules: [below, top], colKey: "jobEday", read: cell, defaultKind: null, defaultState: null, defaults: true, now: NOW })).toEqual({ fg: "#222222", bold: true });
    expect(conditionalStyle({ rules: [top], colKey: "jobEday", read: cell, defaultKind: "date", defaultState: "today", defaults: true, now: NOW })).toEqual({ bg: "#111111", fg: "#FFFFFF", bold: true });
  });
});

describe("창 연결", () => {
  test("열 칸·요약·맞춤 수식·끌기·팔레트·테두리", () => {
    const m = read("frontend/src/features/pmsheet/PmSheetModals.tsx");
    expect(m).toContain("<ColumnCells columns={props.columns}");
    expect(m).toContain("summarizeColumns(rule.columns, props.columns, rule.wholeRow)");
    expect(m).toContain('<option value="">(적용할 열의 각 칸 자기 값)</option>');
    expect(m).toContain("updateClause(rule, ci, { value: encodeFormula(text, formulaCols) })");
    expect(m).toContain("decodeFormula(rule.clauses[ci]?.value ?? '', formulaCols)");
    expect(m).toContain("draggable");
    expect(m).not.toContain('type="color"');
    expect(m).toContain('title="테두리 색"');
    expect(read("frontend/src/features/pmsheet/PmSheet.tsx")).toContain("labels: condLabels,");
  });
});

describe("구글 시트 규칙 묶음 (김재윤 탭, 2026-12-03)", () => {
  let n = 0;
  const rules = googleSheetRules(() => `g${String(++n)}`);
  const keys = ["rowNo", "handoverAt", "cusCodeName", "cusMgrName", "prjMgrName", "lang", "task", "translator", "trVolume", "trPo", "trEday", "trTime", "reviewer", "rvVolume", "rvPo", "rvEday", "rvTime", "jobEday", "jobTime", "pmState", "remark", "backup", "prjCode", "path"];
  const labels = new Map(keys.map((k) => [k, k]));
  const now = new Date(2026, 11, 3, 14, 20);
  const styleOf = (row: Record<string, string>, col: string) =>
    conditionalStyle({
      rules,
      colKey: col,
      read: (k) => ({ raw: row[k] ?? "", shown: row[k] === "14:00" ? "14" : row[k] === "11:00" ? "11" : (row[k] ?? "") }),
      defaultKind: null,
      defaultState: null,
      defaults: false,
      now,
      labels,
    });

  test("수식이 모두 맞다", () => {
    expect(rules.length).toBe(40);
    for (const r of rules) for (const c of r.clauses) if (c.op === "formula") expect([r.name, formulaProblem(c.value ?? "", labels)]).toEqual([r.name, null]);
  });
  test("상태별 범위·날짜·시간·PO", () => {
    const row = { pmState: "번역 중", translator: "홍길동", trPo: "", trEday: "2026-12-03", trTime: "14:00", jobEday: "2026-12-05" };
    expect(styleOf(row, "trPo")).toEqual({ bg: "#FF0000" }); // 번역가 있는데 PO 없음
    expect(styleOf({ ...row, trPo: "-" }, "trPo")).toBeNull(); // 타 발행·직접 입력 '-' 는 칠하지 않음 (2026-12-29)
    expect(styleOf(row, "trEday")).toEqual({ bg: "#FF9900", fg: "#FFFFFF", bold: true }); // 오늘 도착
    expect(styleOf(row, "trTime")).toEqual({ bg: "#FF9900", fg: "#FFFFFF", bold: true }); // 지금 14시
    expect(styleOf(row, "translator")).toEqual({ bg: "#669DF0" }); // 번역 중 A~H
    expect(styleOf(row, "trVolume")).toBeNull(); // H 다음은 안 칠함
    expect(styleOf({ ...row, trPo: "발행", trTime: "11:00" }, "trTime")).toEqual({ bg: "#FF0000", fg: "#FFFFFF", bold: true }); // 지난 시각
    expect(styleOf({ pmState: "납품 완료", jobEday: "2026-12-01" }, "jobEday")).toEqual({ bg: "#CCCCCC" });
    expect(styleOf({ pmState: "납품 대기", jobEday: "2026-12-01" }, "jobEday")).toEqual({ bg: "#BACFA6" });
    expect(styleOf({ pmState: "배포 대기" }, "pmState")).toEqual({ bg: "#E6C4CD" });
    expect(styleOf({ pmState: "감수 중", remark: "협업 건" }, "remark")).toEqual({ bg: "#46BDC6" });
  });
  test("구글 수식 모양 그대로 ($T:$T, SEARCH, HOUR(NOW()))", () => {
    const cols = { order: keys, labels: new Map<string, string>(), names: new Map(keys.map((k) => [k, k])) };
    const stored = encodeFormula('=ISNUMBER(SEARCH("완료", $T:$T))', cols);
    expect(stored).toBe('=ISNUMBER(SEARCH("완료", {L|pmState|$|:$T}))');
    expect(decodeFormula(stored, { ...cols, order: ["new", ...keys] })).toBe('=ISNUMBER(SEARCH("완료", $U:$U))');
    const read = (k: string) => (k === "pmState" ? { raw: "납품 완료", shown: "납품 완료" } : k === "trTime" ? { raw: "14:00", shown: "14" } : { raw: "", shown: "" });
    const r = (f: string) => ({ id: "x", columns: ["rowNo"], join: "and" as const, clauses: [{ op: "formula" as const, value: encodeFormula(f, cols) }], style: {} });
    expect(testRule(r('=ISNUMBER(SEARCH("완료", $T:$T))'), "rowNo", read, now, labels)).toBe(true);
    expect(testRule(r("=$L:$L=HOUR(NOW())"), "rowNo", read, now, labels)).toBe(true);
  });
});

describe("빈 줄에도 조건부 서식 (2026-12-03)", () => {
  test("직접 입력한 행도 같은 규칙으로 — 진행 상태를 바꾸면 다른 열까지", () => {
    const s = read("frontend/src/features/pmsheet/PmSheet.tsx");
    expect(s).toContain("read: freeRead,");
    expect(s).toContain("const st = mergeStyle(freeCf(c), stateStyleFor(entry.values.pmState, c.key, columnOrder, stateDefs), own, c.style)");
  });
});
