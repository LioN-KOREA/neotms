// SPDX-License-Identifier: MIT
//
// 번역가 파일첨부 and the realigned legacy fields (팀장님 2026-12-18).
//
// Two pieces of work in one file because they came from one source: reading the legacy registration
// form (LKTMS m4/tran/tranForm.asp) and comparing it field by field with ours.
//
// What is worth protecting here is NOT that the code compiles - the typechecker has that. It is the
// handful of decisions that are invisible in the code and expensive to get wrong:
//
//   1. **A file is resolved before the translator row is written.** The other order leaves a
//      translator saved and their CV missing, with nobody able to tell which half happened.
//   2. **A token minted for a PO mail cannot be redeemed as a translator file.** The mail path's
//      size ceiling is a hundred times larger; without the purpose check, 10MB here is advisory.
//   3. **Both ids are matched on every file operation**, so a file id from another translator's
//      list resolves to nothing rather than to somebody else's signed NDA.
//   4. **`translator/` has no lifecycle rule**, which is what makes these permanent - and it comes
//      from the ABSENCE of a rule, which is exactly the kind of thing a later edit removes by
//      accident.
//   5. The four fields that were pointed at the wrong meaning stay pointed at the right one.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...segments: string[]) => readFileSync(path.join(here, "..", ...segments), "utf8");
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const files = () =>
  read("lambdas", "neotms", "nodejs", "neotms", "translators", "NeotmsTranslatorFiles.ts");
/* The SQL moved out of the manager into its own dbops module; the rules asserted on it did not. */
const filesDbops = () =>
  read("lambdas", "neotms", "nodejs", "neotms", "translators", "NeotmsTranslatorFiles.dbops.ts");
const manager = () =>
  read("lambdas", "neotms", "nodejs", "neotms", "translators", "NeotmsTranslatorManager.ts");
const handler = () => read("lambdas", "neotms", "nodejs", "neotms", "neotms.handler.ts");
const form = () => read("frontend", "src", "features", "translators", "TranslatorFormModal.tsx");

