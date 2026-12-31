// 대시보드(IMC) (팀장님 2026-12-09, db/037) — 칸 배치·금액·정렬·팀/권한.
import { buildDashGrid, DASH_TAIL_ROWS, dashKey, normalizeDashCols, dashTotals, projectMoney, rateText, shortDay, sortDashProjects, weekLabel } from "../frontend/src/features/imcdash/imcDashModel";
import { withLead } from "../frontend/src/features/projects/leadPm";
import type { ImcDashProject } from "../frontend/src/apis/imcDashboard.types";
import * as v from "valibot";
import { ImcSheetFormatPatchSchema } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcSheet";
import { mayEditImcDash, pickTeam } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcDashboard";
import { readDashFormat } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcDashboard.dbops";

const proj = (id: string, extra: Partial<ImcDashProject> = {}): ImcDashProject => ({
  id,
  prjCode: `WPJ_00000${id}`,
  prjName: `과업${id}`,
  prjState: "진행",
  customer: `기관${id}`,
  sday: "2026-01-0" + id,
  eday: "2026-12-31",
  pmName: "김하연",
  pmId: "7",
  memberNames: ["김하연", "이승민"],
  touched: "2026-12-09",
  salesSupply: "1000000",
  salesVat: "100000",
  costSupply: "600000",
  costIncl: "640000",
  issuedSupply: "500000",
  done: false,
  ...extra,
});

describe("대시보드(IMC) 금액", () => {
  it("공급가와 부·포", () => {
    const p = proj("1");
    expect(projectMoney(p, false)).toEqual({ sales: 100000000n, cost: 60000000n, profit: 40000000n, issued: 50000000n });
    // 부·포: 수주 = 공급가 + 세액, 원가 = 지출금액, 발생 = 공급가 + 10%
    expect(projectMoney(p, true)).toEqual({ sales: 110000000n, cost: 64000000n, profit: 46000000n, issued: 55000000n });
  });
  it("수익률은 정수 %, 수주 0 이면 빈 글", () => {
    expect(rateText(40n, 100n)).toBe("40%");
    expect(rateText(1n, 3n)).toBe("33%");
    expect(rateText(5n, 0n)).toBe("");
  });
  it("위쪽 숫자 칸 합계", () => {
    const t = dashTotals([proj("1"), proj("2", { costSupply: "1500000" })], false);
    expect(t.sales).toBe(200000000n);
    expect(t.cost).toBe(210000000n);
    expect(t.profit).toBe(-10000000n);
    expect(t.rate).toBe("-5%");
  });
});

