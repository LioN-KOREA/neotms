// SPDX-License-Identifier: MIT
//
// Files attached to a Hiworks 품의 (팀장님 2026-12-16).
//
// Four things here have a wrong answer that looks like a right one, and each is tested by RUNNING
// rather than by reading, because none of them is visible to somebody reading the code:
//
//   1. **The order of the attachments.** The uploads run three at a time, so they FINISH in
//      whatever order the network decides. A document that lists receipts against numbered rows
//      with its attachments shuffled looks like a mistake nobody made.
//   2. **The deadline.** The whole feature lives inside API Gateway's 29 seconds. If the clock is
//      checked in the wrong place, the symptom is not a failing test - it is a 504 in production
//      with no message, months later, on somebody's slow hotel wifi.
//   3. **A partly-uploaded set.** A 지출결의서 that reaches an approver with three of its five
//      receipts, and nothing saying two are missing, is worse than one that was never raised.
//   4. **`pAttahcedFile[]` in the posted body.** The ids have to survive into the form the same
//      way `pTitle` does; an id in the wrong shape attaches nothing and still answers 200. The
//      misspelling is Hiworks' own - see the test, which asserts it deliberately.
//
// The uploads are driven through the `sourceOf` seam, so nothing here opens a bucket: what is under
// test is the scheduling, the ordering and the refusals, none of which is about S3.

import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { describe, expect, test } from "@jest/globals";

import {
  uploadDeadlineFrom,
  uploadDocumentAttachments,
  type DocumentAttachment,
} from "../lambdas/neotms/nodejs/neotms/hiworks/NeotmsDocumentAttachments.js";
import { AttachmentGetOps } from "../lambdas/neotms/nodejs/neotms/attachments/NeotmsAttachment.dbops.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const lambda = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "lambdas", "neotms", "nodejs", ...segments), "utf8");
const client = (...segments: string[]) =>
  readFileSync(path.join(here, "..", "frontend", "src", ...segments), "utf8");
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const SESSION = { sessionId: "s", officeId: "o" };
const APPROVER = {
  user: {
    groupNodeId: "7",
    groupName: "경영지원팀",
    userName: "홍길동",
    userId: "11",
    userAccountId: "hong",
    userPosition: "팀장",
  },
  approvalType: 1 as never,
};

const attachment = (name: string, size = 1024): DocumentAttachment => ({
  objectKey: `approval-document/po-1/t-${name}/${name}`,
  fileName: name,
  contentType: "application/pdf",
  size,
  token: `t-${name}`,
});

/** A source that never touches S3 - the bytes are irrelevant to everything tested here. */
const fakeSource = (a: DocumentAttachment) => ({
  fileName: a.fileName,
  contentType: a.contentType,
  size: a.size,
  open: () => Promise.resolve(Readable.from([Buffer.alloc(a.size)])),
});

const context = (deadline: number) => ({
  senderNodeId: 42,
  yearsPreserved: 5,
  securityLevel: "S",
  approvers: [APPROVER],
  deadline,
});

/**
 * Stub Hiworks' upload endpoint, answering after `delayOf(name)` milliseconds.
 *
 * The delay is the whole point: it is what lets a test say "the third file finished first" and
 * check that the answer is still in the submitter's order.
 */
function stubUploads(delayOf: (fileName: string) => number, ids: Map<string, number>) {
  const seen: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((_url: string, init: { body: { fileName?: string } }) => {
    /*
     * The multipart stream carries the name; reading it back out of the stream would mean parsing
     * multipart in a test. The stub leans on `multipartStream` putting the file name in the part
     * header, and simply matches whichever pending name it has not answered yet - the body is
     * built from exactly one attachment per call.
     */
    const pending = [...ids.keys()].filter((name) => !seen.includes(name));
    const name = pending[0]!;
    seen.push(name);
    void init;
    return new Promise((resolve) =>
      setTimeout(
        () =>
          resolve({
            status: 200,
            json: () =>
              Promise.resolve({
                data: {
                  id: ids.get(name),
                  original_file_name: name,
                  file_size: 1024,
                  file_ext: "pdf",
                },
              }),
          }),
        delayOf(name),
      ),
    );
  }) as unknown as typeof fetch;
  return () => {
    globalThis.fetch = realFetch;
  };
}

