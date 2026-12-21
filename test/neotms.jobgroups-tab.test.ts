import { readFileSync } from "node:fs";
import { join } from "node:path";
import { groupJobs, handoverSummary, langSummary, stateSummary } from "../frontend/src/features/projects/jobGroupSummary";
import { codeText } from "../frontend/src/apis/neotms.codes";

/* 프로젝트 상세 작업 목록의 [그룹] 탭 (팀장님 2026-11-30). */
const job = (o: Record<string, unknown>) =>
  ({ id: "x", jobCode: "J", jobGroup: null, jobSlang: null, jobElang: null, jobState: "진행", ...o }) as never;

describe("group tab: grouping and summaries", () => {
  /*
   * 언어는 **코드값**으로 들고 있고 화면에 보이는 것은 이름이다 — 씨드가 코드값을
   * `LANG_0000NN` 으로 넣으므로(팀장님 2026-12-21) 여기도 그렇게 적는다. 한글을 코드 자리에
   * 적어 두면 이름으로 바꾸는 단계가 통과해도 티가 나지 않아, 이 시험이 지켜 주는 것이 없어진다.
   */
  const names = codeText([
    { code: "LANG_000001", codeName: "한국어", codeParent: "LANG" },
    { code: "LANG_000002", codeName: "영어", codeParent: "LANG" },
    { code: "LANG_000004", codeName: "일본어", codeParent: "LANG" },
    { code: "LANG_000007", codeName: "인도네시아어", codeParent: "LANG" },
  ] as never);
  const jobs = [
    job({ id: "1", jobGroup: "B10", jobSlang: "LANG_000001", jobElang: "LANG_000002" }),
    job({ id: "2", jobGroup: "B2", jobSlang: "LANG_000001", jobElang: "LANG_000004", jobState: "완료" }),
    job({ id: "3", jobGroup: "B10", jobSlang: "LANG_000001", jobElang: "LANG_000007" }),
    job({ id: "4", jobGroup: null }),
  ];

  test("groups sort by number, ungrouped jobs last", () => {
    expect(groupJobs(jobs).map((g) => [g.code, g.jobs.map((j: { id: string }) => j.id)])).toEqual([
      ["B2", ["2"]],
      ["B10", ["1", "3"]],
      ["", ["4"]],
    ]);
  });

  test("language pairs share the source; states and handovers are counted", () => {
    const b10 = groupJobs(jobs)[1]!.jobs;
    expect(langSummary(b10, names)).toBe("한국어 → 영어, 인도네시아어");
    expect(stateSummary(jobs)).toBe("진행 3 · 완료 1");
    const ho = new Map([["1", { status: 1 }]]) as never;
    expect(handoverSummary(b10, ho)).toBe("인계 1 · 미 인계 1");
  });
});

describe("group tab wiring", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

  test("the project detail has 작업 / 그룹 tabs and opens the group form", () => {
    const v = read("frontend/src/features/projects/ProjectDetailView.tsx");
    expect(v).toContain("const [jobTab, setJobTabRaw] = useState<'jobs' | 'groups'>('jobs')");
    expect(v).toContain("<ProjectJobGroups");
    expect(v).toContain("groupJobs={editingGroup}");
  });

  test("merge across groups, split inside one group, handover per group", () => {
    const g = read("frontend/src/features/projects/ProjectJobGroups.tsx");
    expect(g).toContain("title: '작업 그룹 분리'");
    expect(g).toContain("title: '작업 그룹 통합'");
    expect(g).toContain("props.onHandover(pickedIds())");
  });

  test("the group form saves each job, only changed common fields, and money only when touched", () => {
    const f = read("frontend/src/features/jobs/JobFormModal.tsx");
    expect(f).toContain("const [targets, setTargets] = useState<TargetLine[]>(() =>");
    expect(f).toContain("? groupList.map(lineOf)");
    expect(f).toContain("? [lineOf(job)]");
    expect(f).toContain("if (form[k].trim() === initForm[k].trim()) continue");
    expect(f).toContain("...(moneyTouched");
    expect(f).toContain("if (next.length === targets.length && moneyKey(next) === moneyKey(targets)) return");
  });
});

