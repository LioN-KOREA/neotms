// SPDX-License-Identifier: MIT
//
// 청구 요청 (팀장님 2026-12-04, db/027_billing_request.sql).
//
// 영업담당이 프로젝트 상세(또는 영업 시트 청구 칸)의 [청구] 로 경영지원부에 발행·정산을 요청한다.
//   * 요청할 수 있는 사람: 영업담당 역할(SALES_MGR) 과 시스템관리자 (역할 또는 슈퍼유저 속성).
//   * 목록·처리: 경영지원부 소속(HR_MANAGEMENT 속성) 과 시스템관리자 — 결제 > 청구요청.
//   * 요청하면 경영지원부 사람들에게 앱 알림, 그리고 (고르면) 요청한 사람의 하이웍스 계정으로 메일.
//   * 처리 단계:  요청 → [발행 완료] → 발행 → [입금 확인] → 입금     카드결제: 요청 → [결제 완료] → 입금
//                요청 → [반려] → 반려 (요청한 사람에게 알림)          [되돌리기] 로 한 단계 뒤로.
//     발행·입금은 프로젝트 청구·정산 탭의 줄(project_billing, request_id)로 남는다 — 청구상태·정산상태가 거기서 나온다.
//   * 금액은 공급가(원화). 청구할 수 있는 금액 = 매출액 − 선결제 소진액 − 이미 한 요청(반려 제외).

import * as v from "valibot";
import { pgExecute, pgQuery, pgTransaction, type SqlOps } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import { NEOTMS_PERMISSION_BILLING_REQUEST_READ, NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS, NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST, NEOTMS_PERMISSION_SETTLEMENT_READ, NEOTMS_USER_ATTRIBUTE_SUPERUSER } from "../../auth/NeotmsAuthorities.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { DateSchema, MoneySchema } from "../neotms.schemas.js";
import { type HiworksAttachmentSource, hiworksLogin, hiworksSendEmail } from "../hiworks/HiworksClient.js";
import { getS3ObjectAsStream } from "../../../../common/layers/nodejs/utils/S3Utils.js";
import { resolveHiworksCredentials } from "../hiworks/NeotmsHiworksManager.js";
import { NeotmsEnv } from "../../env/NeotmsEnv.js";
import {
  BillingRequestFilter,
  BillingRequestListOps,
  BillingRequestRow,
  FinanceStaffOps,
  LineDelete,
  LineInsert,
  NoticeOps,
  ProjectLockOps,
  RequestGetOps,
  RequestInsertOps,
  RequestIssueOps,
  RequestLockOps,
  RequestNoteOps,
  RequestPayCardOps,
  RequestPayTransferOps,
  RequestRejectOps,
  RequestUndoIssueOps,
  RequestUndoPayCardOps,
  RequestUndoPayTransferOps,
  RequestUndoRejectOps,
  SyncOps,
} from "./NeotmsBillingRequest.dbops.js";

export const REQUEST_METHODS = ["세금계산서", "나라빌", "현금영수증", "카드결제"] as const;
export const REQUEST_STATES = ["요청", "발행", "입금", "반려"] as const;
const SYSADMIN_ROLE = "NEOTMS_SYSADMIN";

type Who = Pick<NeotmsCaller, "roleCode" | "attributes" | "isSuperuser"> & Partial<Pick<NeotmsCaller, "permissions">>;
export const isAdmin = (who: Who): boolean =>
  who.roleCode === SYSADMIN_ROLE || who.isSuperuser || who.attributes.has(NEOTMS_USER_ATTRIBUTE_SUPERUSER);
/** [청구 요청] 버튼 — 업무 > 프로젝트 세부 권한 '청구 요청'과 시스템관리자 (팀장님 2026-12-17, db/050 — 예전: 영업담당·L10N 역할). */
export const mayRequestBilling = (who: Who): boolean => isAdmin(who) || (who.permissions?.has(NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST) ?? false);
/** 인보이스 확인·제출의 지급 처리 — 세부 권한 '제출된 인보이스 처리'와 시스템관리자 (팀장님 2026-12-17, db/050 — 예전: 경영지원부 속성). */
export const mayProcessBilling = (who: Who): boolean => isAdmin(who) || (who.permissions?.has(NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS) ?? false);
/**
 * 결제 > 청구 요청 화면·처리, 결제 > 정산 확인 화면·일괄 등록 — 역할 권한으로 (팀장님 2026-12-10, db/039).
 * 예전에는 경영지원부 속성(mayProcessBilling)이었다. db/039 가 그 사람들의 역할에 권한을 미리 넣었다.
 * (인보이스 확인·제출의 경영지원부 칸은 여전히 mayProcessBilling.)
 */
