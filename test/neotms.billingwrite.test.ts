// 팀장님 2026-12-29 (db/010): '청구·정산 등록' 권한은 MICE 만 빼고, PO 없는 지출 줄도 8.8% 를 저장한다.
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(path.join(here, "..", file), "utf8");
const W = "NEOTMS_PERMISSION_PROJECT_BILLING_WRITE";

describe("청구·정산 등록 권한", () => {
  test("저장과 첨부 올리기는 새 권한으로 막는다", () => {
    const handler = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    for (const name of ["handleSaveBilling", "handleBillingUpload"]) {
      expect(handler).toMatch(new RegExp(`handler: ${name}, permission: ${W}`));
    }
  });

  test("MICE 는 새로 설치해도 이 권한과 확인 칸이 없다", () => {
    const mice = read("db/003_access_control.sql")
      .split("(VALUES")
      .map((b) => b.split(";")[0]!)
      .filter((b) => b.includes("role_code = 'NEOTMS_MICE'"));
    expect(mice).toHaveLength(1);
    expect(mice[0]).not.toContain(W);
    expect(mice[0]).not.toContain("NEOTMS_PERMISSION_PROJECT_BILLING_SECTION");
  });

  test("001 과 010 이 같은 권한 목록·공제 종류를 둔다", () => {
    const names = (sql: string) => {
      const from = sql.indexOf("CONSTRAINT ck_sys_role_permission CHECK");
      return sql.slice(from, sql.indexOf(")))", from)).match(/NEOTMS_PERMISSION_[A-Z0-9_]+/g);
    };
    const base = read("db/001_schemas.sql");
    const change = read("db/010_billing_write_and_etc_deduct.sql");
    expect(names(change)).toEqual(names(base));
    for (const sql of [base, change]) expect(sql).toContain("line_deduct IN ('vat', 'wht', 'none', 'etc')");
  });
});
