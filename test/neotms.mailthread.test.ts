// SPDX-License-Identifier: MIT
//
// Sending a PO request or handover mail INTO an existing thread.
//
// Two of the rules here are real logic and are tested by running them, because both have a case
// that looks like an edge and is not:
//
//   1. **Who a reply goes to.** Hiworks's "b0" mailbox is ALL mail, so the message somebody picks
//      may be one they SENT. Replying to your own sent mail has to keep the original recipients -
//      the naive rule mails the sender, which is the PM themselves, and the vendor never hears
//      about it.
//   2. **The `RE:` prefix.** It is the only thing that makes the outgoing mail thread, because this
//      API exposes no `In-Reply-To` or `References` to set. A thread that has been round a few
//      times already carries a prefix, in either language, and `RE: RE: 회신:` is what happens when
//      nobody checks.
//
// The rest is asserted by inspection, because it is a DECISION rather than a behaviour: that the
// feature is unavailable without a registered account, that the console cannot compose a quote, and
// that the quote goes below the new message rather than above it.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "@jest/globals";

import {
  HiworksMailNoSchema,
  replyRecipients,
  replySubject,
} from "../lambdas/neotms/nodejs/neotms/hiworks/NeotmsHiworksMailbox.js";
import {
  MAIL_HTML_MAX,
  mailBodyTooLong,
  threadedMailBody,
} from "../frontend/src/features/projects/handoverThread";
import * as v from "valibot";

const here = path.dirname(fileURLToPath(import.meta.url));
const lambda = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "lambdas", "neotms", "nodejs", ...segments), "utf8");
const client = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "frontend", "src", ...segments), "utf8");
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const ME = "pm@lionkorea.co.kr";