export const mayHandleBillingRequests = (who: NeotmsCaller): boolean => isAdmin(who) || who.permissions.has(NEOTMS_PERMISSION_BILLING_REQUEST_READ);
export const mayHandleSettlements = (who: NeotmsCaller): boolean => isAdmin(who) || who.permissions.has(NEOTMS_PERMISSION_SETTLEMENT_READ);

const FORBIDDEN_REQUEST: ResponseData<string> = { status: 403, body: "청구 요청 권한이 없습니다. 시스템관리자에게 역할 관리에서 업무 > 프로젝트 > 청구 요청 권한을 받아 주세요." };

const FORBIDDEN_PROCESS: ResponseData<string> = { status: 403, body: "청구 요청 권한이 없습니다. 시스템관리자에게 역할 관리에서 권한을 받아 주세요." };

const MailList = (max: number) =>
  v.pipe(v.array(v.pipe(v.string(), v.trim(), v.email("메일 주소가 올바르지 않습니다."), v.maxLength(300))), v.maxLength(max));
const optText = (max: number) => v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(max))));

export const BillingRequestActionSchema = v.variant("action", [
  v.object({ action: v.literal("issue"), day: DateSchema, issueNo: optText(200), note: optText(2000) }),
  v.object({ action: v.literal("card"), day: DateSchema, note: optText(2000) }),
  v.object({ action: v.literal("paid"), day: DateSchema, amount: MoneySchema, note: optText(2000) }),
  v.object({ action: v.literal("reject"), reason: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(2000)) }),
  v.object({ action: v.literal("undo") }),
  v.object({ action: v.literal("note"), note: optText(2000) }),
]);
export type BillingRequestAction = v.InferOutput<typeof BillingRequestActionSchema>;