describe("품의 첨부파일 — uploading", () => {
  test("the ids come back in the SUBMITTER's order, not the order they finished", async () => {
    /*
     * The defect this exists to prevent. With `UPLOAD_CONCURRENCY` of three, pushing each result as
     * it arrives orders the attachments by upload speed. Here the first file is deliberately the
     * slowest, so a push-as-you-go implementation would return b, c, a - and the document would
     * list its receipts in an order nobody chose.
     */
    const ids = new Map([
      ["a.pdf", 101],
      ["b.pdf", 102],
      ["c.pdf", 103],
    ]);
    const restore = stubUploads((name) => (name === "a.pdf" ? 40 : 1), ids);
    try {
      const result = await uploadDocumentAttachments(
        SESSION,
        context(Date.now() + 10_000),
        [attachment("a.pdf"), attachment("b.pdf"), attachment("c.pdf")],
        fakeSource,
      );
      expect("files" in result).toBe(true);
      if (!("files" in result)) return;
      expect(result.files.map((f) => f.id)).toEqual([101, 102, 103]);
      expect(result.files.map((f) => f.fileName)).toEqual(["a.pdf", "b.pdf", "c.pdf"]);
    } finally {
      restore();
    }
  });

  test("a deadline that has already passed uploads NOTHING and names the file it stopped at", async () => {
    /*
     * Checked before each upload STARTS. A submission that runs past the gateway's 29 seconds is
     * answered with a bare 504 that the console can only render as "something went wrong", and the
     * document is not raised either way - so the refusal has to come from here, with a sentence.
     */
    const ids = new Map([["big.pdf", 1]]);
    const restore = stubUploads(() => 1, ids);
    try {
      const result = await uploadDocumentAttachments(
        SESSION,
        context(Date.now() - 1),
        [attachment("big.pdf")],
        fakeSource,
      );
      expect("error" in result).toBe(true);
      if (!("error" in result)) return;
      expect(result.error).toContain("big.pdf");
      expect(result.error).toContain("시간");
    } finally {
      restore();
    }
  });

  test("one refused upload fails the whole set - no partial attachment list", async () => {
    /*
     * Three receipts on a five-receipt document, with nothing saying two are missing, is a
     * complete-looking document that is wrong. The caller gets an error and posts nothing.
     */
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (() => {
      calls += 1;
      return Promise.resolve({ status: 500, json: () => Promise.resolve({}) });
    }) as unknown as typeof fetch;
    try {
      const result = await uploadDocumentAttachments(
        SESSION,
        context(Date.now() + 10_000),
        [attachment("a.pdf"), attachment("b.pdf")],
        fakeSource,
      );
      expect("error" in result).toBe(true);
      expect("files" in result).toBe(false);
      expect(calls).toBeGreaterThan(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("no attachments means no Hiworks call at all", async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (() => {
      calls += 1;
      return Promise.resolve({ status: 200, json: () => Promise.resolve({}) });
    }) as unknown as typeof fetch;
    try {
      const result = await uploadDocumentAttachments(SESSION, context(Date.now() + 10_000), []);
      expect(result).toEqual({ files: [] });
      expect(calls).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("the deadline leaves room for the document post itself", () => {
    /*
     * The uploads may not spend the whole 29 seconds. If they did, the request would die having
     * uploaded every file and raised no document - the submitter waits the full timeout for
     * nothing, and the files are orphaned in Hiworks' staging area.
     */
    const started = 1_000_000;
    const deadline = uploadDeadlineFrom(started);
    expect(deadline).toBeGreaterThan(started);
    expect(deadline).toBeLessThan(started + 29_000);
    /* At least a few seconds held back - enough for the post and the response on the way out. */
    expect(started + 29_000 - deadline).toBeGreaterThanOrEqual(5_000);
  });
});

describe("품의 첨부파일 — what the document carries", () => {
  test("the ids go out as pAttachedFile[], url-encoded, alongside the title", async () => {
    /*
     * The same round trip the title gets, for the same reason: this body is hand-built form text,
     * so a parameter in the wrong shape is accepted by `fetch` and ignored by Hiworks. Parsed back
     * the way a server would, and asked for the ids.
     */
    const { postCompanyDocumentForApproval, HiworksApprovalType } = await import(
      "../lambdas/neotms/nodejs/neotms/hiworks/HiworksClient.js"
    );
    const realFetch = globalThis.fetch;
    let body = "";
    globalThis.fetch = ((_url: string, init: { body: string }) => {
      body = init.body;
      return Promise.resolve({ status: 200, json: () => Promise.resolve({ document_no: 7 }) });
    }) as unknown as typeof fetch;
    try {
      await postCompanyDocumentForApproval(
        SESSION,
        "지출결의서 - 첨부 시험",
        1779,
        42,
        5,
        "S",
        [{ user: APPROVER.user, approvalType: HiworksApprovalType.APPROVAL_TYPE_APPROVER }],
        "<table></table>",
        [
          { id: 101, fileSize: 10, fileExtension: "pdf", fileName: "a.pdf" },
          { id: 102, fileSize: 20, fileExtension: "png", fileName: "b.png" },
        ],
      );
    } finally {
      globalThis.fetch = realFetch;
    }

    const form = new URLSearchParams(body);
    /*
     * `pAttahcedFile`, NOT `pAttachedFile`. The `ch` is transposed, and that is HIWORKS' spelling
     * rather than ours - commit ffc20ad ("fixup the url-encoded form data parameter") exists for
     * nothing else, so the name was read off a real request. Correcting the typo would send a
     * parameter their server ignores, and a document with no attachments still answers 200: the
     * failure would be silent, and would look like the upload having gone wrong rather than the
     * name.
     *
     * Asserted with the misspelling on purpose, so that "fixing" it fails here instead of in
     * somebody's approval queue.
     */
    expect(form.getAll("pAttahcedFile[]")).toEqual(["101", "102"]);
    expect(body).not.toContain("pAttachedFile");
    /* And the rest of the document is untouched by the attachments. */
    expect(form.get("pTitle")).toBe("지출결의서 - 첨부 시험");
    expect(form.get("pContent")).toBe("<table></table>");
    expect(form.get("pFormNo")).toBe("1779");
  });

  test("no attachments leaves the body exactly as it was", async () => {
    /*
     * The parameter is built with a trailing `&` when the list is non-empty. An empty list must add
     * neither the parameter nor a stray separator - a body with `&&` in it parses to an empty
     * parameter, which is the kind of thing that works until the day it does not.
     */
    const { postCompanyDocumentForApproval, HiworksApprovalType } = await import(
      "../lambdas/neotms/nodejs/neotms/hiworks/HiworksClient.js"
    );
    const realFetch = globalThis.fetch;
    let body = "";
    globalThis.fetch = ((_url: string, init: { body: string }) => {
      body = init.body;
      return Promise.resolve({ status: 200, json: () => Promise.resolve({ document_no: 7 }) });
    }) as unknown as typeof fetch;
    try {
      await postCompanyDocumentForApproval(
        SESSION,
        "첨부 없음",
        1779,
        42,
        5,
        "S",
        [{ user: APPROVER.user, approvalType: HiworksApprovalType.APPROVAL_TYPE_APPROVER }],
        "<table></table>",
      );
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(body).not.toContain("pAtta");
    expect(body).not.toContain("&&");
    expect([...new URLSearchParams(body).keys()].filter((k) => !k.startsWith("p"))).toEqual([]);
  });
});

describe("품의 첨부파일 — which uploads may be named", () => {
  test("a row written before purposes existed reads as a MAIL upload", () => {
    /*
     * The mapper is pure, so this one runs. An old row has no `purpose` attribute, and defaulting
     * it the other way would silently let a 1.5GB mail upload - the only kind that existed when
     * those rows were written - be attached to a 품의 and run the request into the 29-second
     * ceiling.
     */
    const read = (item: Record<string, { S?: string; N?: string }>) =>
      AttachmentGetOps("t").mapper(item as never);
    const base = {
      objectKey: { S: "po-request/1/t/a.pdf" },
      fileName: { S: "a.pdf" },
      contentType: { S: "application/pdf" },
      createdBy: { S: "kim" },
      poId: { S: "1" },
      expiresAt: { N: "123" },
    };
    expect(read(base)?.purpose).toBe("po-mail");
    expect(read({ ...base, purpose: { S: "approval-document" } })?.purpose).toBe("approval-document");
    /* Anything unrecognised is the safe one, not the permissive one. */
    expect(read({ ...base, purpose: { S: "whatever" } })?.purpose).toBe("po-mail");
  });

  test("the resolver refuses a token that was registered for a mail", () => {
    /*
     * Read rather than run - it is a DynamoDB round trip - but the CHECK itself must be present,
     * and it is the one thing standing between a 1.5GB mail attachment and a 품의 request that
     * cannot finish inside 29 seconds.
     */
    const module = code(lambda("neotms", "hiworks", "NeotmsDocumentAttachments.ts"));
    expect(module).toContain('record.purpose !== "approval-document"');
    /* The same refusal for "not found", "another PO" and "wrong purpose" - one message, no oracle. */
    expect(module).toMatch(
      /!record \|\| !poIds\.has\(record\.poId\) \|\| record\.purpose !== "approval-document"/,
    );
    /* The size is re-read from S3, never believed from the registration. */
    expect(module).toContain("headS3Object");
    /* `head.data.*` since S3Utils answers S3Response<T> rather than the bare value or null. */
    expect(module).toContain("head.data.size > MAX_DOCUMENT_UPLOAD_BYTES");
  });

  test("the upload route is gated exactly like the submission it feeds", () => {
    /*
     * PO_EMAIL - the mail upload's gate - would be wrong here and the mismatch would be invisible:
     * somebody in accounting who may raise a 품의 but never mails a translator would find the file
     * picker failing with a 403 and nothing on screen explaining why.
     */
    const handler = code(lambda("neotms", "neotms.handler.ts"));
    const route = /path: DOCUMENT_ATTACHMENT_UPLOADS,[\s\S]{0,260}?\},/.exec(handler)?.[0] ?? "";
    expect(route).toContain("NEOTMS_PERMISSION_PO_READ");
    expect(route).toContain("NEOTMS_PERMISSION_INVOICE_READ");
    expect(route).not.toContain("PO_EMAIL");
    /* And it is its own path, so the gate is declared in the table rather than in a handler. */
    expect(handler).toContain('"/api/v0/attachments/document-uploads"');
  });
});

describe("품의 첨부파일 — both dialogs", () => {
  test("every module that raises a company document passes the uploaded ids to the post", () => {
    /*
     * Two features raise company documents, and a third would be added by somebody who had never
     * read this file. What makes an attachment-less document impossible to ship by accident is that
     * the post call and the upload call are checked together, per module.
     */
    for (const file of ["NeotmsCompanyDocument.ts", "NeotmsApprovalDocument.ts"]) {
      const whole = code(lambda("neotms", "hiworks", file));
      /*
       * From the submit function onward. Every name checked here also appears in the import block
       * at the top of the file, so comparing positions in the whole text would compare IMPORTS -
       * which are alphabetical and prove nothing about the order the calls run in.
       */
      const body = whole.slice(whole.search(/export async function submit\w*\(/));
      expect(body).toBeTruthy();
      expect(body).toContain("uploadDocumentAttachments(");
      expect(body).toContain("uploaded.files,");
      /* Resolved BEFORE the sign-in: every refusal there is a cheap read and needs no session. */
      expect(body.indexOf("resolveDocumentAttachments(")).toBeGreaterThan(-1);
      expect(body.indexOf("resolveDocumentAttachments(")).toBeLessThan(body.indexOf("signIn(caller)"));
      /* Uploaded only after everything that could refuse the document has passed. */
      expect(body.indexOf("uploadDocumentAttachments(")).toBeGreaterThan(body.indexOf("signIn(caller)"));
      /* And cleaned up only after the document is safely in Hiworks. */
      expect(body.indexOf("discardDocumentAttachments(")).toBeGreaterThan(
        body.indexOf("postCompanyDocumentForApproval("),
      );
    }
  });

  test("both dialogs send tokens, and neither names an S3 key", () => {
    for (const file of ["ExpenseDocumentModal.tsx", "PoApprovalModal.tsx"]) {
      const view = client("features", "purchaseorders", file);
      expect(view).toContain("attachmentTokens: attachedFiles.map((f) => f.token)");
      /* A dialog with unsaved uploads warns on close, like one with a typed 제목. */
      expect(view).toContain("attachedFiles.length > 0");
      expect(code(view)).not.toContain("objectKey");
    }
  });

  test("the two screens share ONE set of limits, and they match the server's", () => {
    /*
     * The limits are a consequence of the 29-second request, not a policy, so they cannot drift:
     * a dialog that allowed ten files would let somebody pick nine and be refused by the server
     * after uploading all nine to S3.
     */
    const limits = client("features", "purchaseorders", "documentUploads.ts");
    expect(limits).toContain("export const MAX_DOCUMENT_FILE_BYTES = 10 * 1024 * 1024");
    expect(limits).toContain("export const MAX_DOCUMENT_FILES = 5");

    const server = lambda("neotms", "attachments", "NeotmsAttachmentManager.ts");
    expect(server).toContain("export const MAX_DOCUMENT_UPLOAD_BYTES = 10 * 1024 * 1024");
    expect(server).toContain("export const MAX_DOCUMENT_ATTACHMENTS = 5");

    /* Neither dialog carries its own copy of the numbers. */
    for (const file of ["ExpenseDocumentModal.tsx", "PoApprovalModal.tsx"]) {
      expect(code(client("features", "purchaseorders", file))).not.toMatch(/10 \* 1024 \* 1024/);
    }
  });

  test("품의 기안's dropzone no longer promises that somebody will attach the file by hand", () => {
    /*
     * Before this feature the dropzone took a file, wrote its NAME into the 붙임 list and told the
     * submitter "실제 파일은 제출한 뒤 하이웍스에서 붙여 주세요". The document then said it had an
     * attachment that was not there until somebody remembered. That sentence has to be gone, and
     * the files have to be uploaded where they are dropped.
     */
    const view = client("features", "purchaseorders", "PoApprovalModal.tsx");
    expect(view).not.toContain("실제 파일은 제출한 뒤 하이웍스에서 붙여 주세요");
    expect(view).toContain("useDocumentUploads");
    /*
     * And the 붙임 LINE is written only for a file that actually went up - never before the upload,
     * which would leave "- 견적서.pdf" in a document whose upload failed.
     */
    const add = /const add = async \(picked[\s\S]*?\n  \}/.exec(view)?.[0] ?? "";
    expect(add).toBeTruthy();
    expect(add.indexOf("await pick(")).toBeLessThan(add.indexOf("onLines("));
  });
});
