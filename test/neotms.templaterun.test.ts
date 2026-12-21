// SPDX-License-Identifier: MIT
//
// 템플릿 프로젝트 생성 (팀장님 2026-12-18) — 옛 TMS 주간 프로젝트 생성의 이식.
// 이 일에서 틀리면 '조용히' 틀리는 것: 같은 프로젝트가 두 번 생기거나, 주말에 만들어지거나, 단가가 엉뚱한 줄에 붙거나,
// 이름이 비슷한 다른 번역가에게 PO 가 가는 것. 그래서 순서·중복 판단·이름 찾기를 화면 없이 시험한다.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  addDays,
  checkTemplate,
  codeByName,
  lookupRate,
  newCache,
  newTaskResult,
  nextWorkday,
  projectNameOf,
  runTask,
  workdaysFrom,
  type RunContext,
  type TemplateApi,
} from "../frontend/src/features/projects/templates/templateRun";
import type { ProjectTemplate } from "../frontend/src/apis/projectTemplate.types";

const codes = [
  { id: "1", code: "L10N", codeName: "L10N", codeEngName: null, codeParent: "PRJCAT", ordNo: 1, active: true },
  { id: "2", code: "FIELD_000001", codeName: "IT/기술", codeEngName: null, codeParent: "FIELD", ordNo: 1, active: true },
  { id: "3", code: "FIELD_000004", codeName: "관광 / 역사", codeEngName: null, codeParent: "FIELD", ordNo: 4, active: true },
  { id: "4", code: "WORK_000002", codeName: "번역", codeEngName: null, codeParent: "WORK", ordNo: 1, active: true },
  { id: "5", code: "WORK_000001", codeName: "감수", codeEngName: null, codeParent: "WORK", ordNo: 2, active: true },
  { id: "6", code: "WORK_000008", codeName: "PE", codeEngName: null, codeParent: "WORK", ordNo: 3, active: true },
  { id: "7", code: "LANG_000002", codeName: "영어", codeEngName: "ENG", codeParent: "LANG", ordNo: 1, active: true },
  { id: "8", code: "LANG_000001", codeName: "한국어", codeEngName: "KOR", codeParent: "LANG", ordNo: 2, active: true },
  { id: "9", code: "UNIT_000001", codeName: "단어수", codeEngName: "WORD", codeParent: "UNIT", ordNo: 1, active: true },
  { id: "10", code: "UNIT_000005", codeName: "시간", codeEngName: "TIME", codeParent: "UNIT", ordNo: 2, active: true },
] as never;

const staff = [
  { id: "11", name: "유재연" },
  { id: "12", name: "김준희" },
] as never;

const tpl = (over: Partial<ProjectTemplate> = {}): ProjectTemplate => ({
  id: "t1",
  key: "Spotify",
  label: "Spotify",
  group: "weekly",
  ordNo: 1,
  nameFmt: "{ymd}_Spotify 개",
  customerName: "Welocalize",
  coinCode: "EUR",
  cusMgrName: "Cecile Leducq",
  fieldName: "IT/기술",
  taskType: "번역",
  srcLang: "영어",
  tgtLang: "한국어",
  jobUnitPrice: null,
  leadPmName: "유재연",
  salesName: "김준희",
  poLines: [
    { translator: "라이온-박우진", work: "번역", unit: null, price: null },
    { translator: "라이온-박우진", work: "감수", unit: "시간", price: "14000" },
  ],
  active: true,
  ...over,
});

/** 서버를 흉내 낸다 — 만든 것을 기억해서, 두 번째 실행이 같은 것을 또 만드는지 볼 수 있다. */
function fakeApi() {
  const log: string[] = [];
  const projects: Array<{ id: string; prjName: string; prjCode: string }> = [];
  const jobs: Array<{ id: string; projectId: string; jobCode: string }> = [];
  const pos: Array<{ id: string; jobId: string; poCode: string; poApproved: boolean; input: Record<string, unknown> }> = [];
  const api: TemplateApi = {
    searchCustomers: async (n) => ({ items: [{ id: "c1", cusName: "Welocalize Inc" }, { id: "c2", cusName: n === "Welocalize" ? "Welocalize" : "x" }] as never }),
    searchTranslators: async (n) => ({ items: [{ id: "tr1", tranName: n === "라이온-박우진" ? n : "다른이름" }, { id: "tr9", tranName: "라이온-박우진2" }] as never }),
    translatorRates: async () => ({ items: [{ id: "r1", tranLaSeq: "1", workCode: "WORK_000002", slang: "LANG_000002", elang: "LANG_000001", unit: "UNIT_000001", coinCode: "EUR", cost: "0.1" }] as never }),
    findProjects: async () => ({ items: projects as never }),
    createProject: async (input) => {
      log.push("project");
      const p = { id: `p${projects.length + 1}`, prjName: input.prjName, prjCode: `LPJ${projects.length + 1}` };
      projects.push(p);
      (api as unknown as { lastProject: unknown }).lastProject = input;
      return p as never;
    },
    jobsOf: async (pid) => ({ items: jobs.filter((j) => j.projectId === pid) as never }),
    createJob: async (input) => {
      log.push("job");
      const j = { id: `j${jobs.length + 1}`, projectId: input.projectId, jobCode: `LJB${jobs.length + 1}` };
      jobs.push(j);
      (api as unknown as { lastJob: unknown }).lastJob = input;
      return j as never;
    },
    posOf: async (jid) => ({ items: pos.filter((p) => p.jobId === jid) as never }),
    createPo: async (input) => {
      log.push("po");
      const p = { id: `o${pos.length + 1}`, jobId: input.jobId, poCode: `SPO${pos.length + 1}`, poApproved: false, input: input as never };
      pos.push(p);
      return p as never;
    },
    approvePo: async (id) => {
      log.push(`approve:${id}`);
      pos.find((p) => p.id === id)!.poApproved = true;
    },
  };
  return { api, log, projects, jobs, pos };
}

