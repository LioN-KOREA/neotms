// 대시보드(MICE) (팀장님 2026-12-14, db/043) — 머리 두 줄·칸 배치·고치는 사람.
import { buildMiceGrid, contractCents, MICE_KINDS, monthDay, normalizeMiceCols } from "../frontend/src/features/micedash/miceDashModel";
import type { MiceDashProject } from "../frontend/src/apis/miceDashboard.types";
import { mayEditMiceDash, MICE_DASH_DOC } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsMiceDashboard";
import { NEOTMS_PERMISSIONS, NEOTMS_PERMISSION_DASHBOARD_MICE_READ } from "../lambdas/neotms/nodejs/auth/NeotmsAuthorities";
import { readFileSync } from "node:fs";

const proj = (id: string, extra: Partial<MiceDashProject> = {}): MiceDashProject => ({
  id,
  prjCode: `TRJ_00000${id}`,
  prjName: `행사${id}`,
  customer: `기관${id}`,
  pmId: null, extraPmIds: [], soleJobId: null, pmName: "총괄",
  extraPmNames: ["가", "나"],
  sday: "2026-03-01",
  eday: "2026-05-31",
  periods: [
    { start: "2026-03-04", end: "2026-03-04" },
    { start: "2026-03-10", end: "2026-03-12" },
  ],
  path: "\\\\nas\\MICE\\행사",
  contact: { dept: "총무과", name: "홍길동", position: "주무관", phone: "02-123-4567", email: "a@b.kr" },
  salesSupply: "1000000",
  salesVat: "100000",
  costSupply: "0",
  costIncl: "0",
  issuedSupply: "0",
  ...extra,
});

describe("대시보드(MICE) 칸 배치", () => {
  const rows = buildMiceGrid({ incl: true, mayEdit: true, projects: [proj("1")], values: { "p:1:C": "행사", "p:1:R": "1500000" } });
  const head = rows[0]!;
  const head2 = rows[1]!;
  const p = rows.find((r) => r.id === "p:1")!;

  it("머리 1행은 상위 구분을 합치고, 없는 열은 두 줄을 세로로 합친다", () => {
    expect(head.cells["C"]).toMatchObject({ text: "용역 정보", colspan: 6 });
    expect(head.cells["J"]).toMatchObject({ text: "행사일시", colspan: 2 });
    expect(head.cells["M"]).toMatchObject({ text: "발주기관 담당자", colspan: 4 });
    expect(head.cells["R"]).toMatchObject({ text: "지급현황", colspan: 4 });
    expect(head.cells["A"]).toMatchObject({ text: "순번", down: 2 });
    expect(head.cells["W"]).toMatchObject({ text: "TMS", down: 2 });
    expect(head2.cells["D"]!.text).toBe("발주기관");
    expect(head2.cells["N"]!.text).toBe("담당자명·직급");
  });

  it("프로젝트 줄 — 계약금액은 부가세 포함, 일자는 m월 d일 줄바꿈, 담당PM 쉼표, 경로 복사, TMS 링크", () => {
    expect(p.cells["F"]!.text).toBe("1,100,000");
    expect(p.cells["J"]!.text).toBe("3월 4일\n3월 10일");
    expect(p.cells["K"]!.text).toBe("3월 4일\n3월 12일");
    expect(p.lines).toBe(2);
    expect(p.cells["L"]!.text).toBe("가, 나");
    expect(p.cells["N"]!.text).toBe("홍길동 주무관");
    expect(p.cells["Q"]!.copy).toBe("\\\\nas\\MICE\\행사");
    expect(p.cells["W"]).toMatchObject({ text: "TRJ_000001", href: "/projects/1" });
  });

  it("사람이 적는 칸 — 구분 드롭다운·지급현황 쉼표", () => {
    expect(p.cells["C"]).toMatchObject({ text: "행사", editable: true, choices: MICE_KINDS });
    expect(p.cells["R"]!.text).toBe("1,500,000");
    expect(p.cells["R"]!.raw).toBe("1500000");
    expect(p.cells["I"]!.editable).toBe(true);
    expect(p.cells["F"]!.editable).toBe(false);
  });

  it("보기 전용이면 고칠 칸이 없다", () => {
    const ro = buildMiceGrid({ incl: true, mayEdit: false, projects: [proj("1")] });
    expect(ro.find((r) => r.id === "p:1")!.cells["C"]!.editable).toBe(false);
  });

  it("열은 A~W 를 지키고 적어도 26열", () => {
    const cols = normalizeMiceCols(["B", "A"]);
    expect(cols.slice(0, 3)).toEqual(["B", "A", "C"]);
    expect(cols.length).toBe(26);
    expect(cols[23]).toBe("x1");
  });

  it("도움 함수", () => {
    expect(monthDay("2026-03-04")).toBe("3월 4일");
    expect(contractCents({ salesSupply: "10", salesVat: "1" })).toBe(1100n);
  });
});

