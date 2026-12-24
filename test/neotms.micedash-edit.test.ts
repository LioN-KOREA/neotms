// MICE 대시보드에서 프로젝트 정보 고치기 (팀장님 2026-12-24).
import { buildMiceGrid } from "../frontend/src/features/micedash/miceDashModel";
import { planContractEdit, planProjectEdit } from "../frontend/src/features/micedash/miceDashEdit";

const p = {
  id: "1", prjCode: "WPJ_000001", prjName: "행사", customer: "기관", pmName: "김총괄", pmId: "10", extraPmNames: ["박담당"], extraPmIds: ["11"],
  soleJobId: "5", sday: "2026-03-04", eday: "2026-03-05", periods: [], path: null, contact: null,
  salesSupply: "1000000", salesVat: "100000", costSupply: "0", costIncl: "0", issuedSupply: "0",
};
const people = [{ id: "10", name: "김총괄" }, { id: "12", name: "이새로" }, { id: "13", name: "최동명" }, { id: "14", name: "최동명" }];
const job = { coinCode: "KRW", jobPriceSum: "1000000", jobPriceKsum: "1000000", jobPriceVat: "100000", jobSubtasks: [] } as never;

describe("프로젝트 칸", () => {
  it("총괄PM·담당PM 은 이름을 번호로", () => {
    expect(planProjectEdit("pm", "이새로", p, people)).toEqual({ input: { prjPmId: "12" }, prev: { prjPmId: "10" } });
    expect(planProjectEdit("extra", "박담당, 이새로", p, people)).toEqual({ input: { prjPmExtra: ["11", "12"] }, prev: { prjPmExtra: ["11"] } });
  });
  it("없는 이름·같은 이름은 안내", () => {
    expect(planProjectEdit("pm", "홍길동", p, people)).toContain("없는 이름");
    expect(planProjectEdit("pm", "최동명", p, people)).toContain("여러 명");
  });
  it("날짜는 연도를 안 적으면 지금 값의 해, 그대로면 null", () => {
    expect(planProjectEdit("sday", "3/10", p, people)).toEqual({ input: { prjSday: "2026-03-10" }, prev: { prjSday: "2026-03-04" } });
    expect(planProjectEdit("eday", "3월 5일", p, people)).toBeNull();
    expect(planProjectEdit("sday", "아무때나", p, people)).toContain("날짜");
  });
});

describe("계약금액 → 작업 매출액", () => {
  it("부가세 포함가를 공급가·세액으로 나누고 되돌릴 값을 남긴다", () => {
    const plan = planContractEdit(job, "2,200,000");
    expect(plan).toEqual({
      input: { jobPriceSum: "2000000", jobPriceKsum: "2000000", jobPriceVat: "200000" },
      prev: { jobPriceSum: "1000000", jobPriceKsum: "1000000", jobPriceVat: "100000" },
    });
  });
  it("영세율 작업은 적은 값이 공급가", () => {
    const plan = planContractEdit({ ...(job as object), jobPriceVat: "0" } as never, "500000");
    expect(plan).toMatchObject({ input: { jobPriceKsum: "500000", jobPriceVat: "0" } });
  });
  it("빈 칸은 0 원으로 만들지 않는다", () => {
    expect(planContractEdit(job, "")).toContain("비울 수는 없습니다");
  });
  it("같은 금액은 null, 외화는 안내", () => {
    expect(planContractEdit(job, "1,100,000")).toBeNull();
    expect(planContractEdit({ ...(job as object), coinCode: "USD" } as never, "1")).toContain("외화");
  });
});

describe("고칠 수 있는 칸", () => {
  const cells = (rights?: { project: boolean; job: boolean; people: string[] }, soleJobId: string | null = "5") =>
    buildMiceGrid({ incl: true, mayEdit: true, projects: [{ ...p, soleJobId }], rights }).find((r) => r.id === "p:1")!.cells;
  it("권한이 있으면 프로젝트 칸이 열리고, 계약금액은 작업 1건일 때만", () => {
    const open = cells({ project: true, job: true, people: [] });
    for (const c of ["B", "F", "G", "H", "L", "Q"]) expect(open[c]!.editable).toBe(true);
    expect(cells({ project: true, job: true, people: [] }, null).F!.editable).toBe(false);
  });
  it("권한이 없으면 보기만", () => {
    const shut = cells();
    for (const c of ["B", "F", "G", "H", "L", "Q"]) expect(shut[c]!.editable).toBe(false);
  });
});