describe("대시보드(IMC) 칸 배치", () => {
  const projects = [
    proj("1", { sday: "2026-03-01" }),
    proj("2", { sday: "2026-01-01" }),
    proj("3", { done: true, prjState: "완료", eday: "2026-06-30" }),
    proj("4", { done: true, prjState: "종료", eday: "2026-09-30" }),
  ];
  it("진행 중은 시작일 순, 완료는 종료일 늦은 순", () => {
    expect(sortDashProjects(projects).map((p) => p.id)).toEqual(["2", "1", "4", "3"]);
  });
  it("제목·머리·완료 표시·합계·참여인력·메모/휴가", () => {
    const rows = buildDashGrid({
      team: "IMC 2팀",
      when: "12월 2주차",
      projects,
      members: [{ id: "7", name: "김하연", position: null }],
      incl: false,
      mayEdit: true,
      values: { "w:2:J": "3/3 사진촬영", "v:7:J": "2/10 반차", "psum:K": "=1+2" },
    });
    expect(rows[0]!.cells.A!.text).toBe("IMC 2팀 프로젝트 관리 현황 (12월 2주차)");
    expect(rows[0]!.cells.A!.colspan).toBe(11);
    expect(rows[1]!.cells.H!.text).toBe("수주 금액 (공급가)");
    const p = rows.filter((r) => r.kind === "proj");
    expect(p.map((r) => r.cells.A!.text)).toEqual(["1", "2", "완료", "완료"]);
    expect(p[2]!.done).toBe(true);
    expect(p[2]!.cells.A!.base.fg).toBe("#0070C0");
    expect(p[0]!.cells.E!.text).toBe("40%");
    expect(p[0]!.cells.C!.text).toBe("12/9");
    expect(p[0]!.cells.K!.href).toBe("/projects/2");
    expect(p[0]!.cells.D!.href).toBe("/workspace/imc?s=7&p=2");
    expect(p.every((r) => !r.cells.H!.editable)).toBe(true);
    const sum = rows.find((r) => r.kind === "psum")!;
    expect(sum.cells.H!.text).toBe("4,000,000");
    expect(sum.cells.K!.text).toBe("3");
    // 참여인력 — 진행 중만
    const work = rows.filter((r) => r.kind === "work");
    expect(work.map((r) => r.id)).toEqual(["w:2", "w:1"]);
    expect(work[0]!.cells.G!.text).toBe("김하연, 이승민");
    expect(work[0]!.cells.I!.text).toBe("2");
    expect(work[0]!.cells.J!.text).toBe("3/3 사진촬영");
    expect(work[0]!.cells.J!.editable).toBe(true);
    // 휴가 — 사람을 따라가는 열쇠
    const memo = rows.filter((r) => r.kind === "memo");
    expect(memo.length).toBe(8);
    expect(memo[0]!.cells.I!.text).toBe("김하연");
    expect(dashKey(memo[0]!, "J")).toBe("v:7:J");
    expect(memo[0]!.cells.J!.text).toBe("2/10 반차");
    expect(dashKey(memo[0]!, "A")).toBe("m:0:A");
  });
  it("L열부터 자유 열 · 메모 한 칸 · 휴가 칸 왼쪽 · 아래 빈 줄 (팀장님 2026-12-14)", () => {
    const rows = buildDashGrid({
      team: "팀",
      when: "",
      projects,
      members: [{ id: "7", name: "김하연", position: null }],
      incl: false,
      mayEdit: true,
      values: { "title:x1": "=1+1", "m:0:A": "첫 줄" },
    });
    // A~Z 26열, L 은 첫 자유 열 x1
    expect(normalizeDashCols(undefined)).toHaveLength(26);
    expect(normalizeDashCols(undefined)[11]).toBe("x1");
    expect(normalizeDashCols(["A", "x1", "x3"]).slice(0, 3)).toEqual(["A", "x1", "x3"]);
    expect(new Set(normalizeDashCols(["A", "x1", "x3"])).size).toBe(26);
    expect(rows[0]!.cells.x1!.editable).toBe(true);
    expect(rows[0]!.cells.x1!.text).toBe("2");
    const memo = rows.filter((r) => r.kind === "memo");
    expect(memo[0]!.cells.A!.down).toBe(memo.length);
    expect(memo[0]!.cells.A!.colspan).toBe(8);
    expect(memo[0]!.cells.A!.base).toEqual({ align: "left", valign: "top", wrap: "wrap" });
    expect(memo[0]!.cells.A!.text).toBe("첫 줄");
    expect(memo[1]!.cells.A!.editable).toBe(false);
    expect(memo[0]!.cells.J!.base.align).toBe("left");
    expect(memo[0]!.cells.J!.colspan).toBe(2);
    const tail = rows.filter((r) => r.id.startsWith("t:"));
    expect(tail).toHaveLength(DASH_TAIL_ROWS);
    expect(tail[0]!.cells.A!.editable).toBe(true);
  });
  it("부·포 머리 · 보기 전용이면 자유 칸도 잠김", () => {
    const rows = buildDashGrid({ team: "팀", when: "", projects, members: [], incl: true, mayEdit: false });
    expect(rows[1]!.cells.H!.text).toBe("수주 금액 (부·포)");
    expect(rows.find((r) => r.kind === "work")!.cells.J!.editable).toBe(false);
  });
  it("자유 행·지운 빈 줄", () => {
    const rows = buildDashGrid({ team: "팀", when: "", projects, members: [], incl: false, mayEdit: true, extraRows: [{ id: "ex:1", after: "psum" }], hiddenRows: ["gap1"] });
    const i = rows.findIndex((r) => r.id === "psum");
    expect(rows[i + 1]!.id).toBe("ex:1");
    expect(rows.some((r) => r.id === "gap1")).toBe(false);
  });
});

describe("대시보드(IMC) 날짜 글", () => {
  it("짧은 날짜 · 주차", () => {
    expect(shortDay("2026-02-05")).toBe("2/5");
    expect(shortDay(null)).toBe("");
    // 2026-12-01 은 화요일 → 1~6일 1주차, 7일(월)부터 2주차
    expect(weekLabel("2026-12-06")).toBe("12월 1주차");
    expect(weekLabel("2026-12-09")).toBe("12월 2주차");
  });
});