/** 주소의 조건 → 거르기. 이상한 값은 버린다. */
export function readRequestFilter(query: Record<string, string | undefined>): BillingRequestFilter {
  const day = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const states = (query["state"] ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter((x): x is string => (REQUEST_STATES as readonly string[]).includes(x));
  const method = query["method"] && (REQUEST_METHODS as readonly string[]).includes(query["method"]) ? query["method"] : null;
  return { states, from: day(query["from"]), to: day(query["to"]), method, q: (query["q"] ?? "").trim().slice(0, 100) };
}

const won = (n: number | string) => `${Number(n).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}원`;
const round2 = (n: number) => Math.round(n * 100) / 100;
const dueWord = (method: string) => (method === "카드결제" ? "결제요청일" : "발행요청일");
const esc = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 경영지원부에 보내는 요청 메일. */
export function composeBillingRequestMail(r: BillingRequestRow, requester: string, appUrl: string): { subject: string; html: string } {
  const total = Number(r.amount) + Number(r.vat);
  const subject = `[청구 요청] ${r.prjCode ?? ""} ${r.customerName ?? ""} — ${r.method} ${won(r.amount)}`.trim();
  const rows: [string, string][] = [
    ["프로젝트", `${r.prjCode ?? ""} ${r.prjName ?? ""}`],
    ["업체", r.customerName ?? "-"],
    ["고객 담당자", [r.contactName, r.contactEmail, r.contactTel].filter(Boolean).join(" · ") || "-"],
    ["청구 방식", r.method],
    ["청구액(공급가)", won(r.amount)],
    ["부가세", won(r.vat)],
    ["합계", won(total)],
    [dueWord(r.method), r.dueDay ?? "지정 안 함"],
    ["메모", r.memo ?? "-"],
    ["요청자", requester],
  ];
  const table = rows
    .map(([k, val]) => `<tr><th style="text-align:left;padding:4px 10px;background:#f6f6f6;border:1px solid #ddd;white-space:nowrap">${esc(k)}</th><td style="padding:4px 10px;border:1px solid #ddd">${esc(val).replace(/\n/g, "<br>")}</td></tr>`)
    .join("");
  const link = appUrl ? `<p><a href="${esc(appUrl)}/payment/billing-requests">결제 &gt; 청구요청에서 처리하기</a></p>` : "";
  const html = `<div style="font-family:'맑은 고딕',sans-serif;font-size:13px"><p>경영지원부 담당자님, 아래 프로젝트의 청구를 요청드립니다.</p><table style="border-collapse:collapse">${table}</table>${link}</div>`;
  return { subject, html };
}

/* -------------------------------------------------------------------------- */

/**
 * 청구 요청 메일 첨부 (팀장님 2026-12-17) — S3 에 이미 올라간 파일을 하이웍스 메일에 붙인다.
 * 키는 `billing/<프로젝트 id>/` 아래만, 없는 파일은 건너뛴다. 순수 필터는 `ownMailFiles` (시험용).
 */
export function ownMailFiles(projectId: string, files: readonly { key: string; name: string }[]): { key: string; name: string }[] {
  const prefix = `billing/${projectId}/`;
  return files.filter((f) => f.key.startsWith(prefix) && !f.key.includes(".."));
}

async function mailAttachments(projectId: string, files: readonly { key: string; name: string }[]): Promise<HiworksAttachmentSource[]> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  const out: HiworksAttachmentSource[] = [];
  if (!bucket) return out;
  for (const f of ownMailFiles(projectId, files)) {
    const head = await getS3ObjectAsStream(bucket, f.key);
    if (!head.success) {
      // 404 면 조용히 건너뛴다 — 올리다 만 파일이거나 이미 보낸 파일이고, 메일은 나머지 첨부로 보낸다.
      // 그 밖의 오류는 건너뛰더라도 흔적을 남긴다: 저장소가 잠깐 죽은 탓에 첨부가 빠진 메일이 나가도
      // 받는 사람도 보낸 사람도 알 수 없기 때문이다.
      if (head.status !== 404) {
        console.error(`[neotms] billing mail attachment head failed : S3 ${String(head.status)} ${head.message}`);
      }
      continue;
    }
    // 크기를 알려고 연 몸통은 닫고, 실제 첨부 때 다시 연다 (HiworksAttachmentSource.open 은 늦게 연다).
    head.data.body.destroy();
    out.push({
      fileName: f.name,
      contentType: head.data.contentType,
      size: head.data.size,
      open: async () => {
        const again = await getS3ObjectAsStream(bucket, f.key);
        if (!again.success) {
          throw new Error(`billing mail attachment vanished (S3 ${String(again.status)}: ${again.message})`);
        }
        return again.data.body;
      },
    });
  }
  return out;
}

export type BillingRequestCreated ={ request: BillingRequestRow; mail: { sent: boolean; recipients: string[]; error?: string } | null };

