// 계정 전환 (팀장님 2026-12-08) — 시스템관리자가 다른 사용자 계정으로 화면을 써 본다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
// 토큰 검증기(jose, ESM)는 이 시험과 상관없어 가짜로 둔다.
jest.mock("../lambdas/neotms/nodejs/auth/NeotmsTokenVerifier", () => ({ verifyAccessToken: jest.fn(), _resetTokenVerifier: jest.fn() }));

import { ACT_AS_HEADER, actAsTarget, mayActAs, resolveActAs, type NeotmsCaller } from "../lambdas/common/layers/nodejs/auth/NeotmsAuthGuard";

const src = (rel: string) => readFileSync(join(__dirname, "../lambdas/neotms/nodejs", rel), "utf8");
const caller = (roleCode: string | null, attrs: string[] = [], isSuperuser = false): NeotmsCaller => ({
  sub: "s",
  staffId: "3",
  mgrId: "admin",
  name: "관리자",
  email: "",
  corpCode: null,
  roleId: "1",
  roleCode,
  roleName: null,
  permissions: new Set<string>(),
  attributes: new Set(attrs),
  isSuperuser,
  viewScope: null,
  seesEveryRow: true,
});

describe("계정 전환", () => {
  test("시스템관리자(역할·속성·슈퍼유저)만 전환할 수 있다", () => {
    expect(mayActAs(caller("NEOTMS_SYSADMIN"))).toBe(true);
    expect(mayActAs(caller("PRJ_MGR", ["NEOTMS_USER_ATTRIBUTE_SUPERUSER"]))).toBe(true);
    expect(mayActAs(caller("PRJ_MGR", [], true))).toBe(true);
    expect(mayActAs(caller("PRJ_MGR"))).toBe(false);
    expect(mayActAs(caller("SALES_MGR", ["NEOTMS_USER_ATTRIBUTE_IMC"]))).toBe(false);
  });
  test("헤더는 대소문자 상관없이 읽고, 비면 없음", () => {
    expect(ACT_AS_HEADER).toBe("x-neotms-act-as");
    expect(actAsTarget({ "X-Neotms-Act-As": " 15 " })).toBe("15");
    expect(actAsTarget({ "x-neotms-act-as": "" })).toBeNull();
    expect(actAsTarget({ authorization: "Bearer x" })).toBeNull();
    expect(actAsTarget(undefined)).toBeNull();
  });
  test("관리자가 아니면 헤더를 보내도 거절(403) — 데이터베이스를 읽기 전에", async () => {
    const r = await resolveActAs(caller("PRJ_MGR"), "15");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(403);
  });
  test("번호가 아니면 400, 자기 자신이면 그대로", async () => {
    const bad = await resolveActAs(caller("NEOTMS_SYSADMIN"), "abc");
    expect(!bad.ok && bad.response.status).toBe(400);
    const self = await resolveActAs(caller("NEOTMS_SYSADMIN"), "3");
    expect(self.ok && self.caller.staffId).toBe("3");
  });
  test("가드·프로필·CORS·하이웍스가 이어져 있다", () => {
    const guard = src("auth/NeotmsAuthGuard.ts");
    expect(guard).toContain("const target = actAsTarget(headers);");
    expect(guard).toContain("toCaller(`act-as:${staff.staffId}`, staff, NO_AUTHORITY, permissions, attributes)");
    expect(guard).toContain("NEOTMS ACT-AS:");
    expect(src("neotms/neotms.handler.ts")).toContain('"X-Neotms-Act-As"');
    expect(src("neotms/neotms.handler.ts")).toContain("getProfile(identityOf(request), request.headers)");
    const hw = src("neotms/hiworks/NeotmsHiworksManager.ts");
    expect(hw.match(/if \(caller\.actingAs\) return/g)?.length).toBe(3);
  });
});
