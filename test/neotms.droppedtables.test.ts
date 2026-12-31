// SPDX-License-Identifier: MIT
//
// 쓰이지 않아 지운 테이블 열다섯 개가 다시 생기지 않도록 하는 테스트 (2026-12-30).
//
// 지운 근거는 "아무도 읽지도 쓰지도 않는다" 하나였다. 그 근거는 시간이 지나면 조용히 무너진다 —
// 누군가 스키마에 테이블을 되살리거나(ETL 이 채울 곳이 필요해서), 지운 테이블 이름을 SQL 에 적거나,
// PO 기준 워크시트의 라우트를 되돌리면 된다. 셋 다 테스트 없이는 아무 증상이 없다: 빈 테이블은
// 아무것도 깨뜨리지 않고, 닿을 수 없는 라우트도 마찬가지다. 그래서 여기서 못을 박는다.
//
// **되살려야 할 이유가 생기면 이 파일을 고쳐라.** 막으려는 것은 결정의 번복이 아니라, 결정이
// 있었다는 사실을 모른 채 되돌아오는 것이다. db/repair_drop_obsolete_tables.sql 과
// 001_schemas.sql 끝의 기록에 왜 지웠는지가 테이블마다 적혀 있다.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const here = (...p: string[]) => readFileSync(join(__dirname, "..", ...p), "utf8");
const db = (f: string) => here("db", f);

/** 주석을 걷어낸 SQL — 기록용으로 이름을 적어 둔 것과 실제 구문을 가른다. */
const sqlCode = (f: string) =>
  db(f)
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/--[^\n]*/g, "");

/**
 * 지운 열다섯. 앞의 열둘은 LKTMS 를 그대로 옮겼다가 쓸 일이 없던 것들이고, 뒤의 셋은 PO 한 건이
 * 한 행이던 첫 워크시트(POC)다.
 */
const DROPPED = [
  "invoice_customer",
  "invoice_customer_payment",
  "customer_rate",
  "customer_rate_log",
  "cat_tool",
  "linguist_task",
  "corp_profile_kor",
  "corp_profile_eng",
  "corp_code_seq",
  "modify_log",
  "job_move_log",
  "purchase_order_log",
  "workspace_column",
  "workspace_cell",
  "workspace_row_style",
] as const;

/**
 * `cat_tool` 은 `translator_cat_tool` 의 꼬리이기도 하다. 남아 있는 그 테이블을 지운 것으로
 * 잘못 읽지 않도록, 낱말 경계로만 찾되 앞에 `_` 가 붙은 것은 뺀다.
 */
const mentions = (text: string, table: string) =>
  new RegExp(String.raw`(?<![A-Za-z0-9_])${table}(?![A-Za-z0-9_])`).test(text);

describe("지운 테이블은 스키마에 없다", () => {
  const schema = db("001_schemas.sql");

  test.each(DROPPED)("%s 를 만들지 않는다", (table) => {
    expect(schema).not.toMatch(new RegExp(String.raw`^CREATE TABLE ${table}\b`, "m"));
  });

  test("테이블 수는 51 이고, 파일 끝의 기록과 같다", () => {
    const created = schema.match(/^CREATE TABLE /gm) ?? [];
    expect(created).toHaveLength(51);
    // 숫자를 두 군데 적어 두면 갈라진다. 기록 쪽이 실제와 같은지 함께 본다.
    expect(schema).toContain("-- Table count: 51.");
  });

  test.each(["003_index_common.sql", "003_index_pgroonga.sql", "003_index_pgbigm.sql"])(
    "%s 에 지운 테이블의 인덱스가 없다",
    (file) => {
      const code = sqlCode(file);
      for (const table of DROPPED) expect(mentions(code, table)).toBe(false);
    },
  );

  test("씨앗 심기와 권한 파일도 지운 테이블을 건드리지 않는다", () => {
    for (const file of ["004_initial_seeding.sql", "005_access_control.sql"]) {
      const code = sqlCode(file);
      for (const table of DROPPED) expect(mentions(code, table)).toBe(false);
    }
  });

  /*
   * 지우는 스크립트는 **있는 DB** 를 파일과 맞추는 용도다. 001 만 고치면 새로 만든 DB 와 이미
   * 만들어 둔 DB 가 서로 다른 스키마가 되는데, 빈 테이블은 아무 증상이 없으므로 그 차이는
   * 드러나지 않는다.
   */
  test("있는 DB 를 맞추는 스크립트가 열다섯 개를 모두 지운다", () => {
    const repair = db("repair_drop_obsolete_tables.sql");
    for (const table of DROPPED) {
      expect(repair).toContain(`DROP TABLE IF EXISTS ${table}`);
    }
    // RESTRICT 여야 한다. CASCADE 면 "아무도 안 본다" 가 틀렸을 때 그 증거까지 같이 지운다.
    expect(repair).not.toMatch(/DROP TABLE[^;]*CASCADE/);
    expect((repair.match(/DROP TABLE IF EXISTS \w+\s+RESTRICT;/g) ?? []).length).toBe(DROPPED.length);
  });
});