const ctxOf = (api: TemplateApi, over: Partial<RunContext> = {}): RunContext => ({ api, codes, staff, leadPmId: null, cache: newCache(), ...over });

describe("날짜 — 옛 get_workdays / next_workday", () => {
  test("토·일은 건너뛰고 평일만 센다", () => {
    // 2026-12-18 은 금요일.
    expect(workdaysFrom("2026-12-18", 3)).toEqual(["2026-12-18", "2026-12-21", "2026-12-22"]);
    // 시작일이 토요일이어도 월요일부터.
    expect(workdaysFrom("2026-12-19", 1)).toEqual(["2026-12-21"]);
  });
  test("다음 평일 — 금요일 다음은 월요일, 월말·연말을 넘는다", () => {
    expect(nextWorkday("2026-12-18")).toBe("2026-12-21");
    expect(nextWorkday("2026-12-31")).toBe("2027-01-01");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });
  test("프로젝트 이름 — {ymd} 는 yymmdd, {ym} 은 yymm", () => {
    expect(projectNameOf("{ymd}_FEDINT_{ym}_P0000_EN2KO", "2026-12-21")).toBe("261221_FEDINT_2612_P0000_EN2KO");
    expect(projectNameOf("{ymd}__Reddit_EN2KO", "2027-01-04")).toBe("270104__Reddit_EN2KO");
  });
});

describe("이름으로 찾기", () => {
  test("분야는 띄어쓰기가 달라도 찾는다 — '관광/역사' 와 '관광 / 역사'", () => {
    expect(codeByName(codes, "FIELD", "관광/역사")).toBe("FIELD_000004");
    expect(codeByName(codes, "FIELD", "없는 분야")).toBeNull();
  });
  test("번역가는 이름이 **똑같은** 한 명만 — 비슷한 이름('라이온-박우진2')을 잘못 잡지 않는다", async () => {
    const { api } = fakeApi();
    const chk = await checkTemplate(ctxOf(api), tpl());
    expect(chk.translatorIds).toEqual(["tr1", "tr1"]);
    expect(chk.ok).toBe(true);
  });
  test("찾지 못한 이름은 막는 문제로 알린다 — 만들기 전에", async () => {
    const { api } = fakeApi();
    const chk = await checkTemplate(ctxOf(api), tpl({ customerName: "없는고객", poLines: [{ translator: "없는번역가", work: "번역", unit: null, price: null }] }));
    expect(chk.ok).toBe(false);
    expect(chk.errors.join(" ")).toContain("고객사 '없는고객'");
    expect(chk.errors.join(" ")).toContain("번역가 '없는번역가'");
  });
  test("담당영업이 없으면 막지 않고 경고만, 총괄 PM 이 없으면 막는다", async () => {
    const { api } = fakeApi();
    const noSales = await checkTemplate(ctxOf(api, { staff: [{ id: "11", name: "유재연" }] as never }), tpl());
    expect(noSales.ok).toBe(true);
    expect(noSales.warnings.join(" ")).toContain("담당영업 '김준희'");
    const noLead = await checkTemplate(ctxOf(api, { staff: [] as never }), tpl());
    expect(noLead.ok).toBe(false);
    // 실행 창에서 고른 총괄 PM 이 있으면 통과.
    expect((await checkTemplate(ctxOf(api, { staff: [] as never, leadPmId: "99" }), tpl())).errors.join(" ")).not.toContain("총괄 PM");
  });
  test("못 찾은 이름은 고르는 창용으로 알려 주고, 고른 직원이 있으면 통과한다 (팀장님 2026-12-21)", async () => {
    const { api } = fakeApi();
    const none = await checkTemplate(ctxOf(api, { staff: [] as never }), tpl());
    expect(none.missingLead).toBe("유재연");
    expect(none.missingSales).toBe("김준희");
    const fixed = await checkTemplate(
      ctxOf(api, { staff: [] as never, fixLead: new Map([["유재연", "7"]]), fixSales: new Map([["김준희", "8"]]) }),
      tpl(),
    );
    expect(fixed.leadPmId).toBe("7");
    expect(fixed.salesId).toBe("8");
    expect(fixed.missingLead).toBeNull();
    expect(fixed.missingSales).toBeNull();
    expect(fixed.warnings.join(" ")).not.toContain("담당영업");
    // 담당영업을 '비워 두고 진행'(빈 값)으로 고르면 경고 없이 비운다.
    const skip = await checkTemplate(ctxOf(api, { staff: [] as never, leadPmId: "9", fixSales: new Map([["김준희", ""]]) }), tpl());
    expect(skip.salesId).toBeNull();
    expect(skip.missingSales).toBeNull();
    expect(skip.warnings.join(" ")).not.toContain("담당영업");
  });
});

