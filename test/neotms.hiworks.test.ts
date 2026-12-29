// SPDX-License-Identifier: MIT
//
// The Hiworks credential vault (db/013): storing one person's own sign-in, and the rules that make
// storing it defensible rather than merely convenient.
//
// This file imports the real modules and builds real statements, like neotms.workspace.test.ts and
// for the same reason: the properties that matter here are not visible as substrings. "The settings
// screen cannot leak ciphertext" is a fact about which columns a SELECT names, and a refactor can
// add one without changing a word of the surrounding code.
//
// The facts these tests keep true:
//
//   1. **One person has one credential, as a key constraint.** `staff_id` is the primary key. The
//      first draft of 013 had a surrogate identity key with staff_id merely a column, which lets a
//      bug leave two rows behind - after which every read is "the most recent one, probably" and a
//      mail can go out from an account the person thought they had replaced.
//   2. **The common read cannot leak the secret.** Opening 내 정보 selects the masked hint and the
//      timestamps and NOT ONE secret column, so the frequent read is safe even if a response shape
//      were wrong.
//   3. **A ciphertext is useless in another row.** The KMS encryption context carries the staff id,
//      so moving a wrapped key between rows makes the unwrap fail instead of yielding somebody
//      else's password. Without it, UPDATE access to this table is read access to any colleague's
//      credential.
//   4. **Storing is optional and nothing degrades without it.** Both mail schemas accept empty
//      credentials and fall back to the dialog, which is how the feature worked before this table
//      existed.
//   5. **The screen is not permissioned.** It shows the caller their own settings, so a grant could
//      only ever be a way to take somebody's access to their own account away.
//
// The AES-GCM round trip at the end is the one test here that computes rather than inspects. It
// does not touch KMS - it exercises the same algorithm, nonce width and tag width the module names,
// against the standard library, so that a change to one of those constants fails here rather than
// at the first Decrypt after a deploy.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";

import {
  HiworksCredentialDeleteOps,
  HiworksCredentialSaveOps,
  HiworksCredentialSealedOps,
  HiworksCredentialStatusOps,
} from "../lambdas/neotms/nodejs/neotms/hiworks/NeotmsHiworks.dbops.js";
import { maskHiworksId } from "../lambdas/neotms/nodejs/neotms/hiworks/NeotmsHiworksManager.js";
import { param, toPositional } from "../lambdas/common/layers/nodejs/utils/PostgresUtils.js";
import { NeotmsMenu } from "../lambdas/neotms/nodejs/neotms/NeotmsMenus.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const sql = (file: string) => readFileSync(path.join(here, "..", "db", file), "utf8");
const lambda = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "lambdas", "neotms", "nodejs", ...segments), "utf8");
/**
 * The shared layer, which is now inside the typecheck gate rather than excluded LPX base code.
 * KmsEnvelopeUtils lives here, not under `lambdas/neotms/nodejs/utils`.
 */
const shared = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "lambdas", "common", "layers", "nodejs", ...segments), "utf8");
const client = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "frontend", "src", ...segments), "utf8");
/** Comments stripped, for assertions that a module does NOT do something it discusses. */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const sealedFixture = {
  ciphertext: Buffer.from([0x01, 0x02, 0xfe, 0xff]),
  iv: Buffer.alloc(12, 0x07),
  tag: Buffer.alloc(16, 0x09),
  wrappedDataKey: Buffer.from([0xde, 0xad, 0xbe, 0xef]),
  kmsKeyId: "arn:aws:kms:ap-northeast-2:123456789012:key/abc",
};

