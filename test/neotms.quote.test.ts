import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  deadlineText,
  lineOfJob,
  mergeSpans,
  newQuoteDoc,
  normalizeDoc,
  quoteFileBase,
  quoteTitle,
  quoteTotals,
} from "../frontend/src/features/quotes/quoteModel";
import { codeText } from "../frontend/src/apis/neotms.codes";

/* 견적서 (팀장님 2026-12-01, db/001_schemas.sql). */
const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const job = (o: Record<string, unknown>) =>
  ({
    id: "1",
    jobCode: "J1",
    jobGroup: null,
    jobName: "CHUNHYANG 공연 대본",
    jobSlang: "LANG_000001",
    jobElang: "LANG_000002",
    jobCategory: null,
    jobVolume: "10",
    jobPrice: "30000",
    jobPriceDis: null,
    jobPriceSum: "300000",
    jobEday: "2026-12-05",
    coinCode: "KRW",
    ...o,
  }) as never;
/*
 * 작업이 들고 있는 언어·업무 분류는 **코드값**이고(`LANG_0000NN`), 견적서에 적히는 것은 이름이다.
 * 이 해석기가 그 사이를 잇는다 — 코드 자리에 한글을 적어 두면 바꾸는 단계가 빠져도 시험이 통과한다.
 *
 * 견적서는 만들 때 계산한 글자를 **문서에 저장하므로**, 여기서 코드가 새면 고객사에게 나간 문서에
 * 그대로 남는다. 그래서 이 시험이 다른 화면의 같은 시험보다 중요하다.
 */
const names = codeText([
  { code: "LANG_000001", codeName: "한국어", codeParent: "LANG" },
  { code: "LANG_000002", codeName: "영어", codeParent: "LANG" },
  { code: "LANG_000004", codeName: "일본어", codeParent: "LANG" },
  { code: "JOBCAT_000006", codeName: "통역", codeParent: "JOBCAT" },
] as never);
const seed = (jobs: unknown[]) =>
  newQuoteDoc({
    project: { cusCodeName: "고객사", cusMgrName: "홍길동", prjName: "프로젝트" },
    jobs: jobs as never,
    me: { name: "김재윤", position: "팀장", phone: "010-0000-0000", email: "pm@example.com" },
    today: "2026-12-01",
    names,
  });

describe("quote model", () => {
  test("deadline: mm/dd(요일), blank → 추후 협의", () => {
    expect(deadlineText("2026-12-05")).toBe("12/05(토)");
    expect(deadlineText(null)).toBe("추후 협의");
  });

  test("prefill from project, me and jobs (group then code order)", () => {
    const d = seed([job({ id: "2", jobCode: "J2", jobGroup: "B2", jobElang: "LANG_000004" }), job({ id: "1", jobGroup: "B1", jobPriceDis: "5000" })]);
    expect([d.company, d.customer, d.staff, d.staffPhone, d.staffEmail, d.issueDay]).toEqual(["고객사", "홍길동", "김재윤 팀장", "010-0000-0000", "pm@example.com", "2026-12-01"]);
    expect(d.lines.map((l) => l.lang)).toEqual(["한국어 → 영어", "한국어 → 일본어"]);
    expect(d.lines[0]).toMatchObject({ item: "CHUNHYANG 공연 대본", deadline: "12/05(토)", volume: "10", price: "30000", amount: null });
    expect(d.discountAuto).toBe("5000");
    expect(d.jobIds).toEqual(["1", "2"]);
  });

  test("a job with only a total keeps that total (plus its discount) as the amount", () => {
    expect(lineOfJob(job({ jobVolume: null, jobPrice: null, jobPriceSum: "95000", jobPriceDis: "5000", jobSlang: null, jobElang: null, jobCategory: "JOBCAT_000006" }), null, names)).toMatchObject({
      lang: "통역",
      amount: "100000",
    });
  });

  test("totals: sum → discount → supply → VAT 10% (KRW only) → total; overrides flow down", () => {
    const d = seed([job({ jobPriceDis: "1000" }), job({ id: "2", jobVolume: "2.5", jobPrice: "1000" })]);
    expect(quoteTotals(d)).toMatchObject({ amounts: [300000, 2500], volume: 12.5, sum: 302500, discount: 1000, supply: 301500, vat: 30150, total: 331650 });
    const typed = { ...d, overrides: { sum: "400,000" } };
    expect(quoteTotals(typed)).toMatchObject({ sum: 400000, supply: 399000, vat: 39900, total: 438900 });
    const line = { ...d, lines: d.lines.map((l, i) => (i === 1 ? { ...l, amount: "7000" } : l)) };
    expect(quoteTotals(line).sum).toBe(307000);
    expect(quoteTotals({ ...d, coin: "USD" }).vat).toBe(0);
  });

  test("merge: same text as the line above joins (item, language, deadline), blanks never join", () => {
    const l = (item: string) => ({ item, lang: "", deadline: "", volume: "", price: "", amount: null });
    expect(mergeSpans([l("A"), l("A"), l("B"), l("A"), l(""), l("")], "item")).toEqual([2, 0, 1, 1, 1, 1]);
  });

  test("title, file name and normalizing an old doc", () => {
    const d = seed([job({}), job({ id: "2", jobName: "다른 문서" })]);
    expect(quoteTitle(d)).toBe("CHUNHYANG 공연 대본 외 1건");
    expect(quoteFileBase(d)).toBe("견적서_고객사_2026-12-01");
    const n = normalizeDoc({ lines: [{ item: "x" }] } as never);
    expect(n.lines[0]).toEqual({ item: "x", lang: "", deadline: "", volume: "", price: "", amount: null });
    expect(n.overrides).toEqual({});
  });
});