describe("대시보드(MICE) 권한", () => {
  const who = (over: Record<string, unknown>) =>
    ({ roleCode: "X", roleName: null, isSuperuser: false, attributes: new Set<string>(), permissions: new Set<string>(), ...over }) as unknown as Parameters<typeof mayEditMiceDash>[0];
  it("세부 권한 'MICE 업무 워크시트'와 시스템관리자만 고친다 (db/051 — 속성·역할 이름은 더 안 본다)", () => {
    expect(mayEditMiceDash(who({ permissions: new Set(["NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET"]) }))).toBe(true);
    expect(mayEditMiceDash(who({ isSuperuser: true }))).toBe(true);
    expect(mayEditMiceDash(who({ roleName: "MICE" }))).toBe(false);
    expect(mayEditMiceDash(who({ attributes: new Set(["NEOTMS_USER_ATTRIBUTE_MICE"]) }))).toBe(false);
    expect(mayEditMiceDash(who({ roleName: "PM" }))).toBe(false);
  });
  it("문서 열쇠는 팀 이름과 겹치지 않는다", () => {
    expect(MICE_DASH_DOC.startsWith("@")).toBe(true);
  });
  it("새 권한이 목록과 db/043 CHECK 에 있다", () => {
    expect(NEOTMS_PERMISSIONS).toContain(NEOTMS_PERMISSION_DASHBOARD_MICE_READ);
    /*
     * 어휘는 이제 한 군데다 — 001 의 ck_sys_role_permission. 전에는 권한을 더한 마이그레이션마다
     * CHECK 를 다시 만들어서 "지금의 전체 목록"이 마지막 파일이었고, 시험이 그게 어느 파일인지
     * 알고 있어야 했다.
     */
    // db/006 부터는 그 파일의 CHECK 가 최신 목록이다 (001 은 고치지 않는다 — 진우 2026-12-31).
    const sql = readFileSync("db/006_fixed_arbitrary_fx_rate.sql", "utf8");
    for (const p of NEOTMS_PERMISSIONS) expect(sql).toContain(`'${p}'`);
  });
});

describe("대시보드 수식 주소가 줄을 따라간다 (2026-12-14)", () => {
  const { encodeRowRefs, decodeRowRefs, remapFormulaColumns } = require("../frontend/src/features/imcsheet/imcFormula") as typeof import("../frontend/src/features/imcsheet/imcFormula");
  test("행 번호를 행 ID 로 저장했다가 새 번호로 되돌린다", () => {
    const ids = ["head", "head2", "p:1", "p:2", "t:0"];
    const enc = encodeRowRefs('=SUM(R3:R4)+$S$5&"A1"', (n) => ids[n - 1]);
    expect(enc).toBe('=SUM(R⟦p:1⟧:R⟦p:2⟧)+$S$⟦t:0⟧&"A1"');
    // 프로젝트 하나가 p:1 앞에 끼면 한 줄씩 밀린다
    const now = ["head", "head2", "p:9", "p:1", "p:2", "t:0"];
    expect(decodeRowRefs(enc, (id) => { const i = now.indexOf(id); return i < 0 ? undefined : i + 1; })).toBe('=SUM(R4:R5)+$S$6&"A1"');
    // 가리키던 줄이 없어지면 #REF!
    expect(decodeRowRefs("=R⟦p:x⟧", () => undefined)).toBe("=#REF!");
    // 열 옮기기도 그대로 된다
    expect(remapFormulaColumns(enc, { R: "T" })).toBe('=SUM(T⟦p:1⟧:T⟦p:2⟧)+$S$⟦t:0⟧&"A1"');
  });

  test("buildMiceGrid 가 저장된 주소를 지금 줄 번호로 계산한다", () => {
    const rows1 = buildMiceGrid({ projects: [proj("1")], mayEdit: true, colOrder: undefined, values: {} } as never);
    const tailId = rows1.find((r) => r.id === "t:0")!.id;
    const values = { [`p:1:R`]: "100", [`${tailId}:R`]: "=R⟦p:1⟧*2" } as Record<string, string>;
    const rows = buildMiceGrid({ projects: [proj("0", { sday: "2026-01-01" }), proj("1")], mayEdit: true, values } as never);
    const t0 = rows.findIndex((r) => r.id === "t:0");
    const p1 = rows.findIndex((r) => r.id === "p:1");
    expect(rows[t0]!.cells.R!.raw).toBe(`=R${String(p1 + 1)}*2`);
    expect(rows[t0]!.cells.R!.text).toBe("200");
  });
});