export async function createBillingRequest(
  caller: NeotmsCaller,
  projectId: string,
  input: BillingRequestCreate,
  ctx: WriteContext,
): Promise<ResponseData<BillingRequestCreated | string>> {
  if (!mayRequestBilling(caller)) return FORBIDDEN_REQUEST;
  const amount = Number(input.amount);
  if (!(amount > 0)) return badRequest("청구액을 0 보다 크게 적어 주세요.");
  return runDb("create billing request", async () => {
    type Made = { error: string } | { id: string; finance: { id: string; email: string | null }[] } | null;
    const made = await pgTransaction(async (client): Promise<Made> => {
      const p = (await pgQuery(ProjectLockOps(projectId), client)).data;
      if (!p) return null;
      const left = round2(p.due - p.requested);
      if (amount > left + 0.001) return { error: `청구할 수 있는 금액은 최대 ${won(Math.max(0, left))} 입니다 (이미 요청한 금액 ${won(p.requested)}).` };
      const id = (await pgQuery(RequestInsertOps(projectId, input, caller), client)).data;
      if (!id) return null;
      const fin = (await pgQuery(FinanceStaffOps(caller.staffId), client)).data;
      const message = `${p.prjCode} ${p.customer} — ${input.method} ${won(amount)}${input.dueDay ? ` (${dueWord(input.method)} ${input.dueDay})` : ""}`;
      for (const f of fin) await pgExecute(NoticeOps(f.id, "billing_request", projectId, message, caller.name || caller.mgrId), client);
      return { id, finance: fin };
    });
    if (!made) return notFound("project");
    if ("error" in made) return badRequest(made.error);
    const request = (await pgQuery(RequestGetOps(made.id))).data;
    if (!request) return notFound("billing request");

    // 메일은 요청을 막지 않는다 — 실패하면 요청은 그대로 두고 이유를 돌려준다.
    let mail: BillingRequestCreated["mail"] = null;
    if (input.sendMail !== false) {
      const chosen = input.recipients ?? [];
      const recipients = chosen.length > 0
        ? [...new Set(chosen)]
        : [...new Set(made.finance.map((f) => (f.email ?? "").trim()).filter((e) => /^[^\s@]+@[^\s@]+$/.test(e)))];
      if (recipients.length === 0) {
        mail = { sent: false, recipients, error: "메일 주소가 등록된 경영지원부 직원이 없어 메일은 보내지 않았습니다." };
      } else {
        const credentials = await resolveHiworksCredentials(caller, input);
        if (!credentials.ok) {
          mail = { sent: false, recipients, error: typeof credentials.response.body === "string" ? credentials.response.body : "하이웍스 계정을 확인해 주세요." };
        } else {
          const signedIn = await hiworksLogin(credentials.credentials.id, credentials.credentials.password);
          if (!signedIn.result) {
            mail = { sent: false, recipients, error: "하이웍스 로그인에 실패해 메일은 보내지 않았습니다 (요청은 만들어졌습니다)." };
          } else {
            const fallback = composeBillingRequestMail(request, caller.name || caller.mgrId, NeotmsEnv.NEOTMS_PUBLIC_BASE_URL.replace(/\/+$/, ""));
            const m = input.mailHtml?.trim() ? { subject: input.mailSubject || fallback.subject, html: input.mailHtml } : fallback;
            // 첨부 — 이 프로젝트 폴더(billing/<id>/) 의 파일만 (다른 프로젝트 키를 끼워 넣지 못하게).
            const files = await mailAttachments(projectId, input.files ?? []);
            // hiworksSendEmail 인자 순서는 (받는 사람, 숨은 참조, 참조).
            const sent = await hiworksSendEmail(signedIn.result, recipients, input.bcc ?? [], input.cc ?? [], m.subject, m.html, files);
            mail = sent.status === 200 ? { sent: true, recipients } : { sent: false, recipients, error: `하이웍스가 발송을 거절했습니다 (HTTP ${String(sent.status)}).` };
          }
        }
      }
    }
    return ok({ request, mail });
  });
}

export async function listBillingRequests(caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: BillingRequestRow[] } | string>> {
  if (!mayHandleBillingRequests(caller)) return FORBIDDEN_PROCESS;
  const filter = readRequestFilter(request.queryParams ?? {});
  return runDb("list billing requests", async () => ok({ items: (await pgQuery(BillingRequestListOps(filter))).data }));
}

/** 처리 단계에서 옮겨 갈 수 있는지 — 순수 함수 (시험용). 되면 다음 상태, 안 되면 이유. */
export function nextState(state: string, method: string, action: BillingRequestAction["action"]): { to: string } | { error: string } {
  const card = method === "카드결제";
  switch (action) {
    case "issue":
      return state === "요청" && !card ? { to: "발행" } : { error: card ? "카드결제는 [결제 완료] 로 처리합니다." : "요청 상태에서만 발행할 수 있습니다." };
    case "card":
      return state === "요청" && card ? { to: "입금" } : { error: "카드결제 요청만 [결제 완료] 할 수 있습니다." };
    case "paid":
      return state === "발행" ? { to: "입금" } : { error: "발행된 요청만 입금 확인할 수 있습니다." };
    case "reject":
      return state === "요청" ? { to: "반려" } : { error: "요청 상태에서만 반려할 수 있습니다." };
    case "undo":
      if (state === "발행" || state === "반려") return { to: "요청" };
      if (state === "입금") return { to: card ? "요청" : "발행" };
      return { error: "되돌릴 단계가 없습니다." };
    case "note":
      return { to: state };
  }
}