describe("turning a mail into a reply", () => {
  test("replying to somebody else's mail answers the sender", () => {
    const { to, cc } = replyRecipients(
      {
        sender: "번역가 <tran@example.com>",
        recipients: ["pm@lionkorea.co.kr", "boss@lionkorea.co.kr"],
        cc: ["acct@lionkorea.co.kr"],
      },
      ME,
    );
    expect(to).toEqual(["번역가 <tran@example.com>"]);
    /*
     * Everyone else, minus the caller - being Cc'd on your own outgoing mail is noise, and in a
     * mail going to a customer's vendor it also reads as a mistake.
     */
    expect(cc).toEqual(["boss@lionkorea.co.kr", "acct@lionkorea.co.kr"]);
    expect(cc).not.toContain("pm@lionkorea.co.kr");
  });

  test("replying to a mail I SENT keeps the original recipients", () => {
    /*
     * The case that makes this function worth having. "b0" is all mail, so a thread the PM started
     * is in the picker too. The naive reply-to-sender rule would mail the PM themselves and the
     * vendor would never hear about it - and because the send succeeds, nothing would report it.
     */
    const { to, cc } = replyRecipients(
      {
        sender: "PM <pm@lionkorea.co.kr>",
        recipients: ["tran@example.com", "second@example.com"],
        cc: ["watch@lionkorea.co.kr", "pm@lionkorea.co.kr"],
      },
      ME,
    );
    expect(to).toEqual(["tran@example.com", "second@example.com"]);
    expect(cc).toEqual(["watch@lionkorea.co.kr"]);
    // The caller appears in the original Cc and must not come back.
    expect(cc).not.toContain("pm@lionkorea.co.kr");
  });

  test("one person who appears twice is one recipient", () => {
    /*
     * The same address can arrive both bare and as `이름 <주소>`, which are different strings and
     * the same person. Without de-duplication by ADDRESS they get the mail twice, and the first
     * spelling is the one kept so the display name survives.
     */
    const { to, cc } = replyRecipients(
      {
        sender: "번역가 <tran@example.com>",
        recipients: ["TRAN@example.com", "other@example.com"],
        cc: ["other@example.com", "  "],
      },
      ME,
    );
    expect(to).toEqual(["번역가 <tran@example.com>"]);
    // `TRAN@example.com` is the sender again, in another case, so it is already in `to`.
    expect(cc).toEqual(["other@example.com"]);
  });

  test("an empty thread does not invent recipients", () => {
    const { to, cc } = replyRecipients({ sender: "", recipients: [], cc: [] }, ME);
    expect(to).toEqual([]);
    expect(cc).toEqual([]);
  });

  test("RE: goes on once, in either language", () => {
    expect(replySubject("번역 의뢰")).toBe("RE: 번역 의뢰");
    expect(replySubject("  번역 의뢰  ")).toBe("RE: 번역 의뢰");
    // Already a reply - in four spellings this company's mail actually contains.
    expect(replySubject("RE: 번역 의뢰")).toBe("RE: 번역 의뢰");
    expect(replySubject("re: 번역 의뢰")).toBe("re: 번역 의뢰");
    expect(replySubject("회신: 번역 의뢰")).toBe("회신: 번역 의뢰");
    expect(replySubject("답장: 번역 의뢰")).toBe("답장: 번역 의뢰");
    // A subject that merely CONTAINS the word is not a reply.
    expect(replySubject("Re-translation 의뢰")).toBe("RE: Re-translation 의뢰");
  });

  test("the mail id is digits only, because it goes into a URL", () => {
    /*
     * `getHiworksEmailItem` interpolates the id into
     * `https://mail-api.office.hiworks.com/v2/mails/${id}`. An unvalidated value is a
     * URL-injection vector against somebody else's API with the caller's own session attached -
     * `../../v2/mails/other` would be a different endpoint entirely.
     */
    const ok = (value: string) => v.safeParse(HiworksMailNoSchema, value).success;
    expect(ok("12345")).toBe(true);
    expect(ok("../../v2/mailboxes")).toBe(false);
    expect(ok("12345?with=all")).toBe(false);
    expect(ok("")).toBe(false);
    expect(ok("12 345")).toBe(false);
    expect(ok("1e5")).toBe(false);

    // And the manager parses before calling, rather than trusting the route's shape.
    const mailbox = lambda("neotms", "hiworks", "NeotmsHiworksMailbox.ts");
    expect(mailbox).toMatch(/safeParse\(HiworksMailNoSchema, mailNo\)/);
  });
});

