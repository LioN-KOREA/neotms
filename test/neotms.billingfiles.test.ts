// 카드결제 정산 첨부 (팀장님 2026-12-07, db/030) · 인계 메일 서명.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ownFiles } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsProjectBilling.dbops";
import { isProjectBillingKey } from "../lambdas/neotms/nodejs/neotms/projects/NeotmsBillingFiles";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("billing attachments (db/030)", () => {
  test("ownFiles keeps only this project's keys", () => {
    const files = [
      { key: "billing/12/abc/영수증.pdf", name: "영수증.pdf", type: "application/pdf", size: 10 },
      { key: "billing/13/abc/x.pdf", name: "x.pdf" },
      { key: "billing/12/../13/x.pdf", name: "y.pdf" },
      { key: "invoice/2026-12/x.pdf", name: "z.pdf" },
    ];
    expect(ownFiles("12", files)).toEqual([{ key: "billing/12/abc/영수증.pdf", name: "영수증.pdf", type: "application/pdf", size: 10 }]);
    expect(ownFiles("12", undefined)).toEqual([]);
  });

  test("isProjectBillingKey", () => {
    expect(isProjectBillingKey("12", "billing/12/t/a.pdf")).toBe(true);
    expect(isProjectBillingKey("12", "billing/123/t/a.pdf")).toBe(false);
    expect(isProjectBillingKey("12", "billing/12/../5/a.pdf")).toBe(false);
  });

  test("routes, DB file and no card mail", () => {
    const h = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    expect(h).toContain("/:id/billing/uploads");
    expect(h).toContain("/:id/billing/file");
    expect(h).not.toContain("card-mail");
    expect(read("db/001_schemas.sql")).toMatch(/CREATE TABLE project_billing \([\s\S]*?files\s+jsonb NOT NULL DEFAULT '\[\]'::jsonb/);
    const tab = read("frontend/src/features/projects/ProjectBillingTab.tsx");
    expect(tab).toContain("CardFilesDrop");
    expect(tab).not.toContain("확인·메일송부");
  });

  test("handover mails carry the signature", () => {
    expect(read("lambdas/neotms/nodejs/neotms/handover/NeotmsHandoverManager.ts")).toContain('withSignature(');
    expect(read("lambdas/neotms/nodejs/neotms/handover/NeotmsJobHandover.ts")).toContain('withSignature(');
    expect(read("frontend/src/features/projects/JobHandoverFlow.tsx")).toContain("signatureHtml: mySignature.html");
    expect(read("frontend/src/features/projects/HandoverMailModal.tsx")).toContain("signatureHtml: mySignature.html");
  });
});

describe("job handover mail (2026-12-07)", () => {
  test("no intro line, picked colour #92D050, bcc folded", () => {
    const m = read("lambdas/neotms/nodejs/neotms/handover/NeotmsHandoverMail.ts");
    expect(m).not.toContain("아래와 같이 인계합니다.");
    expect(m).toContain("background:#92D050");
    expect(read("lambdas/neotms/nodejs/neotms/handover/NeotmsJobHandover.ts")).toContain("hiworksSendEmail(login, recipients, input.bcc ?? [], input.cc,");
    const f = read("frontend/src/features/projects/JobHandoverFlow.tsx");
    expect(f).toContain('htmlFor="ho-bcc"');
    expect(f).toContain("bcc: withMail ? bcc.map((c) => c.email) : [],");
  });
});
