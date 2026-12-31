// IMC 업무 워크시트 (팀장님 2026-12-08, db/033) — 계산·권한·직위 서열.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  afterCents,
  buildSpendRows,
  isBlankSpend,
  poStatus,
  shownMoney,
  summary,
  topRows,
  topTotals,
} from "../frontend/src/features/imcsheet/imcSheetCalc";
import type { ImcSheetJob, ImcSheetLine, ImcSheetPo } from "../frontend/src/apis/imcSheet.types";
import { mayEditImcSheet } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcSheet";
import { STAFF_POSITIONS, staffRank } from "../lambdas/neotms/nodejs/neotms/neotms.schemas";
import { canUseImcSheet } from "../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsSheetAccess";

const sub = (major: string, minor: string, face: string | null, real: string | null, incl = true) => ({
  major,
  minor,
  face,
  faceVatIncl: incl,
  real,
  realVatIncl: incl,
});
const job = (id: string, subtasks: ReturnType<typeof sub>[]): ImcSheetJob => ({ id, jobCode: `J${id}`, jobName: `작업${id}`, subtasks });
const po = (id: string, day: string | null, amount: string, rate = "10", extra: Partial<ImcSheetPo> = {}): ImcSheetPo => ({
  id,
  poCode: `IPO_${id}`,
  jobId: "1",
  subtask: "카드뉴스",
  day,
  memo: `PO ${id}`,
  amount,
  after: "1000",
  rate,
  approved: false,
  moneyState: "미정산",
  ...extra,
});
const line = (id: string, day: string | null, amount: string | null, poId: string | null = null): ImcSheetLine => ({
  id,
  jobId: "1",
  subtask: "숏폼",
  day,
  memo: `줄 ${id}`,
  amount,
  kind: "vat",
  poId,
});

describe("IMC 시트 — 위쪽 수익 관리 현황", () => {
  test("보기 기준: 부·포로 넣은 값은 부·포 보기에서 그대로, 공급가 보기에서 공급가", () => {
    expect(shownMoney("1100000", true, true)).toBe(110_000_000n);
    expect(shownMoney("1100000", true, false)).toBe(100_000_000n);
    expect(shownMoney("1000000", false, true)).toBe(110_000_000n);
    expect(shownMoney(null, true, true)).toBeNull();
  });
  test("잔액 = 액면 − 실 (실이 비면 액면 그대로), 같은 대분류는 가운데 줄에만 이름", () => {
    const rows = topRows(
      [
        job("1", [
          sub("내부인건비", "총괄PM", "4500000", "4500000"),
          sub("SNS", "카드뉴스", "2000000", null),
          sub("SNS", "숏폼", "2000000", "500000"),
          sub("SNS", "참여이벤트", "1500000", "1370300"),
          sub("", "", null, null), // 빈 줄은 뺀다
        ]),
      ],
      true,
    );
    expect(rows.map((r) => r.minor)).toEqual(["총괄PM", "카드뉴스", "숏폼", "참여이벤트"]);
    expect(rows[1]!.rest).toBe(200_000_000n);
    expect(rows[2]!.rest).toBe(150_000_000n);
    // SNS 묶음(1~3): 가운데(2) 에만 이름, 첫 줄·마지막 줄 표시
    expect(rows.map((r) => r.majorLabel)).toEqual([true, false, true, false]);
    expect(rows.map((r) => r.groupFirst)).toEqual([true, true, false, false]);
    expect(rows.map((r) => r.groupLast)).toEqual([true, false, false, true]);
    expect(topTotals(rows)).toEqual({ face: 1_000_000_000n, real: 637_030_000n, rest: 362_970_000n });
  });
  test("빈 대분류는 묶지 않는다", () => {
    const rows = topRows([job("1", [sub("", "가", "1", null), sub("", "나", "1", null)])], true);
    expect(rows.every((r) => r.majorLabel && r.groupFirst && r.groupLast)).toBe(true);
  });
});