describe("지운 테이블을 가리키는 코드가 없다", () => {
  /*
   * 소스 전체를 읽지 않고 SQL 이 모여 있는 곳만 본다 — 이 저장소의 SQL 은 전부 `.dbops.ts` 에
   * 있고(그게 규칙이다), 테이블 이름이 나올 수 있는 다른 자리는 핸들러의 경로뿐이다.
   */
  test("어떤 .dbops.ts 도 지운 테이블을 질의하지 않는다", () => {
    const { globSync } = require("node:fs") as typeof import("node:fs");
    const files = globSync(join(__dirname, "..", "lambdas", "**", "*.dbops.ts"));
    expect(files.length).toBeGreaterThan(40);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const table of DROPPED) {
        if (mentions(text, table)) {
          throw new Error(`${file} 가 지운 테이블 ${table} 를 가리킨다`);
        }
      }
    }
  });

  /*
   * PO 기준 워크시트는 화면이 없는 채로 남아 있었다 — 라우트·핸들러·훅이 전부 멀쩡했고 부르는
   * 곳만 없었다. 그 상태는 타입 검사도 린트도 잡지 못하므로, 되돌아오면 여기서 걸린다.
   */
  test("PO 기준 워크시트의 라우트와 모듈이 없다", () => {
    const handler = here("lambdas", "neotms", "nodejs", "neotms", "neotms.handler.ts");
    expect(handler).not.toMatch(/Workspace/);
    expect(handler).not.toContain('"/api/v0/workspace"');
    expect(() => here("lambdas", "neotms", "nodejs", "neotms", "workspace")).toThrow();
  });

  /*
   * 권한 이름만은 남겼다. 지금의 시트 라우트가 전부 이 이름을 쓰고 sys_role_permission 의 행도
   * 이 이름이라, 바꾸면 세 곳을 함께 고쳐야 하는데 달라지는 동작은 없다. 왜 그런지 핸들러에
   * 적어 두었고, 그 설명이 사라지면 다음 사람은 없는 테이블을 찾아다니게 된다.
   */
  test("WORKSPACE_READ 권한은 남아 있고, 그 이름의 내력이 적혀 있다", () => {
    const handler = here("lambdas", "neotms", "nodejs", "neotms", "neotms.handler.ts");
    expect(handler).toContain("NEOTMS_PERMISSION_WORKSPACE_READ");
    expect(handler).toMatch(/WHY THE PERMISSION IS CALLED "WORKSPACE" AND NOTHING HERE IS/);
  });

  test("프런트엔드에 워크시트 POC 의 호출과 훅이 없다", () => {
    for (const file of [
      join("frontend", "src", "apis", "neotms.api.ts"),
      join("frontend", "src", "apis", "queries", "neotms.query.ts"),
      join("frontend", "src", "apis", "neotms.types.ts"),
    ]) {
      const text = here(file);
      // `PoWorkspaceFormat`(발주 요청 메일의 작업용 파일 형식)은 상관없는 이름이라 남는다.
      expect(text.replace(/PoWorkspaceFormat|PO_WORKSPACE_FORMATS/g, "")).not.toMatch(/Workspace/);
    }
  });

  /*
   * `neotmsKeys.workspace` 는 남는다 — 지금의 '나의 업무'(pmsheet)가 `['workspace','pm',…]` 를
   * 쓰기 때문이다. 작업·발주를 고치면 그 시트를 다시 읽어야 하므로, 이 키가 두 목록에서 빠지면
   * 저장된 값과 보이는 값이 갈린다. 이름이 겹칠 뿐 지운 것과는 무관하다.
   */
  test("작업·발주 수정이 여전히 시트를 다시 읽게 한다", () => {
    const mutation = here("frontend", "src", "apis", "queries", "neotms.mutation.ts");
    expect(mutation).not.toMatch(/Workspace/);
    expect((mutation.match(/neotmsKeys\.workspace\b/g) ?? []).length).toBe(2);
    expect(here("frontend", "src", "apis", "pmsheet.api.ts")).toContain("['workspace', 'pm']");
  });
});