describe("the feature is only for a registered account", () => {
  test("the server refuses a typed credential on the mailbox routes", () => {
    /*
     * A mailbox read is not a send. Sending is something the person asked for once with the
     * credentials in front of them; browsing a mailbox is a general read of everything they have
     * ever received. And these are GETs - a typed password would have nowhere to live but the query
     * string, which is the access log, the browser history and every proxy in between.
     */
    const mailbox = code(lambda("neotms", "hiworks", "NeotmsHiworksMailbox.ts"));
    // The empty typed pair is what "use what is stored, or refuse" looks like.
    expect(mailbox).toContain("resolveHiworksCredentials(caller, {})");
    expect(mailbox).toContain("내 정보에 Hiworks 계정을 저장해야 합니다");
    // No credential field is read from a request anywhere in this module.
    expect(mailbox).not.toMatch(/hiworksId|hiworksPassword/);
  });

  test("the routes are anyStaff, under /me/, and name no staff id", () => {
    /*
     * NOT gated on PO_EMAIL or PROJECT_EMAIL, although only the send dialogs use it. Those
     * permissions answer "may this person mail a translator"; this answers "may this person read
     * their own inbox", which needs no grant from anybody.
     */
    const handler = lambda("neotms", "neotms.handler.ts");
    expect(handler).toContain('const HIWORKS_MAILS = "/api/v0/me/hiworks-mails"');
    const routes = handler
      .split("\n")
      .filter((line) => line.includes("HIWORKS_MAILS") && line.includes("method:"));
    expect(routes).toHaveLength(2);
    for (const route of routes) {
      expect(route).toContain('method: "GET"');
      expect(route).toContain("anyStaff: true");
      expect(route).not.toContain("permission:");
    }
  });

  test("every dialog hides the button unless credentials are stored", () => {
    /*
     * The console half of the same rule, and it is about more than tidiness: the mailbox is read
     * with the STORED account while the mail goes out from the TYPED one, so if the two differ the
     * recipient gets a reply quoting their own mail from somebody they have never heard of.
     *
     * `useStored` is exactly the right flag - it is false both when nothing is stored and when the
     * sender has switched to 직접 입력 for this one send.
     */
    for (const file of [
      ["features", "projects", "HandoverMailModal.tsx"],
      ["features", "purchaseorders", "PoRequestMailModal.tsx"],
      ["features", "invoices", "InvoiceMailModal.tsx"],
      // 인계정보 입력 (2026-12-11) - the job handover's own send, which is a different screen
      // from 인계메일 발송 above and had no thread button until now.
      ["features", "projects", "JobHandoverFlow.tsx"],
    ]) {
      const modal = client(...file);
      expect(modal).toContain("답장으로 전송");
      // The button lives inside a `useStored ?` branch.
      expect(modal).toMatch(/\{useStored \?[\s\S]{0,1200}답장으로 전송/);
      // And it can be undone without closing the dialog and losing the typed note.
      expect(modal).toContain("해제");
    }
  });
});

describe("what the console may and may not compose", () => {
  test("the quote is built by the server, never by the browser", () => {
    /*
     * One definition of the wrapper, on the server, returned already wrapped. The console echoes it
     * back unchanged. If the browser built it there would be two definitions, and the one in the
     * browser would be the one a person could edit.
     */
    const mailbox = lambda("neotms", "hiworks", "NeotmsHiworksMailbox.ts");
    expect(mailbox).toContain("WRAP_ORIGINAL_EMAIL(mail.result.content)");

    for (const file of [
      ["features", "mail", "ReplyThreadPicker.tsx"],
      ["features", "projects", "HandoverMailModal.tsx"],
      ["features", "projects", "JobHandoverFlow.tsx"],
      ["features", "purchaseorders", "PoRequestMailModal.tsx"],
      ["features", "invoices", "InvoiceMailModal.tsx"],
    ]) {
      const source = client(...file);
      expect(source).not.toContain("WRAP_ORIGINAL_EMAIL");
      expect(source).not.toContain("blockquote");
    }
  });

  test("the quote goes BELOW the new message, in both paths", () => {
    /*
     * The order a reply reads in: what is being said now, then what it is replying to. Reversed,
     * the vendor opens a mail that starts with their own words and has to scroll to find the new
     * instruction.
     */
    const po = client("features", "purchaseorders", "PoRequestMailModal.tsx");
    // 2026-12-10: 미리보기를 거쳐 보낸다 — 미리보기에 넘길 때 cleanForSend, 보낼 때 인용문을 뒤에.
    expect(po).toContain("html: cleanForSend(editor.current.innerHTML)");
    expect(po).toContain("html: draft.html + (quoted?.quotedHtml ?? '')");

    const handover = lambda("neotms", "handover", "NeotmsHandoverManager.ts");
    // 서명(2026-12-07)은 새 글과 인용 사이 — 인용은 여전히 맨 아래.
    expect(handover).toContain('`${withSignature(mail.html, input.signatureHtml)}${input.quotedHtml ?? ""}`');
  });

  test("the subject is replaced, because it is the only threading signal", () => {
    const po = client("features", "purchaseorders", "PoRequestMailModal.tsx");
    expect(po).toContain("setSubject(reply.replySubject)");
    /*
     * And the language switch must not undo it. That switch regenerates the subject from the
     * template unless the subject has been "edited", so picking a thread has to set that flag or
     * the `RE:` silently disappears when somebody toggles 한국어/English afterwards.
     */
    expect(po).toContain("setEdited(true)");

    const handover = lambda("neotms", "handover", "NeotmsHandoverManager.ts");
    expect(handover).toContain("const subject = input.subject || mail.subject");
  });

  test("the handover mail gained cc and bcc, which it needs to stay a reply", () => {
    /*
     * It had one recipient, because a handover goes to one colleague. A reply that dropped the rest
     * of the thread would be worse than not threading at all - the people who were following lose
     * the conversation with no sign that it continued.
     */
    const schemas = lambda("neotms", "neotms.schemas.ts");
    const handoverSchema = /export const HandoverMailSchema[\s\S]*?\n\}\);/.exec(schemas)?.[0] ?? "";
    expect(handoverSchema).not.toBe("");
    expect(handoverSchema).toContain("cc: v.optional(");
    expect(handoverSchema).toContain("bcc: v.optional(");
    expect(handoverSchema).toContain("quotedHtml: v.optional(");

    const manager = lambda("neotms", "handover", "NeotmsHandoverManager.ts");
    // cc and bcc now reach the send call, which took two empty arrays before.
    expect(manager).toMatch(/input\.bcc,\s*\n\s*input\.cc,/);
  });
});