describe("the Hiworks credential vault", () => {
  test("one person has one credential, and that is the primary key", () => {
    /*
     * The structural correction to the first draft of 013, which had
     * `hiworks_credentials_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY` with staff_id as an
     * ordinary column. A transaction does not make one-row-per-person true; a key does.
     *
     * It used to be asserted in two files - 001 built the table fresh and db/013 added it to a
     * database that already had data - and the pair could drift into a schema that depended on
     * which path a deployment took. The squash left one definition.
     */
    const text = sql("001_schemas.sql");
    expect(text).toMatch(/staff_id\s+bigint PRIMARY KEY REFERENCES staff \(id\) ON DELETE CASCADE/);
    // And no surrogate key sneaking back in beside it.
    expect(text).not.toMatch(/hiworks_credentials?_id/);
  });

  test("the table is the nine columns and nothing else", () => {
    /*
     * This compared 001's definition against db/013's, which the squash removed. What is left is
     * the shape itself: a rename or an extra column has to be deliberate here, and a tenth column
     * appearing on a table that holds a wrapped data key is worth a failing test.
     */
    const columnsOf = (file: string) => {
      const body = /CREATE TABLE staff_hiworks_credential \(([\s\S]*?)\n\);/.exec(
        sql(file),
      )?.[1];
      expect(body).toBeDefined();
      const lines = (body ?? "").split("\n").map((line) => line.replace(/--[^\n]*/g, "").trim());
      /*
       * Everything before the first CONSTRAINT is a column. Cutting there rather than filtering
       * CONSTRAINT lines out matters because the CHECKs are INLINE and one of them spans four
       * lines - whose continuation lines are not column definitions and do not begin with the
       * word, so a filter lets them through as columns named `AND` and `)`.
       */
      const firstConstraint = lines.findIndex((line) => line.startsWith("CONSTRAINT"));
      return lines
        .slice(0, firstConstraint === -1 ? lines.length : firstConstraint)
        .filter((line) => line.length > 0)
        .map((line) => line.replace(/,$/, "").split(/\s+/).slice(0, 2).join(" "));
    };
    expect(columnsOf("001_schemas.sql")).toEqual([
      "staff_id bigint",
      "hiworks_id_hint text",
      "secret_ciphertext bytea",
      "secret_iv bytea",
      "secret_tag bytea",
      "wrapped_data_key bytea",
      "kms_key_id text",
      "created_at timestamptz",
      "updated_at timestamptz",
    ]);
  });

  test("opening 내 정보 reads no secret column", () => {
    /*
     * The property that makes the FREQUENT read of this table the safe one. Somebody visiting their
     * settings page selects a masked hint and two timestamps; the ciphertext, the nonce, the tag
     * and the wrapped key are not in the result set at all, so no response-shaping mistake can
     * send them.
     *
     * The sealed read exists separately and is called from one place - resolving credentials for a
     * send that is about to happen.
     */
    const status = HiworksCredentialStatusOps("42").sql;
    for (const secret of ["secret_ciphertext", "secret_iv", "secret_tag", "wrapped_data_key"]) {
      expect(status).not.toContain(secret);
    }
    expect(status).toContain("hiworks_id_hint");

    const sealed = HiworksCredentialSealedOps("42").sql;
    for (const secret of ["secret_ciphertext", "secret_iv", "secret_tag", "wrapped_data_key"]) {
      expect(sealed).toContain(secret);
    }
  });

  test("every statement is narrowed by the caller's own staff id", () => {
    /*
     * Not scoped by `staff.view_scope`, and it could not be: view scope widens access to COMPANY
     * data, and a colleague's password is not company data at any scope. The narrowing is identity,
     * in every statement, with no listing op for there to be an exception to.
     */
    for (const ops of [
      HiworksCredentialStatusOps("42"),
      HiworksCredentialSealedOps("42"),
      HiworksCredentialDeleteOps("42"),
      HiworksCredentialSaveOps("42", "ab***@x.com", sealedFixture),
    ]) {
      expect(ops.sql).toMatch(/staff_id = :staff_id|staff_id,|:staff_id/);
      expect(ops.parameters?.some((p) => p.name === "staff_id")).toBe(true);
    }
    // There is no op that reads more than one person's row.
    const dbops = code(lambda("neotms", "hiworks", "NeotmsHiworks.dbops.ts"));
    /*
     * Every read of the table carries its own narrowing. Checked by looking at what follows each
     * FROM rather than by counting them, so a second read added without a WHERE fails here.
     */
    const reads = [...dbops.matchAll(/FROM staff_hiworks_credential([\s\S]{0,160})/g)];
    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) {
      expect(read[1]).toContain("staff_id = :staff_id");
    }
    expect(dbops).not.toContain("scopeClause");
  });

  test("the ciphertext is bound to its owner through the KMS encryption context", () => {
    /*
     * The quiet one, and the one whose absence would be hardest to notice: without the staff id in
     * the encryption context, every wrapped key in the table is interchangeable. Anybody who can
     * UPDATE this table could copy a colleague's row onto their own staff_id and read the password
     * back through the ordinary send path - no KMS permission of their own required.
     *
     * Asserted as the literal pairs, because this is one of the few things in the system that
     * cannot be changed later: the context is part of the ciphertext's identity, so editing these
     * strings makes every stored credential unreadable.
     */
    const manager = code(lambda("neotms", "hiworks", "NeotmsHiworksManager.ts"));
    expect(manager).toMatch(/app:\s*"neotms"/);
    expect(manager).toMatch(/purpose:\s*"hiworks"/);
    expect(manager).toMatch(/staffId,?\s*\}/);
    // Both directions use the same context - a seal the application cannot open is not a feature.
    expect(manager).toContain("encryptionContextFor(caller.staffId)");
    const envelope = code(lambda("..", "..", "common", "layers", "nodejs", "utils", "KmsEnvelopeUtils.ts"));
    expect(envelope).toContain("EncryptionContext: { ...context }");
  });

  test("every failure is logged with its cause, and no log line can carry a credential", () => {
    /*
     * This started as "the manager never logs at all", which is the rule the handover manager
     * follows. It was relaxed deliberately: the non-production deployments share one database, so
     * "this deployment cannot use the key that wrapped this row" is an EXPECTED failure there, and
     * one that is indistinguishable - from the outside - from Hiworks refusing a password. Silence
     * made the common case undiagnosable.
     *
     * So the rule is now narrower and stronger than "no logging": every console call is checked for
     * what it could carry. The password and the id must never reach a log line in ANY branch, and
     * these lines are written on exactly the paths where one is in scope.
     */
    const managerRaw = lambda("neotms", "hiworks", "NeotmsHiworksManager.ts");
    const manager = code(managerRaw);

    // Every log line is tagged, so "was it the key or was it Hiworks" is a grep.
    const calls = [...manager.matchAll(/console\.(?:log|warn|error|info|debug)\(([\s\S]*?)\);/g)];
    expect(calls.length).toBeGreaterThanOrEqual(5);
    for (const call of calls) {
      const argument = call[1] ?? "";
      expect(argument).toContain("[hiworks]");
      /*
       * The assertion that matters. `caller.staffId` is allowed - an internal row id that
       * identifies the person for support without being a secret. Anything that could hold the
       * credential is not.
       */
      expect(argument).not.toMatch(/password|hiworksId|hiworksPassword|\binput\b|credentials\./i);
    }

    /*
     * `GenerateDataKey` on every save rather than re-using the stored key is what keeps GCM's nonce
     * rule satisfiable: a repeat would need a fresh random nonce AND a fresh random key to collide
     * at once.
     */
    const envelope = code(lambda("..", "..", "common", "layers", "nodejs", "utils", "KmsEnvelopeUtils.ts"));
    expect(envelope).toContain("GenerateDataKeyCommand");
    expect(envelope).toContain("randomBytes(GCM_IV_BYTES)");
    // The plaintext key is cleared after use. Best effort, and the module says so.
    expect(envelope).toContain("dataKey?.fill(0)");
    // Never Encrypt directly on the CMK, which would also mean a wider IAM grant.
    expect(envelope).not.toContain("EncryptCommand");

    /*
     * And the envelope module tells the two KMS-side causes apart. An unusable KEY and a damaged
     * ROW are different problems that a single catch would report identically - which is useless
     * exactly when it matters, because "the key is unreachable from this deployment" is the normal
     * failure in a shared-database arrangement. Both messages name the key.
     */
    expect(envelope).toContain("KMS Decrypt of the stored data key failed on");
    expect(envelope).toContain("the data key unwrapped but the payload did not decrypt");
    expect(envelope).toContain("KMS GenerateDataKey failed on ${keyId}");
  });

  test("the save upserts, replacing every secret column together", () => {
    /*
     * "Register" and "change my password" are one request, because `staff_id` is the key. And every
     * secret column is replaced at once: a save mints a new data key and a new nonce, so leaving
     * any one of the five behind would pair new ciphertext with an old key or an old nonce.
     *
     * `created_at` is deliberately NOT updated - it records when this person first stored an
     * account, and changing a password is not a new registration.
     */
    const save = HiworksCredentialSaveOps("42", "ab***@x.com", sealedFixture);
    expect(save.sql).toContain("ON CONFLICT (staff_id) DO UPDATE");
    for (const column of [
      "secret_ciphertext",
      "secret_iv",
      "secret_tag",
      "wrapped_data_key",
      "kms_key_id",
      "hiworks_id_hint",
    ]) {
      // The SET list is column-aligned for reading, so compare with runs of spaces collapsed.
      expect(save.sql.replace(/[ \t]+/g, " ")).toContain(`${column} = EXCLUDED.${column}`);
    }
    expect(save.sql.replace(/[ \t]+/g, " ")).toContain("updated_at = now()");
    expect(save.sql).not.toMatch(/created_at\s*=/);
  });

  test("bytea parameters reach PostgreSQL as bytes, not as text", () => {
    /*
     * `param()`'s default branch is `String(value)`, which on a Buffer is the bytes decoded as
     * UTF-8 with every invalid sequence replaced by U+FFFD. That is lossy and it is NOT an error:
     * the row would store, and the failure would surface later as a credential that will not
     * decrypt. So the `"bytea"` kind passes the buffer through, and this test watches the value
     * that actually reaches node-postgres.
     */
    const save = HiworksCredentialSaveOps("42", "ab***@x.com", sealedFixture);
    const positional = toPositional(save.sql, save.parameters);
    const buffers = positional.values.filter((v): v is Buffer => Buffer.isBuffer(v));
    expect(buffers).toHaveLength(4);
    // 0xfe 0xff are not valid UTF-8; if this came back as a string they would be U+FFFD.
    expect([...(buffers[0] ?? Buffer.alloc(0))]).toEqual([0x01, 0x02, 0xfe, 0xff]);
    expect((positional.text.match(/::bytea/g) ?? [])).toHaveLength(4);
    expect(Buffer.isBuffer(param("x", Buffer.from([5]), "bytea").value)).toBe(true);
  });

  test("the stored id is masked, and the mask never carries the whole local part", () => {
    /*
     * The one part of the credential that lives outside the ciphertext, so the only place a
     * widening mistake would be silent. Two properties: a `*` is always present (db/013's
     * verification query leans on it to spot a whole id written here by accident), and the local
     * part is never reproduced in full.
     */
    const cases: [string, string][] = [
      ["abcdef@lionkorea.co.kr", "ab***@lionkorea.co.kr"],
      ["ab@lionkorea.co.kr", "***@lionkorea.co.kr"],
      ["a@b.com", "***@b.com"],
      ["someuser", "so***"],
      ["ab", "***"],
      ["a", "***"],
      ["", "***"],
    ];
    for (const [input, expected] of cases) {
      const masked = maskHiworksId(input);
      expect(masked).toBe(expected);
      expect(masked).toContain("*");
      const local = input.includes("@") ? input.slice(0, input.lastIndexOf("@")) : input;
      if (local.length > 2) expect(masked).not.toContain(local);
    }
  });

  test("both mail endpoints accept empty credentials, and refuse half of a pair", () => {
    /*
     * Storing is optional, so "both empty" is a normal request body and the schema cannot be the
     * thing that rejects it. The floor moved rather than disappeared: the resolver refuses a
     * half-filled pair, because silently using the stored account when somebody typed an id and
     * left the password blank would send from an account they did not choose - and the success
     * notice names the recipient, not the sender, so they would never know.
     */
    const schemas = code(lambda("neotms", "neotms.schemas.ts"));
    const optional = schemas.match(
      /hiworksId: v\.optional\(v\.pipe\(v\.string\(\), v\.trim\(\), v\.maxLength\(300\)\), ""\)/g,
    );
    expect(optional).toHaveLength(2);
    // The save endpoint is the other way round: there is nothing to fall back to there.
    expect(schemas).toMatch(
      /HiworksCredentialSaveSchema[\s\S]{0,400}hiworksId: v\.pipe\(v\.string\(\), v\.trim\(\), v\.minLength\(1\)/,
    );

    const manager = code(lambda("neotms", "hiworks", "NeotmsHiworksManager.ts"));
    expect(manager).toContain("id.length > 0 || password.length > 0");
  });

  test("both mail managers resolve credentials through the one shared function", () => {
    /*
     * "Typed credentials win over stored ones" must not be able to differ between the two screens,
     * so neither manager reads `input.hiworksId` any more. A copy of the precedence rule in each
     * file is exactly the kind of drift that produces "it works on the PO screen but not on the
     * project screen".
     */
    for (const file of [
      ["neotms", "handover", "NeotmsHandoverManager.ts"],
      ["neotms", "purchase-orders", "NeotmsPoRequestMailManager.ts"],
    ]) {
      const manager = code(lambda(...file));
      expect(manager).toContain("resolveHiworksCredentials(caller, input)");
      expect(manager).not.toContain("hiworksLogin(input.hiworksId");
    }
  });

  test("the three routes are anyStaff, on one path, and name no staff id", () => {
    /*
     * `anyStaff` and NOT a permission: every permission in this system answers "may this person see
     * company data", and this row is the caller's own. A grant could only be a way to take
     * somebody's access to their own account away, and a role created next month would silently
     * not have it.
     *
     * No id in the path is the other half. There is no route that names whose credential to read,
     * which makes reading a colleague's unexpressible rather than merely refused.
     */
    const handler = lambda("neotms", "neotms.handler.ts");
    expect(handler).toContain('const HIWORKS_CREDENTIAL = "/api/v0/me/hiworks-credential"');
    const routes = handler
      .split("\n")
      .filter((line) => line.includes("HIWORKS_CREDENTIAL,") && line.includes("method:"));
    // GET and PUT fit on one line; DELETE is wrapped by the formatter, so it is checked separately.
    expect(routes).toHaveLength(2);
    for (const route of routes) {
      expect(route).toContain("anyStaff: true");
      expect(route).not.toContain("permission:");
    }
    expect(handler).toMatch(
      /path: HIWORKS_CREDENTIAL,\s*\n\s*method: "DELETE",[\s\S]{0,120}anyStaff: true/,
    );
    expect(handler).not.toMatch(/hiworks-credential\/:/);
    // And no permission gates it. 2026-12-10 (db/039): 내 정보 got a MENU permission (MY_INFO_READ) so
    // 역할 관리 can hide the menu, but these routes stay anyStaff — a person's own mail account is never gated.
    expect(routes.join(" ")).not.toContain("MY_INFO");
  });

  test("내 정보 is seeded, gated on MY_INFO_READ, and mirrored on the client", () => {
    /*
     * The menu row exists so that somebody reading the database sees the screen and so that the
     * bootstrap test's "every NeotmsMenu id is seeded" assertion holds.
     *
     * THIS TEST USED TO ASSERT THE OPPOSITE - that no permission names 내 정보, because the screen
     * was reachable by anybody with an account (`NEOTMS_NAV_ANY_STAFF`, and `anyStaff` on the three
     * server routes). db/039 on 2026-12-10 put the MENU behind NEOTMS_PERMISSION_MY_INFO_READ and
     * pre-granted it to every role; routes.tsx and shared/permissions.ts both say so. 003 had not
     * caught up until the 2026-12-21 export, which is why the old assertion still passed.
     *
     * The save paths inside the screen are still anyStaff. What is gated is getting to it.
     */
    expect(NeotmsMenu.MY_INFO).toBe("MY_INFO");
    // `\s*,` because the seed block pads the columns so that the Korean labels line up.
    expect(sql("004_initial_seeding.sql")).toMatch(/\('MY_INFO'\s*,\s*'내 정보'/);

    const grants = sql("005_access_control.sql")
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/--[^\n]*/g, " ");
    /*
     * Granted, and granted widely - "pre-granted to every role" is the documented intent, so a
     * count of one or two would mean the export caught a half-finished pass.
     *
     * SEVEN of the eight roles hold it, but only SIX name it here: 시스템관리자 is granted by
     * sys_role_grant_all_permissions(), which takes no list. The eighth is 대표자, and that one is
     * a gap rather than a decision - the role was created on 2026-12-18, after db/039's pass, and
     * never picked it up, so a 대표자 cannot open their own 내 정보.
     */
    const held = grants.split("NEOTMS_PERMISSION_MY_INFO_READ").length - 1;
    expect(held).toBe(6);
    expect(grants).toContain("sys_role_grant_all_permissions('NEOTMS_SYSADMIN')");

    const config = client("shared", "config.ts");
    expect(config).toContain("MY_INFO: 'MY_INFO'");
  });

  test("the 내 정보 nav entry is gated on registration, and is last so it is nobody's home screen", () => {
    /*
     * `HomeRedirect` sends people to `readableNav(profile)[0]`, and this is the only entry every
     * account can see. Anywhere but last, it becomes EVERY user's screen on sign-in - a settings
     * page nobody opens daily. The order of this array is load-bearing, and the comment in
     * permissions.ts says so; this test is what makes moving it fail.
     */
    const permissions = client("shared", "permissions.ts");
    expect(permissions).toContain("export const NEOTMS_NAV_ANY_STAFF = '*anyStaff' as const");
    expect(permissions).toContain("profile?.registration === 'active'");
    // 2026-12-10 (db/039): 내 정보 메뉴도 역할 권한(MY_INFO_READ, 모든 역할에 미리 넣음)으로 켜고 끈다.
    expect(permissions).toMatch(/readPermission: NEOTMS_PERMISSION_MY_INFO_READ,\s*path: '\/me'/);

    // MY_INFO is the final entry of NEOTMS_NAV.
    const navBody = /export const NEOTMS_NAV: readonly NeotmsNavItem\[\] = \[([\s\S]*?)\n\]/.exec(
      permissions,
    )?.[1];
    expect(navBody).toBeDefined();
    const menuIds = [...(navBody ?? "").matchAll(/menuId: NeotmsMenuId\.([A-Z_]+)/g)].map(
      (m) => m[1],
    );
    expect(menuIds.at(-1)).toBe("MY_INFO");
    /*
     * Exactly two entries use the any-staff gate: 내 정보 and 선결제 (2026-11-30 — every staff member reads
     * prepayments for the job form's picker; the menu is hidden from PM users by `hideForPmUser`). A third would
     * be a permission somebody forgot. Counted in CODE, because the comment above the entry names the constant.
     */
    // 셋째는 청구요청 (2026-12-04), 넷째는 정산 확인 (2026-12-07) — 둘 다 financeOnly 로 경영지원부·시스템관리자에게만.
    // 메뉴별 권한(db/039) 뒤로 속성 판단 메뉴는 없다 — 모든 메뉴가 역할 권한으로.
    for (const gate of ["NEOTMS_NAV_ANY_STAFF", "financeOnly: true", "hideForPmUser: true", "imcOnly: true", "superuserOnly: true"]) {
      expect(code(navBody ?? "")).not.toContain(gate);
    }
  });

  test("내 정보 points at the LPX account system for the login itself (2026-12-14)", () => {
    /*
     * The screen now says where to change the LOGIN id and password, which is a different account
     * from the Hiworks one below it. It can only ever be a signpost: authentication is entirely
     * external (OIDC) and `staff` has no password column - db/001_schemas.sql's comment on that
     * table says in as many words "Do not add a password column to this table". A 비밀번호 변경 form
     * here would have nothing to write to.
     *
     * Asserted as a LINK, not a button. Leaving the system is the browser's job: an anchor gives
     * middle-click, Ctrl-click, the URL on hover and a link to a screen reader, and `onClick` with
     * `location.href` takes all of that away. `rel="noopener noreferrer"` goes with `target="_blank"`
     * without exception - a new tab must not be able to reach back through `window.opener`.
     */
    const view = client("features", "me", "MyInfoView.tsx");
    /*
     * 주소는 `shared/lpxAccounts.ts` 로 옮겼다 (팀장님 2026-12-29) — 회원가입 화면도 같은 곳으로
     * 보내게 되면서 쓰는 화면이 둘이 됐기 때문이다. 각자 글자로 들고 있으면 주소가 바뀌는 날
     * 한쪽만 고쳐지고, 고쳐지지 않은 쪽은 죽은 링크가 아니라 **남의 사이트로 가는 링크**가 될 수
     * 있다. 그래서 여기서 보는 것도 두 가지다: 상수가 한 곳에 있다는 것과, 이 화면이 그 상수를
     * 쓴다는 것(글자로 다시 적지 않았다는 것).
     */
    expect(client("shared", "lpxAccounts.ts")).toContain(
      "export const LPX_ACCOUNTS_URL = 'https://accounts.lion-korea.it.kr'",
    );
    expect(view).toContain("import { LPX_ACCOUNTS_URL } from '@/shared/lpxAccounts'");
    expect(view).not.toContain("https://accounts.");
    expect(view).toContain("<strong>로그인 ID 및 비밀번호 관리</strong>");
    expect(view).toContain("계정관리 시스템 페이지로 이동");
    expect(view).toMatch(
      /<a\s+className=\{`\$\{ui\.btn\} \$\{ui\.btnPrimary\}`\}\s*\n\s*href=\{LPX_ACCOUNTS_URL\}\s*\n\s*target="_blank"\s*\n\s*rel="noopener noreferrer"/,
    );
    // No password form of our own, and no attempt to send a password anywhere.
    expect(code(view)).not.toMatch(/location\.href|window\.open/);

    /*
     * And the shared button class works on an anchor. `.btn` is written for `<button>`, which has
     * no underline of its own; without this the one link styled as a button is the only underlined
     * button in the application.
     */
    const css = readFileSync(
      path.join(here, "..", "frontend", "src", "shared", "ui", "ui.module.css"),
      "utf8",
    );
    const btn = /\n\.btn \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(btn).toContain("text-decoration: none;");
  });

  test("the screen and the dialogs keep the password out of browser storage", () => {
    /*
     * The rule the handover dialog already followed, extended to the screen that now asks for the
     * same value on purpose. The settings screen also asks the browser's password manager to stay
     * out of it (`autocomplete="new-password"`): what this screen does IS remembering the password,
     * and putting a second copy in the browser is not something the person asked for.
     */
    const view = client("features", "me", "MyInfoView.tsx");
    const viewCode = code(view);
    expect(viewCode).not.toContain("localStorage");
    expect(viewCode).not.toContain("sessionStorage");
    expect(view).toContain('autoComplete="new-password"');
    // The full id is never rendered - only the server's masked hint.
    expect(viewCode).toContain("hiworksIdHint");

    for (const file of [
      ["features", "projects", "HandoverMailModal.tsx"],
      ["features", "purchaseorders", "PoRequestMailModal.tsx"],
    ]) {
      const modal = code(client(...file));
      expect(modal).not.toContain("localStorage");
      expect(modal).not.toContain("sessionStorage");
      // Stored credentials mean the two fields are hidden, not pre-filled or left blank.
      expect(modal).toContain("useStored");
      // And an unused value is not sent at all.
      expect(modal).toContain("useStored ? undefined : hiworksId.trim()");
    }
  });

  test("AES-256-GCM round-trips with the nonce and tag widths the module names", () => {
    /*
     * The one computing test here. It does not call KMS - it takes the algorithm, the 12-byte nonce
     * and the 16-byte tag that `KmsEnvelopeUtils` declares and proves they interoperate, so that
     * editing one of those constants fails here rather than at the first Decrypt after a deploy.
     *
     * It also pins the two properties the code depends on: a tampered ciphertext THROWS rather than
     * decrypting to rubbish, and so does a wrong key. Both are the reason GCM was chosen over CBC.
     */
    const envelope = lambda("..", "..", "common", "layers", "nodejs", "utils", "KmsEnvelopeUtils.ts");
    expect(envelope).toContain("const GCM_IV_BYTES = 12");
    expect(envelope).toContain("const GCM_TAG_BYTES = 16");
    expect(envelope).toContain('const GCM_ALGORITHM = "aes-256-gcm"');

    const key = randomBytes(32);
    const iv = randomBytes(12);
    const payload = JSON.stringify({ id: "abc@lionkorea.co.kr", password: "p@ss word " });

    const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    const ciphertext = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    expect(tag).toHaveLength(16);

    const open = (c: Buffer, t: Buffer, k: Buffer) => {
      const decipher = createDecipheriv("aes-256-gcm", k, iv, { authTagLength: 16 });
      decipher.setAuthTag(t);
      return Buffer.concat([decipher.update(c), decipher.final()]).toString("utf8");
    };

    // The round trip, including the trailing space in the password that `v.trim()` must not eat.
    expect(JSON.parse(open(ciphertext, tag, key))).toEqual({
      id: "abc@lionkorea.co.kr",
      password: "p@ss word ",
    });

    // A flipped bit in the ciphertext fails, rather than decrypting to something.
    const tampered = Buffer.from(ciphertext);
    tampered[0] ^= 0x01;
    expect(() => open(tampered, tag, key)).toThrow();

    // And so does the right ciphertext under the wrong data key.
    expect(() => open(ciphertext, tag, randomBytes(32))).toThrow();
  });
});
