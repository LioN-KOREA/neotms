/**
 * 업무 워크시트 종류와 접근 (팀장님 2026-12-03): PM 업무 워크시트는 PM 역할과 시스템관리자(역할 또는 속성)만,
 * 타PM 시트는 같은 종류(PM)끼리만 — 관리자는 모두. 관리자에게만 시트 종류 손잡이.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  canUsePmSheet,
  isSheetAdmin as serverAdmin,
  mayOpenSheetOf,
} from "../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsSheetAccess";
import { isSheetAdmin, SHEET_KINDS, sheetKindAt, sheetKindsFor } from "../frontend/src/shared/sheetKinds";

const SUPER = "NEOTMS_USER_ATTRIBUTE_SUPERUSER";
const who = (roleCode: string | null, attrs: string[] = [], isSuperuser = false) => ({
  roleCode,
  attributes: new Set(attrs),
  isSuperuser,
});
const profile = (roleCode: string | null, attrs: string[] = []) => ({ roleCode, attributes: attrs, bootstrapAdmin: false });

describe("server: who may use the PM sheet", () => {
  test("PM role and administrators (role or attribute) only", () => {
    expect(canUsePmSheet(who("PRJ_MGR"))).toBe(true);
    expect(canUsePmSheet(who("NEOTMS_SYSADMIN"))).toBe(true);
    expect(canUsePmSheet(who("SALES_MGR", [SUPER]))).toBe(true);
    expect(canUsePmSheet(who("SALES_MGR"))).toBe(false);
    expect(canUsePmSheet(who(null))).toBe(false);
    expect(serverAdmin(who("SALES_MGR", [], true))).toBe(true);
  });
  test("another person's sheet: PM sees PMs only, admin sees all", () => {
    const pm = who("PRJ_MGR");
    expect(mayOpenSheetOf(pm, { roleCode: "PRJ_MGR", admin: false })).toBe(true);
    expect(mayOpenSheetOf(pm, { roleCode: "NEOTMS_SYSADMIN", admin: true })).toBe(false);
    expect(mayOpenSheetOf(pm, { roleCode: "SALES_MGR", admin: false })).toBe(false);
    expect(mayOpenSheetOf(who("NEOTMS_SYSADMIN"), { roleCode: "SALES_MGR", admin: false })).toBe(true);
  });
  test("sheet routes are wrapped; handover sending and prefs are not", () => {
    const h = readFileSync(path.join(__dirname, "../lambdas/neotms/nodejs/neotms/neotms.handler.ts"), "utf8");
    expect(h).toContain('{ path: "/api/v0/pm-sheet", method: "GET", handler: pmSheetOnly(handleGetPmSheet)');
    expect(h).toContain('{ path: "/api/v0/pm-sheet/staff", method: "GET", handler: pmSheetOnly(handleListPmStaff)');
    expect(h).toContain('{ path: "/api/v0/pm-sheet/handovers", method: "POST", handler: handleCreateHandovers,');
    expect(h).toContain('{ path: "/api/v0/pm-sheet/prefs", method: "GET", handler: handleReadMyPmPrefs,');
  });
});

describe("screen: sheet kinds", () => {
  test("only built kinds; PM sheet at /workspace", () => {
    expect(SHEET_KINDS.map((k) => k.kind)).toEqual(["pm"]);
    expect(sheetKindAt("/workspace")?.kind).toBe("pm");
  });
  test("PM gets the PM sheet, admin gets every kind, others none", () => {
    expect(sheetKindsFor(profile("PRJ_MGR")).map((k) => k.kind)).toEqual(["pm"]);
    expect(sheetKindsFor(profile("NEOTMS_SYSADMIN"))).toEqual(SHEET_KINDS);
    expect(sheetKindsFor(profile("SALES_MGR", [SUPER]))).toEqual(SHEET_KINDS);
    expect(sheetKindsFor(profile("SALES_MGR"))).toEqual([]);
    expect(sheetKindsFor(undefined)).toEqual([]);
    expect(isSheetAdmin(profile("ROLE_X", [SUPER]))).toBe(true);
  });
  test("menu hidden without a kind; switcher only for admins", () => {
    const src = (p: string) => readFileSync(path.join(__dirname, "../frontend/src", p), "utf8");
    expect(src("shared/permissions.ts")).toContain("(!item.workSheet || sheetKindsFor(profile).length > 0)");
    expect(src("NeotmsApp.tsx")).toContain("{full && isSheetAdmin(profile) ? <SheetKindSwitcher /> : null}");
    expect(src("routes.tsx")).toContain("<RequireSheetKind>");
  });
});