describe("인계정보 입력 — the quote is attached when the preview is built (2026-12-11)", () => {
  /*
   * This screen is unlike the other three: its body is composed BY THE SERVER and only arrives
   * when the preview is opened, so there is nothing to append a quote to at the moment somebody
   * picks a thread. The thread is therefore held on its own and applied in `openPreview`.
   *
   * No server change was needed. The mandatory preview already sends the whole body back as
   * `mailSubject` / `mailHtml`, which is the same path the PO and invoice mails use - the console
   * sends the body it showed the person.
   */
  const flow = () => client("features", "projects", "JobHandoverFlow.tsx");

  test("the thread is held apart from the edited mail, so content edits do not lose it", () => {
    /*
     * `mailEdit` is thrown away whenever 포맷·레이아웃·기타요청·경로 change, because an edited body
     * no longer matches the handover. Choosing a thread is NOT one of those things - it is who the
     * mail is answering - so storing the quote inside `mailEdit` would make a change to 기타요청
     * silently drop the quote, and the send would go out as a non-reply that still says RE:.
     */
    const source = flow();
    expect(source).toContain("const [thread, setThread] = useState<{ subject: string; quotedHtml: string } | null>(null)");
    expect(source).toContain("useEffect(() => setMailEdit(null), [contentKey])");
    expect(source).not.toMatch(/contentKey[\s\S]{0,80}setThread\(null\)/);
  });

  test("the quote goes below the server's body, and an edited body still wins", () => {
    /*
     * Run, not read. Three inputs overlap here and the whole rule is which one wins, so the test
     * asks the function instead of matching the source it is written in.
     */
    const composed = { subject: "[인계] PRJ-1", html: "<p>본문</p><table>서명</table>" };
    const thread = { subject: "RE: 지난 건", quotedHtml: "<blockquote>원문</blockquote>" };
    const edited = { subject: "손으로 고친 제목", html: "<p>손으로 고친 본문</p>" };

    // No thread: the server's mail, untouched.
    expect(threadedMailBody(composed, null, null)).toEqual(composed);

    // Threaded: the RE: subject, and the quote AFTER the body - which already ends in the
    // signature, so the order is 양식 → 서명 → 인용문.
    const replied = threadedMailBody(composed, thread, null);
    expect(replied.subject).toBe("RE: 지난 건");
    expect(replied.html).toBe("<p>본문</p><table>서명</table><blockquote>원문</blockquote>");
    expect(replied.html.indexOf("서명")).toBeLessThan(replied.html.indexOf("원문"));

    // Edited in the preview: that body wins outright, because it is the one a person looked at.
    expect(threadedMailBody(composed, thread, edited)).toEqual(edited);
    expect(threadedMailBody(composed, null, edited)).toEqual(edited);
  });

  test("picking or releasing a thread discards a body edited without it", () => {
    /*
     * Both directions, and both matter. An edit made BEFORE picking has no quote in it and would
     * win over `base`, so the reply would go out unquoted. An edit made WHILE threaded contains the
     * quote, so releasing has to drop it too or 해제 leaves the quote in the mail.
     */
    const source = flow();
    expect(source).toMatch(/setThread\(\{ subject: reply\.replySubject[\s\S]{0,200}setMailEdit\(null\)/);
    expect(source).toMatch(/setThread\(null\)[\s\S]{0,200}setMailEdit\(null\)/);
  });

  test("recipients are merged and de-duplicated by address", () => {
    // The handover is already addressed to the 담당PM; picking a thread means "in addition to".
    const source = flow();
    expect(source).toContain("changeTo(mergeChips(to, reply.to))");
    expect(source).toContain("setCc((current) => mergeChips(current, reply.cc))");
    // changeTo, not setTo: it also sets `toTouched`, which is what stops the 담당PM default from
    // being refilled over the merged list.
    expect(source).not.toContain("setTo(mergeChips(");
  });

  test("a quote too long for the server is refused with a sentence, not a 400", () => {
    /*
     * `quotedHtml` may be 400,000 characters and `signatureHtml` another 100,000, against a
     * `mailHtml` ceiling of 500,000 - so the sum can exceed it. Left to the server that is a
     * valibot message about a string length, which tells the sender nothing about what to do.
     */
    expect(MAIL_HTML_MAX).toBe(500_000);
    expect(mailBodyTooLong({ subject: "x", html: "y".repeat(MAIL_HTML_MAX) })).toBe(false);
    expect(mailBodyTooLong({ subject: "x", html: "y".repeat(MAIL_HTML_MAX + 1) })).toBe(true);

    // A 400,000-character quote on a body that was already long is over the line, and that is the
    // case this exists for - not a hypothetical one.
    const huge = threadedMailBody(
      { subject: "[인계]", html: "y".repeat(120_000) },
      { subject: "RE:", quotedHtml: "q".repeat(400_000) },
      null,
    );
    expect(mailBodyTooLong(huge)).toBe(true);

    const source = flow();
    expect(source).toContain("if (mailBodyTooLong(mail))");
    expect(source).toContain("인용한 원문이 너무 길어");
    // And the ceiling is the server's, not a number somebody picked.
    const schema = lambda("neotms", "neotms.schemas.ts");
    expect(schema).toContain("mailHtml: v.optional(v.pipe(v.string(), v.maxLength(500_000)))");
  });
});

describe("the list API", () => {
  test("address_no is read as the number it is", () => {
    /*
     * A REGRESSION GUARD for a one-word typo that disabled the whole feature: the mapper read
     * `typeof fi.no === "string"` while checking for `address_no`. `no` is the mail number and is
     * numeric, so the guard was never true, `addressNo` was always null, the null check below it
     * discarded every item, and `getHiworksEmailList` returned 500 for every request - with no
     * error anywhere saying why.
     */
    const hiworks = lambda("neotms", "handover", "HiworksClient.ts");
    expect(hiworks).toContain('typeof fi.address_no === "number"');
    expect(hiworks).not.toContain('"address_no" in fi && typeof fi.no === "string"');
  });

  test("the mail body's type is actually checked", () => {
    /*
     * `typeof x` with no comparison is a non-empty string and therefore always truthy, so the
     * content and text_content guards were accepting any type - including an object, which would
     * then be concatenated into an outgoing mail as "[object Object]".
     */
    const hiworks = lambda("neotms", "handover", "HiworksClient.ts");
    expect(hiworks).toContain('typeof resultData.data.message.content === "string"');
    expect(hiworks).toContain('typeof resultData.data.message.text_content === "string"');
  });

  test("only the all-mail box is read, and the picker shows no spam scoring", () => {
    /*
     * b0 by default, as asked. The row the console receives deliberately drops the per-message
     * `confidence` block - SPF and DKIM results, the sender's IP, impostor and warning flags.
     * Shipping those to a browser invites a screen that renders them as a judgement nobody here is
     * qualified to make.
     */
    const mailbox = lambda("neotms", "hiworks", "NeotmsHiworksMailbox.ts");
    expect(mailbox).toContain('getHiworksEmailList(session.session, "b0"');
    const row = /const toRow = [\s\S]*?\}\);/.exec(mailbox)?.[0] ?? "";
    expect(row).not.toBe("");
    for (const leak of ["confidence", "senderIp", "spf", "dkim", "isImpostor"]) {
      expect(row).not.toContain(leak);
    }
  });
});