export async function actOnBillingRequest(
  caller: NeotmsCaller,
  id: string,
  input: BillingRequestAction,
  ctx: WriteContext,
): Promise<ResponseData<BillingRequestRow | string>> {
  if (!mayHandleBillingRequests(caller)) return FORBIDDEN_PROCESS;
  const who = caller.name || caller.mgrId;
  return runDb("billing request action", async () => {
    const done = await pgTransaction(async (client) => {
      const r = (await pgQuery(RequestLockOps(id), client)).data;
      if (!r) return null;
      const next = nextState(r.state, r.method, input.action);
      if ("error" in next) return next;
      const run = (ops: SqlOps<null>) => pgExecute(ops, client);
      switch (input.action) {
        case "issue":
          await run(RequestIssueOps(id, input.day, input.issueNo || null, who, input.note || null));
          await run(LineInsert(r.projectId, id, "bill", r.method, input.day, r.amount, ctx.actor));
          break;
        case "card":
          await run(RequestPayCardOps(id, input.day, who, input.note || null));
          await run(LineInsert(r.projectId, id, "settle", "카드결제", input.day, r.amount, ctx.actor));
          break;
        case "paid":
          await run(RequestPayTransferOps(id, input.day, input.amount, who, input.note || null));
          await run(LineInsert(r.projectId, id, "settle", "계좌송금", input.day, input.amount, ctx.actor));
          break;
        case "reject":
          await run(RequestRejectOps(id, input.reason, who));
          break;
        case "undo":
          if (r.state === "발행") {
            await run(LineDelete(id, "bill"));
            await run(RequestUndoIssueOps(id));
          } else if (r.state === "입금") {
            await run(LineDelete(id, "settle"));
            await run(r.method === "카드결제" ? RequestUndoPayCardOps(id) : RequestUndoPayTransferOps(id));
          } else {
            await run(RequestUndoRejectOps(id));
          }
          break;
        case "note":
          await run(RequestNoteOps(id, input.note || null));
          break;
      }
      await pgQuery(SyncOps(r.projectId, ctx.actor), client);
      // 요청한 영업담당에게 알림 — 발행·결제 완료, 반려.
      if (r.requestedBy && r.requestedBy !== caller.staffId) {
        const label = `${r.prjCode} ${r.method} ${won(r.amount)}`;
        if (input.action === "issue" || input.action === "card") {
          await run(NoticeOps(r.requestedBy, "billing_issued", r.projectId, `${label} — ${input.action === "card" ? "결제 완료" : "발행 완료"} (${input.day})`, who));
        } else if (input.action === "reject") {
          await run(NoticeOps(r.requestedBy, "billing_reject", r.projectId, `${label} — 반려: ${input.reason}`, who));
        }
      }
      return { ok: true as const };
    });
    if (!done) return notFound("billing request");
    if ("error" in done) return badRequest(done.error);
    const row = (await pgQuery(RequestGetOps(id))).data;
    return row ? ok(row) : notFound("billing request");
  });
}

export const BillingRequestCreateSchema = v.object({
  method: v.picklist(REQUEST_METHODS),
  amount: MoneySchema,
  dueDay: v.optional(v.nullable(DateSchema)),
  memo: optText(2000),
  /** 하이웍스 메일도 보낼지 (기본 보냄). */
  sendMail: v.optional(v.boolean()),
  hiworksId: v.optional(v.string()),
  hiworksPassword: v.optional(v.string()),
  /** 화면에서 만든(미리보기에서 고친) 메일 제목·본문 — 있으면 그대로 보낸다 (팀장님 2026-12-07). */
  mailSubject: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(500))),
  mailHtml: v.optional(v.pipe(v.string(), v.maxLength(500_000))),
  /** 받는 사람·참조·숨은 참조 (팀장님 2026-12-07, 창 기본 biz@lion-korea.com). 받는 사람이 비면 예전처럼 경영지원부 직원 메일. */
  recipients: v.optional(MailList(20), []),
  cc: v.optional(MailList(30), []),
  bcc: v.optional(MailList(30), []),
  /** 영세율 청구 (팀장님 2026-12-17, db/049) — 금액은 공급가로 저장하고 세액을 붙이지 않는다. */
  vatZero: v.optional(v.boolean()),
  /** 메일 첨부 (팀장님 2026-12-17) — billing/<프로젝트 id>/ 아래 S3 키만 받는다 (프로젝트 청구 업로드와 같은 길). */
  files: v.optional(v.pipe(v.array(v.object({ key: v.pipe(v.string(), v.startsWith("billing/"), v.maxLength(600)), name: v.pipe(v.string(), v.maxLength(300)) })), v.maxLength(10)), []),
});

export type BillingRequestCreate = v.InferOutput<typeof BillingRequestCreateSchema>;
