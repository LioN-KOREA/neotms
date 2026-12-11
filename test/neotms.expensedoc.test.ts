// SPDX-License-Identifier: MIT
//
// 품의 올리기 — raising a 지출결의서 from purchase orders, and the invoice mail's reply thread.
//
// The document is the part worth testing by RUNNING rather than by reading, because it states how
// much money leaves the company and to whom. Three things in it have a wrong answer that looks
// like a right one:
//
//   1. A blank amount rendering as `0`. `Number("")` is 0, not NaN, so a PO with no KRW figure
//      printed "0" under 지출금액 - which in a document somebody signs is a claim that the expense
//      is nothing, rather than a gap they would ask about.
//   2. A total that disagrees with the column above it. Summed from the same strings the rows
//      show, so it cannot.
//   3. A name or a 적요 line with `<` in it. The markup is posted into somebody else's approval
//      system, where we cannot see what a broken tag did.
//   4. A title that is not a title. The body went out as `pTitle` at first, which left the document
//      nameless in the one place an approver looks at before opening it.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";

import {
  buildExpenseDocumentHtml,
  expenseDate,
  wonAmount,
} from "../lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPoExpenseDocument.js";
import {
  APPROVAL_ROLES,
  EXPENSE_FORM_ID,
  documentTitle,
} from "../lambdas/neotms/nodejs/neotms/hiworks/NeotmsCompanyDocument.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const lambda = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "lambdas", "neotms", "nodejs", ...segments), "utf8");
const client = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "frontend", "src", ...segments), "utf8");
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const row = (over: Partial<Parameters<typeof buildExpenseDocumentHtml>[0][number]> = {}) => ({
  month: "8",
  day: "5",
  vendor: "김번역",
  summary: "",
  amount: "1,200,000",
  remark: "PO-1",
  ...over,
});

describe("the 지출결의서 rows", () => {
  test("a missing amount is BLANK, not zero", () => {
    /*
     * The defect a smoke test caught before this shipped. `Number("")` is 0, so the first version
     * printed "0" for a PO with no KRW figure. Zero and blank are different statements in a
     * document that gets signed: one says the expense is nothing, the other says somebody has to
     * look. An explicit "0" from the data is still kept, because that IS a statement.
     */
    expect(wonAmount(null)).toBe("");
    expect(wonAmount("")).toBe("");
    expect(wonAmount("   ")).toBe("");
    expect(wonAmount("not a number")).toBe("");
    expect(wonAmount("0")).toBe("0");
    expect(wonAmount("1200000")).toBe("1,200,000");
    expect(wonAmount("1234567.89")).toBe("1,234,568");
  });

  test("지출일자 is the settlement date when there is one, else the deadline", () => {
    // 팀장님 2026-12-10: a 지출결의서 is about money leaving, so a PO that already moved carries
    // the day it moved; one that has not is approved against its due date.
    expect(expenseDate("2026-08-05", "2026-09-01")).toEqual({ month: "8", day: "5" });
    expect(expenseDate(null, "2026-09-01")).toEqual({ month: "9", day: "1" });
    expect(expenseDate("", "2026-09-01")).toEqual({ month: "9", day: "1" });
    // No date at all leaves the cells blank rather than writing a placeholder: a blank cell in a
    // paper form is one somebody fills in, "-" is a claim that there is nothing to fill.
    expect(expenseDate(null, null)).toEqual({ month: "", day: "" });
    // Leading zeros stripped - "08" in a 50px 월 column reads as a code, not a month.
    expect(expenseDate("2026-01-02", null)).toEqual({ month: "1", day: "2" });
  });
});