describe("메일은 반드시 미리보기를 거쳐 보낸다 (팀장님 2026-12-10)", () => {
  const read = (f: string) => readFileSync(path.join(__dirname, "..", "frontend", "src", f), "utf8");
  test("메일 창의 주 버튼은 미리보기를 열고, 실제 발송은 MailPreviewModal 의 onSend 에서만", () => {
    const files = [
      "features/projects/BillingRequestModal.tsx",
      "features/invoices/InvoiceMailModal.tsx",
      "features/projects/JobHandoverFlow.tsx",
      "features/purchaseorders/PoRequestMailModal.tsx",
    ];
    for (const f of files) {
      const s = read(f);
      expect(s).toContain("<MailPreviewModal");
      expect(s).toContain("onSend={(m) =>");
    }
    // 바로 보내던 버튼이 없다.
    expect(read("features/purchaseorders/PoRequestMailModal.tsx")).not.toContain("onClick={() => void onSubmit()}");
    expect(read("features/invoices/InvoiceMailModal.tsx")).not.toContain("onClick={() => send()}");
    expect(read("features/projects/JobHandoverFlow.tsx")).not.toContain("onClick={() => void submit(true)}");
    expect(read("features/projects/BillingRequestModal.tsx")).toContain("{sendMail ? (");
    // 서버: 인계 메일은 미리보기에서 고친 제목·본문을 그대로 보낸다.
    const h = readFileSync(path.join(__dirname, "..", "lambdas/neotms/nodejs/neotms/handover/NeotmsJobHandover.ts"), "utf8");
    expect(h).toContain("input.mailHtml?.trim() ? input.mailHtml");
  });
});