describe("번역가 파일첨부 — binding", () => {
  test("files are resolved BEFORE the translator row is written, on both paths", () => {
    /*
     * The ordering is the whole design. Everything that can be wrong with an attachment - unknown
     * token, expired, upload never finished, over the ceiling - is knowable without touching the
     * database, so it is all found out first and the save is refused whole. Resolve after the
     * INSERT and a bad token leaves a translator created with files silently missing.
     */
    const src = code(manager());
    for (const fn of ["createTranslator", "updateTranslator"]) {
      const body = new RegExp(`export async function ${fn}\\([\\s\\S]*?\\n\\}`).exec(src)?.[0] ?? "";
      expect(body).toBeTruthy();
      const resolveAt = body.indexOf("resolveTranslatorFiles");
      const writeAt = body.search(/pgExecute\(Translator(Create|Update)Ops/);
      expect(resolveAt).toBeGreaterThan(-1);
      expect(writeAt).toBeGreaterThan(-1);
      expect(resolveAt).toBeLessThan(writeAt);
      /* And a bad token is a refusal, not a warning logged next to a created row. */
      expect(body).toContain('if ("error" in files) return badRequest(files.error)');
    }
  });

  test("resolve refuses the whole batch rather than attaching what worked", () => {
    const src = code(files());
    const fn = /export async function resolveTranslatorFiles\([\s\S]*?\n\}/.exec(src)?.[0] ?? "";
    expect(fn).toBeTruthy();
    /* The loop returns on the first error instead of collecting and continuing. */
    expect(fn).toMatch(/if \("error" in one\) return one;/);
  });

  test("a token minted for another feature cannot be redeemed here", () => {
    /*
     * The one that is invisible until it is abused. A PO mail attachment is registered against a
     * 1.5GB ceiling; a translator file against 10MB. Both are tokens in the same table, so without
     * this check the smaller limit is enforced only by which endpoint the client chose to call.
     */
    const src = code(files());
    expect(src).toContain('record.purpose !== "translator-file"');
  });

  test("the size is read from S3, not taken from what the browser claimed", () => {
    /*
     * The `sizeBytes` on the register call is a claim made BEFORE the upload. The object that
     * actually landed is the only thing worth checking a ceiling against.
     */
    const src = code(files());
    const fn = /async function resolveToken\([\s\S]*?\n\}/.exec(src)?.[0] ?? "";
    expect(fn).toContain("headS3Object");
    /* `head.data.*` since S3Utils answers S3Response<T> rather than the bare value or null. */
    expect(fn).toContain("head.data.size > MAX_TRANSLATOR_FILE_BYTES");
    expect(fn).toContain("head.data.size === 0");
  });

  test("every file operation matches the translator id as well as the file id", () => {
    /*
     * A file id is a small integer. Without the translator in the WHERE clause, incrementing one
     * walks other people's attachments - and these are CVs and signed NDAs.
     */
    const src = filesDbops();
    for (const ops of ["TranslatorFileKeyOps", "TranslatorFileDeleteOps"]) {
      const block = new RegExp(`const ${ops}[\\s\\S]*?\\n\\}\\);`).exec(src)?.[0] ?? "";
      expect(block).toBeTruthy();
      expect(block).toContain("WHERE id = :id AND translator_id = :translator_id");
    }
  });

  test("deleting a row does not delete the S3 object", () => {
    /*
     * db/001's own comment says a reconciliation job sweeps orphans. Deleting here would be worse
     * than it looks: one click, the only copy of a signed document, and versioning is on only in
     * production.
     */
    expect(code(files())).not.toContain("deleteS3Object");
    expect(code(filesDbops())).not.toContain("deleteS3Object");
  });
});

describe("번역가 파일첨부 — what keeps them", () => {
  test("the bucket has no rule that would expire translator/ objects", () => {
    /*
     * These files are permanent BECAUSE NOTHING DELETES THEM - there is no rule naming `translator/`
     * and no catch-all expiry. That is a fragile way to be permanent, so it is asserted: a rule
     * added later with no prefix, or one naming this prefix, silently deletes signed NDAs.
     */
    const storage = read("infra", "constructs", "NeotmsStorage.ts");
    const attachments = /const attachments = new s3\.Bucket\([\s\S]*?\n    \}\);/.exec(storage)?.[0] ?? storage;
    const rules = /lifecycleRules: \[[\s\S]*?\n      \],/.exec(attachments)?.[0] ?? "";
    expect(rules).toBeTruthy();
    expect(rules).not.toContain("translator/");

    /*
     * Every rule that expires objects must be scoped to a prefix. `abortIncompleteMultipartUpload`
     * and `noncurrentVersionExpiration` are not object expiry and are allowed to be unscoped.
     */
    for (const block of rules.split(/\n\s*\{/).slice(1)) {
      if (!/\bexpiration:/.test(block)) continue;
      expect(block).toMatch(/prefix: "/);
    }
  });

  test("the upload lands under translator/, away from the swept prefixes", () => {
    const src = code(
      read("lambdas", "neotms", "nodejs", "neotms", "attachments", "NeotmsAttachmentManager.ts"),
    );
    const fn = /export async function createTranslatorFileUpload\([\s\S]*?\n\}/.exec(src)?.[0] ?? "";
    expect(fn).toBeTruthy();
    expect(fn).toMatch(/`translator\/\$\{input\.translatorId \?\? "new"\}\/\$\{token\}\//);
    /* Not under either of the two prefixes the bucket expires. */
    expect(fn).not.toContain("po-request/");
    expect(fn).not.toContain("tmp/");
  });

  test("a new translator can carry files, because the id is optional", () => {
    /*
     * The legacy form attaches on the registration screen, and during registration there is no
     * translator id - it is decided by the save, after every upload has finished. Requiring an id
     * would mean refusing attachments on new translators.
     */
    const schemas = read("lambdas", "neotms", "nodejs", "neotms", "neotms.schemas.ts");
    const block = /export const TranslatorFileUploadSchema = v\.object\(\{[\s\S]*?\n\}\);/.exec(schemas)?.[0] ?? "";
    expect(block).toContain("translatorId: v.optional(IdSchema)");
  });
});

describe("번역가 파일첨부 — the gate", () => {
  test("reading a file needs TRANSLATOR_READ, removing one needs TRANSLATOR_UPDATE", () => {
    /*
     * A CV and an NDA are exactly as sensitive as the translator record they hang off, so they
     * carry that record's permissions rather than a set of their own.
     */
    const routes = handler()
      .split("\n")
      .filter((l) => l.includes("/files"));
    expect(routes.length).toBe(3);
    const find = (method: string) => routes.find((l) => l.includes(`method: "${method}"`)) ?? "";
    expect(find("GET")).toContain("NEOTMS_PERMISSION_TRANSLATOR_READ");
    expect(find("DELETE")).toContain("NEOTMS_PERMISSION_TRANSLATOR_UPDATE");
    /* None of them is public - unlike the PO-mail attachment route, whose token IS its auth. */
    for (const r of routes) expect(r).not.toContain("publicRoute");
  });

  test("the download answers with JSON, not a 302", () => {
    /*
     * A redirect only works where the browser may follow the link itself, and it cannot here: the
     * route is permission-gated and a plain <a href> carries no Authorization header. The console
     * asks for the URL with its token and then goes to the URL it is given.
     */
    const src = code(handler());
    const fn = /const handleDownloadTranslatorFile[\s\S]*?\n\};/.exec(src)?.[0] ?? "";
    expect(fn).toBeTruthy();
    expect(fn).not.toContain("302");
    expect(fn).toContain("return downloadTranslatorFile(id, fileId)");
  });

  test("registering an upload is allowed to whoever may create OR update a translator", () => {
    const line = handler()
      .split("\n")
      .find((l) => l.includes("TRANSLATOR_FILE_UPLOADS") && l.includes("method:"));
    expect(line).toBeTruthy();
    expect(line).toContain("NEOTMS_PERMISSION_TRANSLATOR_CREATE");
    expect(line).toContain("NEOTMS_PERMISSION_TRANSLATOR_UPDATE");
  });
});

describe("번역가 등록 창 — the fields the legacy form actually has", () => {
  test("근무형태 asks the WORKC domain, not the job-type one", () => {
    /*
     * Legacy TRAN_WORK_CON is 프리랜서 / 인하우스 / 번역업체. The console labelled it 작업 조건 and
     * pointed it at WORK (번역/감수/편집/DTP), which is a different question - and the failure was
     * worse than a wrong label: a migrated '프리랜서' is not in the WORK list, so the dropdown drew
     * blank and saving any other field cleared the value.
     */
    const src = code(form());
    expect(src).toMatch(/근무형태[\s\S]{0,400}domain=\{CODE_DOMAIN\.WORKC\}/);
    expect(src).not.toContain("작업 조건");

    const codes = read("frontend", "src", "apis", "neotms.codes.ts");
    expect(codes).toMatch(/WORKCON_CODES[\s\S]*?프리랜서[\s\S]*?인하우스[\s\S]*?번역업체/);
    /* The fallback matters: an empty list makes a migrated value invisible, then deletes it. */
    expect(codes).toContain("WORKC: WORKCON_CODES");
  });

  test("the WORKC codes in the console match the ones the seed writes", () => {
    /*
     * `tran_work_con` is a foreign key to sys_code. A console offering a value the seed does not
     * contain produces a constraint violation naming a column the user has never heard of.
     */
    const seed = read("db", "004_initial_seeding.sql");
    const codes = read("frontend", "src", "apis", "neotms.codes.ts");
    const block = /export const WORKCON_CODES[\s\S]*?\n\]/.exec(codes)?.[0] ?? "";
    expect(block).toBeTruthy();

    /*
     * The pairing is what matters, not the presence of either half. The console must offer the
     * legacy CODE (WORKC_000001..3) with the Korean as its LABEL - the Korean is not a code, and
     * sending it writes a foreign key value `sys_code` does not contain.
     */
    const pairs = [...block.matchAll(/opt\('([^']+)', '([^']+)'\)/g)].map((m) => [m[1], m[2]]);
    expect(pairs).toEqual([
      ["WORKC_000001", "프리랜서"],
      ["WORKC_000002", "인하우스"],
      ["WORKC_000003", "번역업체"],
    ]);
    for (const [code, label] of pairs) {
      // `\s*,` because the seed block pads the columns so that the Korean labels line up.
      expect(seed).toMatch(new RegExp(`\\('${code}'\\s*,\\s*'${label}'\\s*,`));
    }
    /*
     * And parented onto the domain the console filters by. The CSV codes the domain row
     * `WORKC_000000` and parents these three onto THAT; seeded verbatim, `CODE_DOMAIN.WORKC`
     * matches nothing and 근무형태 comes up empty with no error anywhere. The seed renames the 22
     * domain rows for exactly this reason - see its sys_code header.
     */
    for (const [code] of pairs) {
      expect(seed).toMatch(new RegExp(`\\('${code}'[^\\n]*'WORKC'`));
    }
  });

  test("계산방법 offers the two legacy values and still keeps an unknown one", () => {
    /*
     * Legacy TRAN_CALC is a radio: 절삭계산 or 반올림계산. A plain <select> would be the obvious
     * change and would silently drop any migrated value outside those two - so there is a
     * 직접입력 escape, and the test is here to stop somebody tidying it away.
     */
    const src = code(form());
    expect(src).toContain("계산방법");
    /* Comments stripped: the comment explaining the change naturally quotes the old placeholder. */
    expect(src).not.toContain("출발어 기준 / 도착어 기준 등");
    /*
     * The stored value is the legacy radio's: A = 절삭계산, B = 반올림계산. Asserted in full in
     * neotms.translatorcat.test.ts; here it is enough that the two legacy options are the ones on
     * offer and that an unrecognised stored value still has somewhere to go.
     */
    expect(src).toMatch(/\{ value: 'A', label: '절삭계산' \}/);
    expect(src).toMatch(/\{ value: 'B', label: '반올림계산' \}/);
    expect(src).toContain("CALC_CUSTOM");
  });

  test("원천징수 offers the five legacy rates without refusing anything else", () => {
    /*
     * Confirmed to be a RATE, which 001's comment said was unknown. A <select> would refuse -10 or
     * a migrated oddity; a datalist suggests the five and still accepts a typed value.
     */
    const src = form();
    expect(src).toMatch(/const ICTAX_RATES = \['0', '2.2', '3.3', '8.8', '10', '-10'\]/);
    expect(src).toContain('list="tran-ictax-rates"');
    expect(src).toContain("<datalist");
  });

  test("메신저 is a one-line field, not the PM memo it used to be", () => {
    const src = code(form());
    expect(src).toContain("메신저");
    expect(src).not.toContain("배정 시 참고사항");
    expect(src).not.toContain("가능 시간대, 품질 주의사항 등");
    /* A messenger id is one line, like the email and phone beside it. */
    expect(src).toMatch(/id="tran-msg"[\s\S]{0,200}className=\{ui\.input\}/);
  });

  test("지급 방법 is LEFT as the team built it, not reverted to the legacy meaning", () => {
    /*
     * The deliberate exception. Legacy 지급방법 is a payment TERM (2주(국내) / 1달(해외거주)), but
     * 계좌이체 / Paypal / 직접입력 with 원천징수 auto-filled is 39f7b7f (2026-12-17) - a decision,
     * not an ETL leftover. "Make it match legacy" would have deleted a feature from the day before.
     */
    const src = form();
    expect(src).toMatch(/const GIVE_CHOICES = \['계좌이체', 'Paypal'\]/);
    expect(src).toContain("PAYPAL_ICTAX");
    expect(src).not.toContain("2주(국내)");
  });
});