describe("대시보드(IMC) 팀·권한 (서버)", () => {
  it("팀 고르기 — 관리자만 남의 팀", () => {
    expect(pickTeam({ admin: false, ownTeams: ["IMC 2팀"] }, "IMC 1팀")).toBe("IMC 2팀");
    expect(pickTeam({ admin: true, ownTeams: [] }, "IMC 1팀")).toBe("IMC 1팀");
    expect(pickTeam({ admin: true, ownTeams: ["A"] }, "")).toBe("A");
    expect(pickTeam({ admin: false, ownTeams: [] }, null)).toBeNull();
  });
  // 국장 (팀장님 2026-12-31) — staff.mgr_team 에 'MICE 1팀, MICE 2팀' 처럼 쉼표로 적혀 있다.
  it("여러 팀에 걸쳐 있으면 그 중에서 고른다 — 첫 팀이 기본", () => {
    const kukjang = { admin: false, ownTeams: ["MICE 1팀", "MICE 2팀"] };
    expect(pickTeam(kukjang, null)).toBe("MICE 1팀");
    expect(pickTeam(kukjang, "MICE 2팀")).toBe("MICE 2팀");
    expect(pickTeam(kukjang, " MICE 2팀 ")).toBe("MICE 2팀");
    // 내 팀이 아니면 무시하고 첫 팀 — 주소에 남은 예전 ?team= 이 거절로 보이면 안 된다.
    expect(pickTeam(kukjang, "IMC 1팀")).toBe("MICE 1팀");
  });
  it("고치기 — 그 팀 사람과 관리자", () => {
    expect(mayEditImcDash({ admin: false, ownTeams: ["A"] }, "A")).toBe(true);
    expect(mayEditImcDash({ admin: false, ownTeams: ["A"] }, "B")).toBe(false);
    expect(mayEditImcDash({ admin: true, ownTeams: [] }, "B")).toBe(true);
    // 여러 팀이면 그 팀들의 문서를 모두 고칠 수 있다.
    expect(mayEditImcDash({ admin: false, ownTeams: ["MICE 1팀", "MICE 2팀"] }, "MICE 2팀")).toBe(true);
    expect(mayEditImcDash({ admin: false, ownTeams: ["MICE 1팀", "MICE 2팀"] }, "IMC 1팀")).toBe(false);
  });
  it("팀 문서 읽기 — 모양이 어긋난 값은 버림", () => {
    const f = readDashFormat({ cells: { "m:0:A": { v: "메모" } }, cols: { A: 60, B: "x" }, extraRows: [{ id: "ex:1", after: "psum" }, { id: 3 }], estimate: {} });
    expect(f.cells["m:0:A"]).toEqual({ v: "메모" });
    expect(f.cols).toEqual({ A: 60 });
    expect(f.extraRows).toEqual([{ id: "ex:1", after: "psum" }]);
    expect("estimate" in f).toBe(false);
    expect(readDashFormat(null)).toEqual({ cells: {}, cols: {} });
  });
  it("행 높이(rowH) — 숫자만 읽고, 없으면 칸 자체를 안 둔다", () => {
    expect(readDashFormat({ rowH: { p1: 40, p2: "x" } }).rowH).toEqual({ p1: 40 });
    expect("rowH" in readDashFormat({ cells: {} })).toBe(false);
  });
  it("행 높이 저장 모양 — 범위 밖 높이와 너무 많은 행은 거절", () => {
    expect(v.safeParse(ImcSheetFormatPatchSchema, { rowH: { p1: 40, p2: null } }).success).toBe(true);
    expect(v.safeParse(ImcSheetFormatPatchSchema, { rowH: { p1: 2 } }).success).toBe(false);
    expect(v.safeParse(ImcSheetFormatPatchSchema, { rowH: { p1: 5000 } }).success).toBe(false);
    expect(v.safeParse(ImcSheetFormatPatchSchema, { rowH: Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`r${String(i)}`, 30])) }).success).toBe(false);
  });
});

describe("IMC·MICE 프로젝트 창 총괄PM·담당PM (팀장님 2026-12-09)", () => {
  const a = { id: "1", title: "가" };
  const b = { id: "2", title: "나" };
  const c = { id: "3", title: "다" };
  it("총괄PM 을 고르면 담당PM 맨 앞에, 바꾸면 옛 총괄PM 자리를 새 사람으로", () => {
    expect(withLead([], null, a)).toEqual([a]);
    expect(withLead([a, c], a, b)).toEqual([b, c]);
    expect(withLead([c, b], null, b)).toEqual([b, c]);
    expect(withLead([a, c], a, null)).toEqual([c]);
  });
});

import { staffChanges } from "../lambdas/neotms/nodejs/neotms/staff/NeotmsStaffAdminManager";

describe("사용자 정보 수정 기록 (팀장님 2026-12-09, db/038)", () => {
  const base = { name: "김하연", nameEng: null, email: "a@x.com", phone: null, team: null, position: "매니저", roleName: "PM", roleId: "3", active: true };
  it("바뀐 칸만, 보이는 값으로", () => {
    expect(staffChanges(base, { ...base })).toEqual([]);
    expect(staffChanges(base, { ...base, team: " IMC 2팀 ", phone: "", position: "팀장" })).toEqual([
      { field: "팀", old: null, new: "IMC 2팀" },
      { field: "직위", old: "매니저", new: "팀장" },
    ]);
    expect(staffChanges(base, { ...base, roleId: null, roleName: null, active: false })).toEqual([
      { field: "역할", old: "PM", new: "(없음)" },
      { field: "사용 여부", old: "사용 중", new: "사용 중지" },
    ]);
  });
});