describe("모든 메일 — 서명 위에 빈 줄 하나 (팀장님 2026-12-10)", () => {
  const read = (f: string) => readFileSync(path.join(__dirname, "..", f), "utf8");
  test("청구·인보이스 본문은 빈 줄로 끝나고 서명이 붙는다, 인계는 withSignature, 의뢰메일 양식은 빈 줄 하나", () => {
    for (const f of ["frontend/src/features/projects/billingRequestMail.ts", "frontend/src/features/invoices/invoiceMail.ts"]) {
      expect(read(f)).toMatch(/blank,\s*[\])]\s*return `<div[^`]*\$\{lines\.join\(''\)\}\$\{signature\}<\/div>`/);
    }
    expect(read("lambdas/neotms/nodejs/neotms/handover/NeotmsHandoverMail.ts")).toContain("`${html}<div><br></div>${signatureHtml}`");
    for (const f of ["requestMail.ko.html", "requestMail.en.html"]) {
      const s = read(`frontend/src/features/purchaseorders/mail/${f}`);
      const sig = s.indexOf("{{sigName}}");
      const tables = [...s.slice(0, sig).matchAll(/<table/g)].map((m) => m.index!);
      const before = s.slice(0, tables[tables.length - 2]).replace(/\s+$/, "");
      // 서명 표 바로 앞이 빈 줄 하나 (<br> 하나뿐인 문단)
      expect(before).toMatch(/<p[^>]*>(<br[^>]*>|<span[^>]*><br><\/span>)<\/p>(\s*<\/?div[^>]*>)*$/);
      expect(before).not.toMatch(/<br><br><\/p>(\s*<\/?div[^>]*>)*$/);
    }
  });
});
