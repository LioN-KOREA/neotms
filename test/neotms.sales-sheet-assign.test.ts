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
    /* db/008 은 2026-12-29 스쿼시 때 001 로 접혔다 — ALTER 가 아니라 칼럼 선언으로. */
    const sql = read("db/001_schemas.sql");
    expect(sql).toMatch(/CREATE TABLE job \([\s\S]*?sales_staff_id\s+bigint REFERENCES staff \(id\)/);
    expect(sql).toMatch(/CREATE TABLE project \([\s\S]*?prj_mgr_prev_id\s+bigint REFERENCES staff \(id\)/);
    expect(read("db/003_index_common.sql")).toContain("CREATE INDEX ix_job_sales_staff ON job");
  });
});