describe("'기본 조회' 단가", () => {
  const rate = (o: object) => ({ id: "r", tranLaSeq: "1", workCode: "WORK_000002", slang: "LANG_000002", elang: "LANG_000001", unit: "UNIT_000001", coinCode: "USD", cost: "0.1", ...o }) as never;
  test("작업·언어쌍이 같은 줄의 단가를 쓴다", () => {
    expect(lookupRate([rate({})], { workCode: "WORK_000002", slang: "LANG_000002", elang: "LANG_000001", unit: "UNIT_000001", coin: "USD" })).toBe("0.1");
  });
  test("작업이나 언어쌍이 다르면 못 찾는다 — 다른 줄의 단가를 끌어다 쓰지 않는다", () => {
    expect(lookupRate([rate({ workCode: "WORK_000001" })], { workCode: "WORK_000002", slang: "LANG_000002", elang: "LANG_000001", unit: "UNIT_000001", coin: "USD" })).toBeNull();
    expect(lookupRate([rate({ elang: "LANG_000003" })], { workCode: "WORK_000002", slang: "LANG_000002", elang: "LANG_000001", unit: "UNIT_000001", coin: "USD" })).toBeNull();
  });
  test("통화가 적혀 있는데 다르면 건너뛰고, 단위·통화까지 맞는 줄을 먼저 쓴다", () => {
    const want = { workCode: "WORK_000002", slang: "LANG_000002", elang: "LANG_000001", unit: "UNIT_000001", coin: "USD" };
    expect(lookupRate([rate({ coinCode: "EUR", cost: "9" })], want)).toBeNull();
    expect(lookupRate([rate({ unit: null, coinCode: null, cost: "1" }), rate({ cost: "0.2" })], want)).toBe("0.2");
  });
  test("단가가 비어 있는 줄은 단가가 아니다", () => {
    expect(lookupRate([rate({ cost: "" }), rate({ cost: null })], { workCode: "WORK_000002", slang: "LANG_000002", elang: "LANG_000001", unit: "UNIT_000001", coin: "USD" })).toBeNull();
  });
});

