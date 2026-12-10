// 메뉴 숫자 배지 (팀장님 2026-12-10).
import { readFileSync } from "node:fs";
import path from "node:path";
import { badgeForGroup, badgeForPath, badgeText, badgeTitle, type MenuBadgeCounts } from "../frontend/src/shared/menuBadges";
import { FINANCE_ROLE_NAMES, isFinanceRole } from "../lambdas/neotms/nodejs/neotms/profile/NeotmsBadges";

const counts: MenuBadgeCounts = {
  handover: 2,
  invoiceConfirm: 1,
  salesUnhanded: 3,
  salesUnbilled: 4,
  billingRequests: 5,
  invoices: 6,
};

describe("menu badges", () => {
  it("puts PM handovers, PM invoice confirm requests and both sales counts on 업무 워크시트", () => {
    expect(badgeForPath(counts, "/workspace")).toBe(10);
  });

  it("shows the invoice confirm requests on 인보이스 확인·제출 too", () => {
    expect(badgeForPath(counts, "/invoice-submissions")).toBe(1);
  });

  it("counts 청구 요청 and 번역가 인보이스 separately and sums them on the 결제 rail", () => {
    expect(badgeForPath(counts, "/payment/billing-requests")).toBe(5);
    expect(badgeForPath(counts, "/payment/invoices")).toBe(6);
    expect(badgeForPath(counts, "/payment/settlements")).toBe(0); // 정산 확인은 세지 않는다
    expect(badgeForGroup(counts, ["/payment/purchase-orders", "/payment/invoices", "/payment/billing-requests", "/payment/settlements"])).toBe(11);
  });

  it("shows no finance badge to somebody outside the 경영지원부 role", () => {
    const pm = { ...counts, billingRequests: null, invoices: null };
    expect(badgeForPath(pm, "/payment/billing-requests")).toBe(0);
    expect(badgeForPath(pm, "/payment/invoices")).toBe(0);
  });

  it("hides zero and caps at 99+", () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(7)).toBe("7");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(100)).toBe("99+");
    expect(badgeForPath(undefined, "/workspace")).toBe(0);
  });

  it("explains the worksheet number by kind", () => {
    expect(badgeTitle(counts, "/workspace")).toBe(
      "인계 확인 대기 2건 · 인보이스 확인요청 1건 · 인계 안 된 진행 프로젝트 3건 · 청구 요청 안 한 납품 프로젝트 4건",
    );
  });

  it("treats the role '경지부' (and '경영지원부') as 경영지원부", () => {
    expect(FINANCE_ROLE_NAMES).toContain("경지부");
    expect(isFinanceRole("경지부")).toBe(true);
    expect(isFinanceRole("경영지원부")).toBe(true);
    expect(isFinanceRole("영업담당자")).toBe(false);
    expect(isFinanceRole(null)).toBe(false);
  });

  it("registers GET /me/badges for any staff", () => {
    const handler = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/neotms.handler.ts"), "utf8");
    expect(handler).toMatch(/path: "\/api\/v0\/me\/badges", method: "GET", handler: handleGetBadges, anyStaff: true/);
  });

  it("counts partly billed delivered projects, and leaves 정산 out", () => {
    const sql = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/profile/NeotmsBadges.ts"), "utf8");
    expect(sql).toContain("IS DISTINCT FROM '전체 청구 요청'");
    expect(sql).toContain("IS DISTINCT FROM '전체 발행'");
    expect(sql).not.toMatch(/settle/i);
  });
});