describe("the document itself", () => {
  test("the total cannot disagree with the column above it", () => {
    /*
     * Summed from the rendered strings rather than from the source numbers, so there is no path
     * where the rows say one thing and 합 계 says another - which is the one arithmetic error an
     * approver would notice and nobody could explain.
     */
    const html = buildExpenseDocumentHtml([
      row({ amount: wonAmount("1200000") }),
      row({ amount: wonAmount("800000") }),
    ]);
    expect(html).toContain("2,000,000");

    // And a blank row contributes nothing instead of poisoning the sum with NaN.
    const withBlank = buildExpenseDocumentHtml([
      row({ amount: wonAmount(null) }),
      row({ amount: wonAmount("800000") }),
    ]);
    expect(withBlank).not.toContain("NaN");
    expect(withBlank).toContain("800,000");
  });

  test("everything that came from a person is escaped", () => {
    /*
     * A translator's name is typed by somebody, and 적요 is typed by the submitter. This markup is
     * posted into Hiworks's approval system - we cannot see what an unclosed tag did there, which
     * is exactly why it must not be possible to send one.
     */
    const html = buildExpenseDocumentHtml([
      row({ vendor: "김<번역>", summary: '적요 "A" & B', remark: "<b>PO</b>" }),
    ]);
    expect(html).toContain("&lt;번역&gt;");
    expect(html).toContain("&quot;A&quot;");
    expect(html).toContain("&amp; B");
    expect(html).not.toContain("김<번역>");
    expect(html).not.toContain("<b>PO</b>");
  });

  test("the company's form is reproduced, not approximated", () => {
    /*
     * An approver comparing this against the paper form should not be able to tell which one came
     * from here. The column widths and `data-template-id` are what Hiworks renders from.
     */
    const html = buildExpenseDocumentHtml([row(), row()]);
    expect(html).toContain('data-template-id="1"');
    expect(html).toContain('<col style="width: 50px;">');
    expect(html).toContain('<col style="width: 255px;">');
    expect((html.match(/<col /g) ?? []).length).toBe(6);
    // Two header rows, one row per PO, one 합 계.
    expect((html.match(/<tr /g) ?? []).length).toBe(2 + 2 + 1);
    for (const heading of ["지출일자", "지출내역", "지출금액", "비고", "월", "일", "업체명", "적요", "합 계"]) {
      expect(html).toContain(heading);
    }
  });

  test("an empty 적요 renders as a cell, not as a missing one", () => {
    // The column is deliberately left for the submitter to fill (팀장님 2026-12-10), so an empty
    // one must still occupy its place - a row one cell short would shift every column after it.
    const html = buildExpenseDocumentHtml([row({ summary: "" })]);
    const body = /<\/tr><tr style="break-inside: avoid; height: 19px;">([\s\S]*?)<\/tr>/.exec(html)?.[1] ?? "";
    expect(body).not.toBe("");
    expect((body.match(/<td/g) ?? []).length).toBe(6);
  });
});

