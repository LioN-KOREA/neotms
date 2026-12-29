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
    const mice = read("db/005_access_control.sql")
      .split("(VALUES")
      .map((b) => b.split(";")[0]!)
      .filter((b) => b.includes("role_code = 'NEOTMS_MICE'"));
    expect(mice).toHaveLength(1);
    expect(mice[0]).not.toContain(W);
    expect(mice[0]).not.toContain("NEOTMS_PERMISSION_PROJECT_BILLING_SECTION");
  });

  test("스쿼시 뒤에도 001 이 최종 권한 목록·공제 종류를 들고 있다", () => {
    const names = (sql: string) => {
      const from = sql.indexOf("CONSTRAINT ck_sys_role_permission CHECK");
      return sql.slice(from, sql.indexOf(")))", from)).match(/NEOTMS_PERMISSION_[A-Z0-9_]+/g);
    };
    /*
     * db/010 은 2026-12-29 스쿼시 때 사라졌다. 접을 수 있었던 이유가 바로 이것 — 010 의 CHECK 두
     * 개가 001 의 것과 한 글자도 다르지 않았다. 이제 확인할 것은 두 파일이 같은지가 아니라 001 이
     * 최종 상태를 들고 있는지다.
     */
    const base = read("db/001_schemas.sql");
    expect(names(base)).toContain("NEOTMS_PERMISSION_PROJECT_BILLING_WRITE");
    expect(base).toContain("line_deduct IN ('vat', 'wht', 'none', 'etc')");
    /*
     * 010 의 권한 부여 두 줄은 005 로 옮기지 않고 지웠다. 005 는 010 이 적용된 뒤의 dev DB 에서
     * 다시 뽑은 것이라 이미 반영돼 있다 — 일곱 역할 블록 중 MICE 를 뺀 여섯에 청구 작성이 글자
     * 그대로 들어 있고, MICE 에는 지울 청구 섹션 자체가 없다. 옛 체인으로 만든 DB 와 새 파일로
     * 만든 DB 가 261개 권한을 똑같이 들고 있는 것으로 확인했다.
     *
     * 그래서 여기서 지키는 것은 파생 규칙이 코드로 남아 있는지가 아니라 결과다: MICE 만 빼고
     * 모두 가진다. 아무것도 안 바꾸는 INSERT 를 남겨 두면 그게 권한을 주는 장치처럼 읽힌다.
     */
    const grants = read("db/005_access_control.sql");
    const roleBlocks = grants
      .split("(VALUES")
      .map((b) => b.split(";")[0]!)
      .filter((b) => b.includes("role_code"));
    const withWrite = roleBlocks.filter((b) => b.includes("'NEOTMS_PERMISSION_PROJECT_BILLING_WRITE'"));
    expect(withWrite).toHaveLength(roleBlocks.length - 1);
    expect(roleBlocks.find((b) => !b.includes("'NEOTMS_PERMISSION_PROJECT_BILLING_WRITE'"))).toContain(
      "NEOTMS_MICE",
    );
  });
});
