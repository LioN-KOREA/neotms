import { readFileSync } from "node:fs";
import { SalesSheetAssignOps } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsProject.dbops";
import { SalesSheetAssignSchema } from "../lambdas/neotms/nodejs/neotms/neotms.schemas";
import * as v from "valibot";

/* 영업 시트 배정 (팀장님 2026-12-21, db/008). */
const read = (f: string) => readFileSync(f, "utf8");

describe("영업 시트 배정", () => {
  test("영업 시트는 작업에 고정된 주인(sales_staff_id)을 먼저 보고, 없으면 프로젝트 영업담당을 따른다", () => {
    const s = read("lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops.ts");
    expect(s).toContain("COALESCE(j.sales_staff_id, p.prj_mgr_id) = :staff_id");
    expect(s).toContain("COALESCE(j.sales_staff_id, p.prj_mgr_id) = s.id");
    expect(s).not.toMatch(/p\.prj_mgr_id = :staff_id/);
  });
  test("전체 이전은 고정을 모두 풀고, 이후 한정은 고정 없는 작업을 직전 영업담당에 고정한다", () => {
    const all = SalesSheetAssignOps("5", "all").sql;
    expect(all).toContain("SET sales_staff_id = NULL");
    const future = SalesSheetAssignOps("5", "future").sql;
    expect(future).toContain("sales_staff_id IS NULL");
    expect(future).toContain("prj_mgr_prev_id");
    expect(future).toContain("IS DISTINCT FROM");
  });
  test("방식은 all / future 둘뿐", () => {
    expect(v.safeParse(SalesSheetAssignSchema, { mode: "all" }).success).toBe(true);
    expect(v.safeParse(SalesSheetAssignSchema, { mode: "future" }).success).toBe(true);
    expect(v.safeParse(SalesSheetAssignSchema, { mode: "x" }).success).toBe(false);
  });
  test("라우트·DB 파일", () => {
    expect(read("lambdas/neotms/nodejs/neotms/neotms.handler.ts")).toContain("${PROJECTS}/:id/sales-sheet");
    const sql = read("db/008_sales_sheet_assign.sql");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS sales_staff_id");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS prj_mgr_prev_id");
  });
});