describe("how the document is submitted", () => {
  test("the title and the HTML are URL-encoded into the form body, separately", () => {
    /*
     * A REGRESSION GUARD for a bug that would have broken this on the very first real document.
     * The body is `application/x-www-form-urlencoded` and the 지출결의서 markup is full of `&nbsp;`
     * and `&quot;` - unencoded, every `&` ends the parameter, so the document would have been
     * truncated at the first entity and the rest parsed as junk parameters. A TITLE needs it just
     * as badly: somebody typing `A & B` is enough to lose everything after it.
     *
     * And they are two parameters, not one. The body was briefly posted as `pTitle`, which left
     * the document with no title - the only thing an approver sees in their queue.
     */
    const hiworks = lambda("neotms", "handover", "HiworksClient.ts");
    expect(hiworks).toContain("pTitle=${encodeURIComponent(title)}");
    expect(hiworks).toContain("pContent=${encodeURIComponent(htmlContents)}");
    expect(hiworks).not.toContain("pTitle=${htmlContents}");
    expect(hiworks).not.toContain("pTitle=${encodeURIComponent(htmlContents)}");
  });

  test("the posted body parses back into the same title and the same document", async () => {
    /*
     * The one check that is worth RUNNING rather than reading. A title is free text, and `&` in it
     * is ordinary ("A & B 번역"), so this posts a title and a document that both carry every
     * character the encoding exists to survive, then parses the body the way a server would and
     * asks for them back.
     */
    const { postCompanyDocumentForApproval, HiworksApprovalType } = await import(
      "../lambdas/neotms/nodejs/neotms/handover/HiworksClient.js"
    );
    const title = "지출결의서 - A & B 번역 50% \"긴급\" +1";
    const html = buildExpenseDocumentHtml([row({ summary: "A & B", vendor: '김"번역"' })]);

    const realFetch = globalThis.fetch;
    let body = "";
    globalThis.fetch = ((_url: string, init: { body: string }) => {
      body = init.body;
      return Promise.resolve({ status: 200, json: () => Promise.resolve({ document_no: 12345 }) });
    }) as unknown as typeof fetch;
    try {
      const posted = await postCompanyDocumentForApproval(
        { sessionId: "s", officeId: "o" },
        title,
        1779,
        42,
        5,
        "S",
        [
          {
            user: {
              groupNodeId: "7",
              groupName: "경영지원팀",
              userName: "홍길동",
              userId: "11",
              userAccountId: "hong",
              userPosition: "팀장",
            },
            approvalType: HiworksApprovalType.APPROVAL_TYPE_APPROVER,
          },
        ],
        html,
      );
      expect(posted.result).toBe(12345);
    } finally {
      globalThis.fetch = realFetch;
    }

    const form = new URLSearchParams(body);
    expect(form.get("pTitle")).toBe(title);
    expect(form.get("pContent")).toBe(html);
    expect(form.get("pFormNo")).toBe("1779");
    // Nothing of the document leaked into a parameter of its own: `&nbsp;` inside the markup must
    // not have become a parameter named `nbsp;`.
    expect([...form.keys()].filter((k) => !k.startsWith("p"))).toEqual([]);
  });

  test("a 품의 제목 is required, and arrives as one line", () => {
    /*
     * 팀장님 2026-12-10. Required because the approval list shows nothing else about the document;
     * one line because that list renders it on one line regardless, so a title with a newline in
     * it is not a two-line title - it is a title with a gap in the middle of it.
     */
    expect(documentTitle("  지출결의서 - PO-1  ")).toBe("지출결의서 - PO-1");
    expect(documentTitle("지출결의서\n\nPO-1\tPO-2")).toBe("지출결의서 PO-1 PO-2");
    expect(documentTitle("A\u0000\u001fB")).toBe("A B");

    // Nothing is HTML-escaped: the title travels as a form parameter, not as markup.
    expect(documentTitle("A & <B>")).toBe("A & <B>");

    const schema = code(lambda("neotms", "hiworks", "NeotmsCompanyDocument.ts"));
    expect(schema).toContain("title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(150))");
  });

  test("the form and its settings are fixed, and not asked for", () => {
    // 팀장님 2026-12-10: one kind of document, so a retention period and a security level on the
    // form would be two more decisions per use with the same answer every time.
    expect(EXPENSE_FORM_ID).toBe(1779);
    const manager = lambda("neotms", "hiworks", "NeotmsCompanyDocument.ts");
    expect(manager).toContain("const YEARS_PRESERVED = 5");
    expect(manager).toContain('const SECURITY_LEVEL = "S"');
    // And they are not inputs. Comments stripped first - this file DOCUMENTS that they are fixed,
    // so an assertion against the prose would pass on the explanation rather than on the schema.
    const schema = /export const ExpenseDocumentSchema[\s\S]*?\n\}\);/.exec(code(manager))?.[0] ?? "";
    expect(schema).not.toBe("");
    expect(schema).not.toMatch(/yearsPreserved|securityLevel/);
  });

  test("the console sends no money, and no dates", () => {
    /*
     * The figures come from rows this server owns. The console sends PO ids, the free text a person
     * typed, and the approval line - nothing else. A browser that could state the amount could
     * state a different one, and the document is what somebody signs.
     */
    const manager = lambda("neotms", "hiworks", "NeotmsCompanyDocument.ts");
    const schema = /export const ExpenseDocumentSchema[\s\S]*?\n\}\);/.exec(code(manager))?.[0] ?? "";
    expect(schema).not.toMatch(/amount|price|krw|vendor|month|day/i);
    expect(schema).toContain("poIds");
    expect(schema).toContain("summary");
    expect(schema).toContain("approvers");
    // The amounts are read from the PO rows, server-side.
    expect(manager).toContain("wonAmount(row.poPriceKrw)");
    expect(manager).toContain("expenseDate(row.poMoneyDay, row.poEday)");

    // And the dialog shows the amount as text, never as an input the person could edit.
    const modal = client("features", "purchaseorders", "ExpenseDocumentModal.tsx");
    expect(modal).toContain("{previewWon(po.poPriceKrw) || '-'}");
  });

  test("the dialog fills the title in and refuses to send it empty", () => {
    /*
     * Pre-filled from the PO codes the way the mail window pre-fills its subject, and editable.
     * "Required" then costs the submitter nothing, while an untitled document - which is what the
     * approval queue would show - cannot be raised at all. The button goes dead on a title that is
     * only spaces, because the server trims before it measures and would answer with a 400.
     */
    const modal = client("features", "purchaseorders", "ExpenseDocumentModal.tsx");
    expect(modal).toContain("지출결의서 - ${first}");
    expect(modal).toContain("외 ${String(rest.length)}건");
    expect(modal).toContain("title: title.trim()");
    expect(modal).toContain("chosen.length === 0 || title.trim().length === 0");
    // And closing it with a rewritten title asks first, like any other unsaved typing here.
    expect(modal).toContain("title.trim() !== initialTitle");
  });

  test("approvers are re-checked against the company list, not trusted from the body", () => {
    /*
     * The console sends ids; this fetches the list again and maps them. What that buys is that an
     * id the console invented - or one that was valid when the dialog opened and has since left
     * the company - is refused here with a sentence, instead of posted into the approval system
     * where the line would simply be routed to nobody.
     */
    const manager = lambda("neotms", "hiworks", "NeotmsCompanyDocument.ts");
    expect(manager).toContain("const byId = new Map(approverList.result.map((user) => [user.userId, user]))");
    expect(manager).toContain("더 이상 존재하지 않는 사용자가 있습니다");
    // All four Hiworks roles are offered.
    expect([...APPROVAL_ROLES]).toEqual(["approver", "consent", "financial", "cc"]);
  });

  test("every PO goes through its row scope before anything is signed in to", () => {
    /*
     * The ordering IS the authorization, the same as the PO request mail: a PO the caller cannot
     * see ends the request with a 404 before the approver list is fetched. Doing it later would
     * tell somebody guessing at PO ids that their Hiworks account works.
     */
    const manager = code(lambda("neotms", "hiworks", "NeotmsCompanyDocument.ts"));
    const scopeAt = manager.indexOf("PoGetOps(caller, id)");
    const signInAt = manager.indexOf("const session = await signIn(caller)", scopeAt);
    expect(scopeAt).toBeGreaterThan(-1);
    expect(signInAt).toBeGreaterThan(scopeAt);
  });

  test("it needs a stored Hiworks account", () => {
    // Same rule as the mail thread, and the sharper reason: the document is raised in the caller's
    // own name, so a typed account would put somebody else's name on it.
    const manager = code(lambda("neotms", "hiworks", "NeotmsCompanyDocument.ts"));
    expect(manager).toContain("resolveHiworksCredentials(caller, {})");
    expect(manager).toContain("내 정보에 Hiworks 계정을 저장해야 합니다");
    expect(manager).not.toMatch(/hiworksId|hiworksPassword/);
  });
});