describe("quote wiring", () => {
  test("db/020 table and server routes", () => {
    const sql = read("db/001_schemas.sql");
    expect(sql).toContain("CREATE TABLE quote (");
    expect(sql).toMatch(/CREATE TABLE quote \([\s\S]*?project_id\s+bigint NOT NULL REFERENCES project\s*\(id\)/);
    const h = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    expect(h).toContain('{ path: `${PROJECTS}/:id/quotes`, method: "POST", handler: handleCreateQuote, permission: NEOTMS_PERMISSION_PROJECT_UPDATE }');
    expect(h).toContain('{ path: `${QUOTES}/:id`, method: "GET", handler: handleGetQuote, permission: NEOTMS_PERMISSION_PROJECT_READ }');
  });

  test("견적서 생성 sits right of 인계 in both tabs; confirm shows 수정 · PDF · XLSX", () => {
    const v = read("frontend/src/features/projects/ProjectDetailView.tsx");
    expect(v.indexOf("견적서 생성")).toBeGreaterThan(v.indexOf("onClick={() => setHandingOver(jobSel.selected.map((j) => j.id))}"));
    expect(v.indexOf("견적서 생성")).toBeLessThan(v.indexOf("작업 그룹 (팀장님 2026-11-25)"));
    const g = read("frontend/src/features/projects/ProjectJobGroups.tsx");
    expect(g.indexOf("props.onQuote(pickedIds())")).toBeGreaterThan(g.indexOf("props.onHandover(pickedIds())"));
    const m = read("frontend/src/features/quotes/QuoteModal.tsx");
    expect(m).toContain("void persist(true)");
    expect(m).toContain("onClick={() => setConfirmed(false)}");
    expect(m).toContain("void download('pdf')");
    expect(m).toContain("void download('xlsx')");
    expect(m).toContain("await import('./quoteXlsx')");
  });

  test("search field and term are the same width (2026-12-01)", () => {
    expect(read("frontend/src/shared/ui/ui.module.css")).toMatch(/\.searchStack > \.searchInput \{\s*width: 100%;[\s\S]*?min-width: 0;/);
  });
});

describe("quote: jobs changed after the quote was made (2026-12-01)", () => {
  test("a changed or deleted job is reported; untouched jobs are not", async () => {
    const { changedJobs } = await import("../frontend/src/features/quotes/quoteModel");
    const a = job({ id: "1", jobCode: "J1" });
    const b = job({ id: "2", jobCode: "J2" });
    const d = seed([a, b]);
    expect(changedJobs(d, [a, b] as never, true)).toEqual([]);
    expect(changedJobs(d, [{ ...(a as object), jobPrice: "35000" }, b] as never, true)).toEqual(["J1"]);
    expect(changedJobs(d, [a] as never, true)).toEqual(["(삭제된 작업)"]);
    expect(changedJobs(d, [a] as never, false)).toEqual([]);
    expect(changedJobs({ ...d, jobKeys: undefined }, [] as never, true)).toEqual([]);
  });
  test("the editor shows the notice with a regenerate button", () => {
    const m = read("frontend/src/features/quotes/QuoteModal.tsx");
    expect(m).toContain("이 견적서를 만든 뒤 작업이 업데이트되었습니다");
    expect(m).toContain("onClick={props.onRegenerate}");
  });
});

describe("부가세 포함 단가 (2026-12-02, db/023)", () => {
  test("포함 단가 작업만: 합계 = 포함 금액, 공급가액·부가세 역산, 총합계 = 포함 금액", () => {
    const d = seed([job({ jobVolume: "300", jobPrice: "110", jobPriceSum: "30000", jobPriceVat: "3000", jobPriceVatIncl: true })]);
    expect(d.lines[0]).toMatchObject({ price: "110", vatIncl: true });
    expect(quoteTotals(d)).toMatchObject({ sum: 33000, supply: 30000, vat: 3000, total: 33000, inclusive: true });
  });
  test("포함 작업의 할인은 포함 금액에서 빼고 역산, 보통 작업과 섞여도 각자", () => {
    const d = seed([
      job({ id: "1", jobCode: "J1", jobVolume: "100", jobPrice: "110", jobPriceDis: "1000", jobPriceVatIncl: true }),
      job({ id: "2", jobCode: "J2", jobVolume: "10", jobPrice: "1000" }),
    ]);
    // 포함: 11,000 − 1,000 = 10,000 → 9,091 + 909. 보통: 10,000 → 세액 1,000.
    expect(quoteTotals(d)).toMatchObject({ sum: 21000, discount: 1000, supply: 19091, vat: 1909, total: 21000 });
  });
  test("합계만 있는 포함 작업은 공급가액 + 세액이 금액", () => {
    const l = lineOfJob(job({ jobVolume: null, jobPrice: null, jobPriceSum: "30000", jobPriceVat: "3000", jobPriceVatIncl: true }), null, names);
    expect(l).toMatchObject({ amount: "33000", vatIncl: true });
  });
  test("표시가 꺼진 작업의 jobKey 는 예전과 같다 (옛 견적서가 '바뀜' 으로 보이지 않게)", async () => {
    const { jobKey } = await import("../frontend/src/features/quotes/quoteModel");
    const j = job({});
    /*
     * 키는 **코드값 그대로**다 — 이름이 아니다.
     *
     * 이 키는 "견적서를 만든 뒤 작업이 바뀌었는가" 를 따지는 값이고, 비교 대상은 저장된 데이터다.
     * 이름으로 만들면 유지보수 화면에서 '영어' 를 'English' 로 고치는 것만으로 모든 옛 견적서가
     * '바뀜' 으로 표시된다 — 작업은 하나도 안 바뀌었는데도. 보이는 글자(`lines[].lang`)와 이 키가
     * 서로 다른 것을 쓰는 것이 맞다.
     */
    expect(jobKey(j)).toBe(JSON.stringify(["CHUNHYANG 공연 대본", "LANG_000001", "LANG_000002", null, "10", "30000", null, "300000", "2026-12-05", "KRW"]));
  });
  test("작업 등록창·서버·DB 연결", () => {
    const f = read("frontend/src/features/jobs/JobFormModal.tsx");
    expect(f).toContain("const inclOn = vatIncl && isKrw && !zeroRated");
    expect(f).toContain("plan.sums.map((g) => splitInclusive(g))");
    expect(f).toContain("jobPriceSum: inclOn ? ksum : toDecimalInput(form.jobPriceSum)");
    expect(f).toContain("jobPriceVatIncl: full.jobPriceVatIncl");
    expect(f).toContain("{vatIncl ? '부가세 포함' : '공급가'}");
    expect(read("db/001_schemas.sql")).toMatch(/job_price_vat_incl\s+boolean NOT NULL DEFAULT false/);
    const ops = read("lambdas/neotms/nodejs/neotms/jobs/NeotmsJob.dbops.ts");
    expect(ops).toContain('{ column: "job_price_vat_incl", kind: "bool", read: (i) => i.jobPriceVatIncl }');
    expect(ops).toContain("${q}.job_price_vat_incl AS job_price_vat_incl,");
    expect(read("lambdas/neotms/nodejs/neotms/neotms.schemas.ts")).toContain("jobPriceVatIncl: v.optional(v.boolean())");
    expect(read("frontend/src/features/jobs/jobDuplicate.ts")).toContain("jobPriceVatIncl: row.jobPriceVatIncl ?? false");
  });
});