describe("runTask — 순서와 중복", () => {
  const date = "2026-12-21";
  const run = (c: RunContext, t = tpl(), prev = newTaskResult(date, t)) => runTask(c, t, prev, () => undefined);

  test("프로젝트 → 작업 → PO → 승인 순서로 만들고, PO 는 전부 승인한다", async () => {
    const f = fakeApi();
    const r = await run(ctxOf(f.api));
    expect(r.error).toBeNull();
    expect(r.status).toBe("done");
    expect(f.log).toEqual(["project", "job", "po", "po", "approve:o1", "approve:o2"]);
    expect(r.projectName).toBe("261221_Spotify 개");
    expect(r.poApproved).toBe(2);
    expect(f.pos.every((p) => p.poApproved)).toBe(true);
  });
  test("프로젝트는 '진행' 상태, L10N 대분류, 법인 LPJ, 시작일·종료일(다음 평일)", async () => {
    const f = fakeApi();
    await run(ctxOf(f.api), tpl(), newTaskResult("2026-12-18", tpl()));
    const input = (f.api as unknown as { lastProject: Record<string, unknown> }).lastProject;
    expect(input).toMatchObject({ prjName: "261218_Spotify 개", corpPrefix: "LPJ", prjField: "L10N", prjField2: "FIELD_000001", prjState: "진행", prjSday: "2026-12-18", prjEday: "2026-12-21", prjPmId: "11", prjMgrId: "12", customerId: "c2" });
  });
  test("같은 것을 다시 돌려도 아무것도 새로 만들지 않는다 (옛 방식 그대로: 이름·작업 존재·PO 개수)", async () => {
    const f = fakeApi();
    await run(ctxOf(f.api));
    f.log.length = 0;
    const again = await run(ctxOf(f.api));
    expect(f.log).toEqual([]);
    expect(again.projectExisted).toBe(true);
    expect(again.poCreated).toBe(0);
    expect(again.poExisting).toBe(2);
  });
  test("PO 가 모자라면 모자란 만큼만 더 만든다", async () => {
    const f = fakeApi();
    await run(ctxOf(f.api), tpl({ poLines: tpl().poLines.slice(0, 1) }));
    f.log.length = 0;
    const r = await run(ctxOf(f.api), tpl());
    expect(f.log.filter((l) => l === "po")).toHaveLength(1);
    expect(r.poExisting).toBe(1);
    expect(r.poCreated).toBe(1);
  });
  test("고정 단가(시간 14,000)는 원화로, 나머지는 번역가 단가표에서 — 없으면 비우고 경고", async () => {
    const f = fakeApi();
    const r = await run(ctxOf(f.api));
    expect(f.pos[0]!.input).toMatchObject({ poWorkCode: "WORK_000002", poUnitCode: "UNIT_000001", poPrice: "0.1", poCoinCode: "EUR", poVolume: "0" });
    expect(f.pos[1]!.input).toMatchObject({ poWorkCode: "WORK_000001", poUnitCode: "UNIT_000005", poPrice: "14000", poCoinCode: "KRW" });
    expect(r.warnings).toEqual([]);
    const f2 = fakeApi();
    f2.api.translatorRates = async () => ({ items: [] });
    const r2 = await run(ctxOf(f2.api));
    expect(f2.pos[0]!.input.poPrice).toBeNull();
    expect(r2.status).toBe("done");
    expect(r2.warnings.join(" ")).toContain("단가표에 단가가 없어 비워 둡니다");
  });
  test("세부작업 단가(Facebook 0.055)는 PO 가 아니라 작업에 붙는다", async () => {
    const f = fakeApi();
    await run(ctxOf(f.api), tpl({ jobUnitPrice: "0.055" }));
    expect((f.api as unknown as { lastJob: Record<string, unknown> }).lastJob).toMatchObject({ jobPriceMode: "unit", jobPrice: "0.055", jobVolume: "0" });
    expect(f.pos[0]!.input.poPrice).toBe("0.1");
  });
  test("번역가를 못 찾으면 아무것도 만들기 전에 멈춘다", async () => {
    const f = fakeApi();
    const r = await run(ctxOf(f.api), tpl({ poLines: [{ translator: "없는번역가", work: "번역", unit: null, price: null }] }));
    expect(r.status).toBe("failed");
    expect(r.error).toContain("번역가 '없는번역가'");
    expect(f.log).toEqual([]);
  });
  test("중간에 실패하면 거기서 멈추고, 다시 돌리면 이어서 한다", async () => {
    const f = fakeApi();
    const real = f.api.createPo;
    let n = 0;
    f.api.createPo = async (i) => {
      if (++n === 2) throw new Error("서버 오류");
      return real(i);
    };
    const first = await run(ctxOf(f.api));
    expect(first.status).toBe("failed");
    expect(first.error).toBe("서버 오류");
    expect(f.pos).toHaveLength(1);
    f.api.createPo = real;
    const second = await run(ctxOf(f.api), tpl(), first);
    expect(second.status).toBe("done");
    expect(f.projects).toHaveLength(1);
    expect(f.pos).toHaveLength(2);
    expect(f.pos.every((p) => p.poApproved)).toBe(true);
  });
});

describe("전달 규칙", () => {
  const src = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
  test("가져오는 것은 모두 상대 경로 — 시험과 루트 타입 검사가 '@/' 별칭을 못 푼다", () => {
    expect(src("frontend/src/features/projects/templates/templateRun.ts")).not.toMatch(/from '@\//);
    // 브라우저 코드(window)를 끌고 들어오는 api 파일이 아니라 순수 타입 파일만 본다.
    expect(src("frontend/src/features/projects/templates/templateRun.ts")).not.toContain("projectTemplate.api");
  });
  test("금액 칸의 회색 안내 글(남은 금액)에 세 자리 쉼표 — 청구·청구 요청 일괄 창", () => {
    for (const f of ["BulkBillModal.tsx", "BulkBillingRequestModal.tsx"]) {
      const s = src(`frontend/src/features/projects/${f}`);
      expect(s).not.toContain("String(r.left)");
      expect(s).toContain("r.left.toLocaleString('ko-KR'");
    }
  });
});