describe("who may raise one", () => {
  test("either PO menu opens it", () => {
    /*
     * 팀장님 2026-12-10: reachable from the PO list in 업무 and from PO 승인·정산 in 결제. Those are
     * two different grants, and somebody in accounting may hold the payment side without the work
     * side - which is exactly the person who raises these documents. A single `permission` could
     * name only one of them.
     */
    const handler = lambda("neotms", "neotms.handler.ts");
    expect(handler).toContain('const EXPENSE_DOCUMENTS = "/api/v0/purchase-orders/expense-document"');
    expect(handler).toMatch(
      /path: EXPENSE_DOCUMENTS,[\s\S]{0,200}anyPermission: \[NEOTMS_PERMISSION_PO_READ, NEOTMS_PERMISSION_INVOICE_READ\]/,
    );
    // The approver list is the staff directory; 사용자 관리 already shows it.
    expect(handler).toMatch(/path: DOCUMENT_APPROVERS,[\s\S]{0,120}anyStaff: true/);
  });

  test("the any-of tier is enforced in the route table, not in a handler", () => {
    /*
     * This table is the only place authorization is declared. The alternative considered was
     * `anyStaff` plus a check inside the handler, and it was rejected: a route whose real gate
     * lives in its body is a route nobody can audit by reading the table.
     */
    const handler = lambda("neotms", "neotms.handler.ts");
    expect(handler).toContain("anyPermission?: readonly NeotmsPermission[]");
    expect(handler).toMatch(
      /route\.anyPermission\.some\(\(permission\) => hasPermission\(caller, permission\)\)/,
    );
    // Checked BEFORE the "declares no permission" refusal, or a route carrying it would 403.
    const enforce = code(handler);
    expect(enforce.indexOf("route.anyPermission")).toBeLessThan(
      enforce.indexOf("declares no permission"),
    );
  });

  test("no route declares both a single permission and an any-of list", () => {
    // They mean different things and `anyPermission` wins, so a route carrying both would have a
    // gate that is not the one it appears to declare.
    const handler = lambda("neotms", "neotms.handler.ts");
    const table = /export const NEOTMS_ROUTES[\s\S]*?\n\];/.exec(handler)?.[0] ?? handler;
    for (const route of table.matchAll(/\{[^{}]*path:[^{}]*\}/g)) {
      const text = route[0];
      if (text.includes("anyPermission")) {
        expect(text).not.toMatch(/\bpermission:/);
      }
    }
  });
});