describe("IMC 시트 — 아래쪽 예산 사용내역", () => {
  test("PO 와 시트 줄을 지출일자 순으로, PO 에 이어진 줄은 PO 값으로, 날짜 없는 줄은 끝", () => {
    const rows = buildSpendRows(
      [line("1", "2026-10-12", "279000"), line("2", null, "5000"), line("3", "2026-09-01", "1", "11")],
      [po("10", "2026-09-21", "294000"), po("11", "2026-10-01", "291000")],
      "1",
    );
    expect(rows.map((r) => r.key)).toEqual(["po:10", "po:11", "line:1", "line:2"]);
    expect(rows[1]!.lineId).toBe("3"); // PO 11 은 줄 3 에 이어져 있다
    expect(rows[1]!.day).toBe("10월 01일");
    expect(rows[1]!.amount).toBe("291000");
    expect(rows[0]!.kind).toBe("vat");
  });
  test("지워진 PO 를 가리키던 줄(poId 없음)은 다시 시트 줄", () => {
    const rows = buildSpendRows([line("1", "2026-10-12", "1000", null)], [], "1");
    expect(rows[0]!.po).toBeUndefined();
    expect(rows[0]!.lineId).toBe("1");
  });
  test("공제 후 금액: 시트 줄은 계산(부가세 공제), PO 줄은 저장된 값", () => {
    const [r] = buildSpendRows([line("1", "2026-10-12", "1100000")], [], "1");
    expect(afterCents(r!)).toBe(100_000_000n);
    const [p] = buildSpendRows([], [po("10", "2026-09-21", "294000")], "1");
    expect(afterCents(p!)).toBe(100_000n);
  });
  test("요약: 총 예산(액면, 부·포) − 누적 사용(공제 전 합) = 잔여", () => {
    const jobs = [job("1", [sub("SNS", "숏폼", "2000000", null), sub("SNS", "카드뉴스", "1000000", null, false)])];
    const rows = buildSpendRows([line("1", "2026-10-12", "500000")], [po("10", "2026-09-21", "300000")], "1");
    expect(summary(jobs, rows)).toEqual({ budget: 310_000_000n, used: 80_000_000n, left: 230_000_000n });
  });
  test("PO 상태와 빈 줄", () => {
    expect(poStatus({ approved: false, moneyState: "미정산" })).toBe("미승인");
    expect(poStatus({ approved: true, moneyState: "미정산" })).toBe("승인");
    expect(poStatus({ approved: true, moneyState: "부분정산" })).toBe("일부지급");
    expect(poStatus({ approved: true, moneyState: "정산완료" })).toBe("지급완료");
    expect(isBlankSpend({ key: "k", jobId: "1", subtask: "", day: "", memo: "", amount: "", kind: "vat" })).toBe(true);
  });
});

describe("IMC 시트 — 권한 (팀장님 2026-12-08)", () => {
  test("직위 서열: 매니저 < 파트장 < 팀장 < 국장 < 이사 < 대표, 옛 값은 -1", () => {
    expect([...STAFF_POSITIONS]).toEqual(["매니저", "파트장", "팀장", "국장", "이사", "대표"]);
    expect(staffRank("팀장")).toBe(2);
    expect(staffRank("대표")).toBe(5);
    expect(staffRank("PM")).toBe(-1);
    expect(staffRank(null)).toBe(-1);
  });
  test("보기: 세부 권한 'IMC 업무 워크시트' 또는 관리자 (db/051)", () => {
    const who = (roleCode: string, attrs: string[] = [], perms: string[] = []) => ({ roleCode, attributes: new Set(attrs), isSuperuser: false, permissions: new Set(perms) });
    expect(canUseImcSheet(who("ROLE_X", [], ["NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET"]))).toBe(true);
    expect(canUseImcSheet(who("ROLE_X", ["NEOTMS_USER_ATTRIBUTE_IMC"]))).toBe(false);
    expect(canUseImcSheet(who("NEOTMS_SYSADMIN"))).toBe(true);
    expect(canUseImcSheet(who("PRJ_MGR", ["NEOTMS_USER_ATTRIBUTE_PM"]))).toBe(false);
  });
  test("고치기: 내 프로젝트(PM)는 누구나, 남의 것은 팀장 이상 IMC 직원, 관리자는 모두", () => {
    const base = { admin: false, imc: true, involved: false, position: "매니저" };
    expect(mayEditImcSheet({ ...base, involved: true })).toBe(true);
    expect(mayEditImcSheet(base)).toBe(false);
    expect(mayEditImcSheet({ ...base, position: "파트장" })).toBe(false);
    expect(mayEditImcSheet({ ...base, position: "팀장" })).toBe(true);
    expect(mayEditImcSheet({ ...base, position: "이사" })).toBe(true);
    expect(mayEditImcSheet({ ...base, imc: false, position: "대표" })).toBe(false);
    expect(mayEditImcSheet({ ...base, imc: false, admin: true })).toBe(true);
  });
  test("라우트가 등록돼 있다", () => {
    const h = readFileSync(join(__dirname, "../lambdas/neotms/nodejs/neotms/neotms.handler.ts"), "utf8");
    expect(h).toContain("{ path: `${IMC_SHEET}/projects/:id`, method: \"GET\", handler: handleReadImcSheet");
    expect(h).toContain("{ path: `${IMC_SHEET}/lines/:id`, method: \"PATCH\", handler: handleUpdateImcSheetLine");
  });
});
