// 공급가·부가세 표시 (팀장님 2026-12-30) — 세액이 없는 작업의 공급가를 ÷1.1 로 깎지 않는다.
//
// 옛 TMS 의 금액은 전부 공급가(부가세 별도)다. ETL 로 들여온 작업은 job_price_ksum 이 공급가,
// job_price_vat 이 NULL, job_price_vat_incl 이 false 다. 그런데 업무 워크시트는 그 공급가를
// '부·포' 로 받아 들고 ÷1.1 해서 공급가를 다시 뽑았다 — 공급가가 1.1 분의 1 로 작게 나왔다.
// 여기서는 (1) 화면이 더 이상 ÷1.1 하지 않는지, (2) 서버가 세액을 정산·청구와 같은
// neotms_job_vat_effective 로 매기는지 못박는다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computeMiceTotals } from "../frontend/src/features/mice/miceCalc";
import { buildMiceCostGrid } from "../frontend/src/features/imcsheet/costGridModel";
import { buildMiceEstGrid, miceSpendSummary, readMiceSubtasks } from "../frontend/src/features/imcsheet/miceGridModel";
import type { ImcSheetJob } from "../frontend/src/apis/imcSheet.types";

/** 원 → 센트 문자열. */
const W = (won: number): bigint => BigInt(won) * 100n;
const wonText = (won: number): string => String(won);

const body = (major: string, minor: string, content: string, amount: string) => ({ major, minor, content, amount, amountVatIncl: false });

/** 공급가 1,000,000 짜리 한 줄. 일반관리비·이윤을 빼서 ① = 합계 = 공급가 가 되게 한다. */
const ROWS = [body("행사장", "대관료", "호텔 대관료", "1000000"), { kind: "calc", mgmtOn: false, profitOn: false, mgmtRate: "5", profitRate: "10", cut: 0 }];

const mkJob = (salesIncl: string | null, salesSupply: string | null): ImcSheetJob => ({
  id: "1",
  jobCode: "J1",
  jobName: "작업1",
  subtasks: [],
  miceSubtasks: ROWS,
  salesIncl,
  salesSupply,
});

const estOf = (j: ImcSheetJob) => buildMiceEstGrid({ projectName: "컨퍼런스", sday: null, eday: null, today: "2026-12-30", jobs: [j], subs: { "1": readMiceSubtasks(j.miceSubtasks) }, mayEdit: true });

const costOf = (j: ImcSheetJob) =>
  buildMiceCostGrid({
    projectName: "컨퍼런스",
    sday: null,
    eday: null,
    today: "2026-12-30",
    jobs: [j],
    subs: { "1": readMiceSubtasks(j.miceSubtasks) },
    spend: [],
    groups: [],
    signers: { staff: "-", lead: "김팀장", director: "김준희", ceo: "이경민" },
    mayEdit: true,
  });

/** 라벨이 `label` 인 줄의 값 칸 글자 (산출내역서는 B, 원가보고서는 D). */
const valueAt = (rows: { cells: Record<string, { text?: string } | undefined> }[], label: string, at: string): string => {
  const row = rows.find((r) => r.cells["A"]?.text === label);
  if (!row) throw new Error(`줄을 못 찾았다: ${label}`);
  return row.cells[at]?.text ?? "";
};

describe("세액이 없는 작업의 공급가는 ÷1.1 하지 않는다", () => {
  it("산출내역서 총수주금액(VAT 별도) 은 공급가 그대로 (영세율 — 매출액 = 공급가)", () => {
    // 영세율: 세액이 0 이라 salesIncl === salesSupply. 예전에는 1,000,000 ÷ 1.1 = 909,091 이 나왔다.
    const est = estOf(mkJob(wonText(1_000_000), wonText(1_000_000)));
    expect(est.supplySum).toBe(W(1_000_000));
    expect(valueAt(est.rows, "총수주금액(VAT 별도)", "B")).toBe("1,000,000");
    expect(valueAt(est.rows, "총수주금액(VAT 별도)", "B")).not.toBe("909,091");
  });

  it("산출내역서 총수주금액(VAT 별도) 은 공급가 그대로 (원화 10% — 매출액 = 공급가 × 1.1)", () => {
    const est = estOf(mkJob(wonText(1_100_000), wonText(1_000_000)));
    expect(est.supplySum).toBe(W(1_000_000));
    expect(valueAt(est.rows, "총수주금액(VAT 별도)", "B")).toBe("1,000,000");
    expect(valueAt(est.rows, "세금계산서 발행액(VAT 포함)", "B")).toBe("1,100,000");
  });

  it("원가보고서의 총수주금액·총 마진 금액도 공급가 기준 (영세율)", () => {
    const grid = costOf(mkJob(wonText(1_000_000), wonText(1_000_000)));
    // 라벨은 A·E, 값은 D·G — 총 마진 금액은 같은 줄의 G 칸이다.
    // 지출이 없으니 마진 = 공급가. 예전에는 둘 다 909,091 로 긎였다.
    expect(valueAt(grid.rows, "총수주금액(VAT 별도)", "D")).toBe("1,000,000");
    expect(valueAt(grid.rows, "총수주금액(VAT 별도)", "G")).toBe("1,000,000");
  });

  it("computeMiceTotals 는 넘겨 준 공급가를 쓰고, 없을 때만 ÷1.1 한다", () => {
    const rows = readMiceSubtasks(ROWS);
    // 공급가를 알려 주면 그대로 — 영세율이라 매출액 = 공급가 1,000,000.
    expect(computeMiceTotals(rows, W(1_000_000), W(1_000_000)).subtotal).toBe(W(1_000_000));
    // 안 알려 주면 예전처럼 ÷1.1 (부·포 금액을 넘기는 작업 창 쪽 호출은 이게 맞다).
    expect(computeMiceTotals(rows, W(1_100_000)).subtotal).toBe(W(1_000_000));
  });

  it("지출 현황의 총 예산도 공급가 합을 그대로 쓴다", () => {
    const s = miceSpendSummary([], W(1_000_000), false, W(1_000_000));
    expect(s.budget).toBe(W(1_000_000));
    const fallback = miceSpendSummary([], W(1_100_000), false);
    expect(fallback.budget).toBe(W(1_000_000));
  });
});

describe("서버는 세액을 정산·청구와 같은 기준으로 매긴다", () => {
  const read = (p: string): string => readFileSync(join(__dirname, "..", "lambdas/neotms/nodejs/neotms", p), "utf8");
  const files = ["imcsheet/NeotmsImcSheet.dbops.ts", "imcsheet/NeotmsImcDashboard.dbops.ts", "imcsheet/NeotmsMiceDashboard.dbops.ts"];

  it.each(files)("%s 는 job_price_vat 를 그냥 COALESCE 0 으로 깔지 않는다", (p) => {
    // COALESCE(job_price_vat, 0) 은 세액이 NULL 인 원화 작업을 '세액 0' 으로 봐서
    // 공급가를 부·포 금액인 척 내보낸다 — 화면이 그걸 또 ÷1.1 하면 공급가가 깎인다.
    expect(read(p)).not.toMatch(/COALESCE\(\s*j\.job_price_vat\s*,\s*0\s*\)/);
  });

  it.each(files)("%s 는 neotms_job_vat_effective 를 쓴다", (p) => {
    expect(read(p)).toContain("neotms_job_vat_effective(j.job_price_vat, j.job_price_ksum, j.coin_code)");
  });
});