describe("path copy: icon button and an in-place tip (2026-11-30)", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
  test("no page banner on copy — the tip floats over the button and the layout does not move", () => {
    const c = read("frontend/src/shared/ui/PathCopy.tsx");
    expect(c).toContain("<Icon name={state === 'ok' ? 'check' : 'copy'} size={14} />");
    expect(c).toContain("className={ui.copyTip} role=\"status\"");
    expect(read("frontend/src/shared/ui/ui.module.css")).toMatch(/\.copyTip \{\s*position: absolute;/);
    expect(read("frontend/src/features/projects/ProjectDetailView.tsx")).toContain("<PathCopy path={project.prjPath} />");
  });
});

describe("PO list: volume and unit price in their own columns, no seconds (2026-11-30)", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
  test("split columns, word volumes tidied, deadline time without seconds", () => {
    const v = read("frontend/src/features/purchaseorders/PurchaseOrdersView.tsx");
    expect(v).toContain("<th>물량</th>");
    expect(v).toContain("<th>단가</th>");
    expect(v).toContain("tidyNumber(row.poVolume)");
    expect(v).toContain("formatTime(row.poEdayTime)");
    expect(read("frontend/src/features/payment/print/PoPrintDoc.tsx")).toContain("formatTime(po.poEdayTime)");
  });
});

describe("group edit form: source and target languages per line (2026-11-30)", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
  test("per-line source column, saved only when changed, not a common field", () => {
    const t = read("frontend/src/features/jobs/TargetLanguages.tsx");
    expect(t).toContain("cell('출발어', ui.tgHead)");
    expect(t).toContain("cell('도착어', ui.tgHead)");
    const f = read("frontend/src/features/jobs/JobFormModal.tsx");
    expect(f).toContain("source: job.jobSlang ?? ''");
    expect(f).toContain("perSource={isGroup}");
    expect(f).toContain("(t.source || null) !== (orig.jobSlang || null) ? { jobSlang: t.source || null } : {}");
    expect(f).toContain("const keys = ['jobName', 'workCode', 'jobType', 'jobCategory',");
  });
});

describe("job/group tab switch does not move the page (2026-11-30)", () => {
  test("card keeps its height and the scrollbar gutter is stable", () => {
    const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
    const v = read("frontend/src/features/projects/ProjectDetailView.tsx");
    expect(v).toContain("style={jobCardMin > 0 ? { minHeight: jobCardMin } : undefined}");
    expect(read("frontend/src/NeotmsApp.module.css")).toContain("scrollbar-gutter: stable;");
  });
});

describe("group tab keeps the header buttons in place (2026-12-01)", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
  test("the group bar renders into the job card header, hint left of 인계", () => {
    const v = read("frontend/src/features/projects/ProjectDetailView.tsx");
    expect(v).toContain("<span ref={setGroupBarEl} style={{ display: 'contents' }} />");
    expect(v).toContain("barEl={groupBarEl}");
    const g = read("frontend/src/features/projects/ProjectJobGroups.tsx");
    expect(g).toContain("createPortal(");
    expect(g).not.toContain("ui.groupTabBar");
    expect(g.indexOf("줄을 누르면 그룹의 작업이 펼쳐집니다")).toBeLessThan(g.indexOf("            인계\n"));
  });
});

describe("작업 그룹 코드 검증 (db/028 뒤 두 자리)", () => {
  // 도착어 여러 개 저장 시 둘째 작업이 'jobGroup invalid' 로 실패하던 버그 (2026-12-17).
  it("새 모양(J6036w9)·옛 모양(J6036)을 받고 엉뚱한 모양은 거절한다", async () => {
    const { JobUpdateSchema } = await import("../lambdas/neotms/nodejs/neotms/neotms.schemas.js");
    const v = await import("valibot");
    const ok = (g: string) => v.safeParse(JobUpdateSchema, { jobGroup: g }).success;
    expect(ok("J6036w9")).toBe(true);
    expect(ok("J6036")).toBe(true);
    expect(ok("X601708")).toBe(true);
    expect(ok("j6036")).toBe(false);
    expect(ok("J60")).toBe(false);
  });
});