describe("the invoice mail joins a thread too", () => {
  test("the picker is shared, and hidden unless credentials are stored", () => {
    /*
     * The same component the PO and handover mails use. Separate copies would drift on the
     * recipient-merge rule, and that drift only shows up after a mail has gone out.
     */
    const modal = client("features", "invoices", "InvoiceMailModal.tsx");
    expect(modal).toContain("ReplyThreadPicker");
    expect(modal).toMatch(/\{useStored \?[\s\S]{0,900}답장으로 전송/);
    expect(modal).toContain("해제");
  });

  test("the quote goes below the body and the subject is replaced", () => {
    /*
     * Below, because that is the order a reply reads in. And the subject is replaced rather than
     * decorated: Hiworks's API exposes no `In-Reply-To`, so the subject is the only thing that
     * threads it in the recipient's client.
     */
    const modal = client("features", "invoices", "InvoiceMailModal.tsx");
    expect(modal).toContain("setMailEdit({ subject: reply.replySubject, html: mail.html + reply.quotedHtml })");
    // Releasing the thread also clears the quoted body - otherwise the quote survives a revert.
    expect(modal).toMatch(/setThread\(null\)\s*\n\s*setMailEdit\(null\)/);
  });

  test("recipients are merged, not replaced", () => {
    // This mail is already addressed to accounting; picking a thread means "in addition to".
    const modal = client("features", "invoices", "InvoiceMailModal.tsx");
    expect(modal).toContain("setTo((current) => merge(current, reply.to))");
    expect(modal).toContain("setCc((current) => merge(current, reply.cc))");
    expect(modal).toContain("seen.has(c.email.toLowerCase())");
  });
});
