// SPDX-License-Identifier: MIT
//
// 인보이스 확인·제출 (팀장님 2026-12-07, db/029_invoice_submission.sql).
//
// 업무 > 인보이스 확인·제출 — PM 이 벤더 인보이스를 올린다. PO 번호·금액 읽기(PDF·엑셀·OCR)는 브라우저가 하고,
// 여기는 그 결과로 PO 를 찾고(match), 원본 파일을 S3(invoice/ 아래, 만료 없음)에 두고, 확인·제출·지급을 기록한다.
//
//   작성중 ──(모든 줄 확인)── [제출] / [제출·메일송부] ──▶ 제출 ──▶ 지급완료 | 일부지급 | 지급보류      (경영지원부)
//      ▲                                                     │
//      └────────────── [취소] 사유와 함께 돌려보냄 ───────────┘
//
//   줄 확인: 올린 사람은 모든 줄을 [확인] 할 수 있다. 다른 PM 의 PO 는 [확인요청] 으로 그 PM 에게 보낼 수 있고,
//            그 PM 은 자기 '확인요청' 칸에서 [확인] 한다.
//   경영지원부 = 세부 권한 '제출된 인보이스 처리' 를 가진 사람 (mayProcessBilling, db/050 — 예전: 경영지원부 속성)과 시스템관리자.
//   PO 의 지급 상태(po_money_state)는 여기서 바꾸지 않는다 — 지급 기록은 이 표에 남는다.

import { randomBytes } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import * as v from "valibot";
import { param, pgExecute, pgQuery, pgTransaction, readBool, readId, readMoney, readText, type SqlOps, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { openS3ObjectStream } from "../../../../common/layers/nodejs/utils/NeotmsS3Objects.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import { NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT } from "../../../../common/layers/nodejs/auth/NeotmsAuthorities.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import { DateSchema } from "../neotms.schemas.js";
import { hiworksLogin, hiworksSendEmail, type HiworksAttachmentSource } from "../hiworks/HiworksClient.js";
import { resolveHiworksCredentials } from "../hiworks/NeotmsHiworksManager.js";
import { mayProcessBilling } from "../projects/NeotmsBillingRequest.js";
import { NeotmsEnv } from "../../../../common/layers/nodejs/env/NeotmsEnv.js";

export const SUBMISSION_STATES = ["작성중", "제출", "지급완료", "일부지급", "지급보류"] as const;
const FINANCE_STATES = ["제출", "지급완료", "일부지급", "지급보류"];
const MAX_FILE_BYTES = 30 * 1024 * 1024;
const MAX_LINES = 200;

/* -------------------------------------------------------------------------- */
/* 스키마                                                                      */
/* -------------------------------------------------------------------------- */

/** 인보이스 금액 — 소수 셋째 자리까지 (예: $1,383.291). */
const AmountSchema = v.pipe(
  v.union([v.string(), v.number()]),
  v.transform(String),
  v.regex(/^-?\d{1,15}(\.\d{1,3})?$/, "금액은 소수 셋째 자리까지 적을 수 있습니다."),
);
const optText = (max: number) => v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(max))));
const MailList = (max: number) =>
  v.pipe(v.array(v.pipe(v.string(), v.trim(), v.email("메일 주소가 올바르지 않습니다."), v.maxLength(300))), v.maxLength(max));
const CodeSchema = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40));

export const InvoiceMatchSchema = v.object({ codes: v.pipe(v.array(CodeSchema), v.maxLength(MAX_LINES)) });
export type InvoiceMatch = v.InferOutput<typeof InvoiceMatchSchema>;

export const InvoiceUploadSchema = v.object({
  fileName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  contentType: v.pipe(v.string(), v.trim(), v.maxLength(200)),
  sizeBytes: v.pipe(v.number(), v.integer(), v.minValue(1)),
});
export type InvoiceUpload = v.InferOutput<typeof InvoiceUploadSchema>;

export const InvoiceSubmissionCreateSchema = v.object({
  fileKey: v.pipe(v.string(), v.startsWith("invoice/"), v.maxLength(600)),
  fileName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  fileType: optText(200),
  fileSize: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0)))),
  vendorName: optText(300),
  currency: optText(20),
  total: v.optional(v.nullable(AmountSchema)),
  lines: v.pipe(
    v.array(v.object({ rawCode: optText(80), poId: v.pipe(v.string(), v.regex(/^\d{1,18}$/)), amount: v.optional(v.nullable(AmountSchema)) })),
    v.minLength(1, "PO 를 하나 이상 넣어 주세요."),
    v.maxLength(MAX_LINES),
  ),
});
export type InvoiceSubmissionCreate = v.InferOutput<typeof InvoiceSubmissionCreateSchema>;

const LineId = v.pipe(v.string(), v.regex(/^\d{1,18}$/));
export const InvoiceSubmissionActionSchema = v.variant("action", [
  v.object({ action: v.literal("confirm"), lineId: LineId }),
  v.object({ action: v.literal("unconfirm"), lineId: LineId }),
  v.object({ action: v.literal("request"), lineId: LineId }),
  v.object({ action: v.literal("removeLine"), lineId: LineId }),
  v.object({ action: v.literal("updateLine"), lineId: LineId, amount: v.nullable(AmountSchema) }),
  v.object({ action: v.literal("addLine"), code: CodeSchema, amount: v.optional(v.nullable(AmountSchema)) }),
  v.object({ action: v.literal("edit"), vendorName: optText(300), currency: optText(20), total: v.optional(v.nullable(AmountSchema)) }),
  v.object({
    action: v.literal("submit"),
    sendMail: v.optional(v.boolean()),
    hiworksId: v.optional(v.string()),
    hiworksPassword: v.optional(v.string()),
    mailSubject: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(500))),
    mailHtml: v.optional(v.pipe(v.string(), v.maxLength(500_000))),
    recipients: v.optional(MailList(20), []),
    cc: v.optional(MailList(30), []),
    bcc: v.optional(MailList(30), []),
  }),
  v.object({ action: v.literal("discard") }),
  // 경영지원부
  v.object({ action: v.literal("pay"), day: DateSchema, note: optText(2000) }),
  v.object({ action: v.literal("partial"), day: DateSchema, amount: AmountSchema, note: optText(2000) }),
  v.object({ action: v.literal("hold"), note: optText(2000) }),
  v.object({ action: v.literal("return"), reason: v.pipe(v.string(), v.trim(), v.minLength(1, "사유를 적어 주세요."), v.maxLength(2000)) }),
  v.object({ action: v.literal("reopen") }),
]);
export type InvoiceSubmissionAction = v.InferOutput<typeof InvoiceSubmissionActionSchema>;

/* -------------------------------------------------------------------------- */
/* 행                                                                          */
/* -------------------------------------------------------------------------- */

export type InvoicePoMatch = {
  code: string;
  poId: string;
  poCode: string;
  poName: string | null;
  translatorName: string | null;
  pmId: string | null;
  pmName: string | null;
  poAmount: string | null;
  poTaxSum: string | null;
  currency: string | null;
  prjCode: string | null;
  /** 이미 연결된 번역가 인보이스 코드 (결제 > 번역가 인보이스). */
  invCode: string | null;
  /** 이 PO 가 이미 들어 있는 다른 인보이스 제출 (작성중·제출…) — 중복 청구 경고. */
  otherSubmissionId: string | null;
  otherSubmissionBy: string | null;
};

export type InvoiceLineRow = {
  id: string;
  sort: number;
  rawCode: string | null;
  amount: string | null;
  confirmState: string;
  confirmedName: string | null;
  confirmedAt: string | null;
  requestedTo: string | null;
  requestedName: string | null;
  requestedAt: string | null;
  poId: string;
  poCode: string;
  poName: string | null;
  translatorName: string | null;
  pmId: string | null;
  pmName: string | null;
  poAmount: string | null;
  poTaxSum: string | null;
  poCurrency: string | null;
  prjCode: string | null;
  /** 같은 PO 가 들어 있는 다른 (지우지 않은) 인보이스 제출. */
  otherSubmissionId: string | null;
};

export type InvoiceSubmissionRow = {
  id: string;
  state: string;
  vendorName: string | null;
  currency: string | null;
  total: string | null;
  fileName: string;
  fileType: string | null;
  fileSize: string | null;
  submittedBy: string;
  submittedName: string | null;
  submittedAt: string | null;
  createdAt: string | null;
  mailSent: boolean;
  paidDay: string | null;
  paidAmount: string | null;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  returnReason: string | null;
  returnedBy: string | null;
  returnedAt: string | null;
  lines: InvoiceLineRow[];
};

const kst = (col: string) => `to_char(${col} AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')`;

const LINE_JSON = `
  COALESCE((
    SELECT json_agg(json_build_object(
             'id', l.id::text, 'sort', l.sort, 'rawCode', l.raw_code, 'amount', l.amount::text,
             'confirmState', l.confirm_state, 'confirmedName', l.confirmed_name, 'confirmedAt', ${kst("l.confirmed_at")},
             'requestedTo', l.requested_to::text, 'requestedName', l.requested_name, 'requestedAt', ${kst("l.requested_at")},
             'poId', po.id::text, 'poCode', po.po_code, 'poName', po.po_name, 'translatorName', po.po_tran_name,
             'pmId', po.po_pm_id::text, 'pmName', po.po_pm_name, 'poAmount', po.po_price_sum::text, 'poTaxSum', po.po_tax_sum::text,
             'poCurrency', po.po_coin_code, 'prjCode', p.prj_code,
             'otherSubmissionId', (SELECT min(o.submission_id)::text FROM invoice_submission_line o
                                     JOIN invoice_submission os ON os.id = o.submission_id AND os.deleted = false
                                    WHERE o.po_id = l.po_id AND o.submission_id <> l.submission_id))
           ORDER BY l.sort, l.id)
      FROM invoice_submission_line l
      JOIN purchase_order po ON po.id = l.po_id
      LEFT JOIN project p ON p.id = po.project_id
     WHERE l.submission_id = s.id), '[]'::json) AS lines`;

const ROW_SQL = `
  SELECT s.id, s.state, s.vendor_name, s.currency, s.total, s.file_name, s.file_type, s.file_size,
         s.submitted_by, s.submitted_name, ${kst("s.submitted_at")} AS submitted_at, ${kst("s.created_at")} AS created_at,
         s.mail_sent, to_char(s.paid_day, 'YYYY-MM-DD') AS paid_day, s.paid_amount, s.decision_note, s.decided_by,
         ${kst("s.decided_at")} AS decided_at, s.return_reason, s.returned_by, ${kst("s.returned_at")} AS returned_at,
         ${LINE_JSON}
    FROM invoice_submission s
   WHERE s.deleted = false`;

const toRow = (r: SqlRow): InvoiceSubmissionRow => {
  const raw = r["lines"];
  const lines = (typeof raw === "string" ? (JSON.parse(raw) as InvoiceLineRow[]) : ((raw as InvoiceLineRow[] | null) ?? [])).map((l) => ({
    ...l,
    sort: Number(l.sort) || 0,
  }));
  return {
    id: readId(r, "id") ?? "",
    state: readText(r, "state") ?? "작성중",
    vendorName: readText(r, "vendor_name"),
    currency: readText(r, "currency"),
    total: readMoney(r, "total"),
    fileName: readText(r, "file_name") ?? "",
    fileType: readText(r, "file_type"),
    fileSize: readMoney(r, "file_size"),
    submittedBy: readId(r, "submitted_by") ?? "",
    submittedName: readText(r, "submitted_name"),
    submittedAt: readText(r, "submitted_at"),
    createdAt: readText(r, "created_at"),
    mailSent: readBool(r, "mail_sent") ?? false,
    paidDay: readText(r, "paid_day"),
    paidAmount: readMoney(r, "paid_amount"),
    decisionNote: readText(r, "decision_note"),
    decidedBy: readText(r, "decided_by"),
    decidedAt: readText(r, "decided_at"),
    returnReason: readText(r, "return_reason"),
    returnedBy: readText(r, "returned_by"),
    returnedAt: readText(r, "returned_at"),
    lines,
  };
};

const GetOps = (id: string): SqlOps<InvoiceSubmissionRow | null> => ({
  sql: `${ROW_SQL} AND s.id = :id`,
  parameters: [param("id", id, "id")],
  mapper: (rows) => (rows[0] ? toRow(rows[0]) : null),
});

/* -------------------------------------------------------------------------- */
/* PO 찾기                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * 읽은 번호 → 찾아볼 PO 코드들. 'LPO_141828' 은 그대로(대문자, 'LPO 141828'·'LPO-141828'·'LP0_141828' 도 맞춘다),
 * 숫자 6자리만이면 LPO_/WPO_/JPO_ 세 가지를 모두 찾는다.
 */
export function candidateCodes(code: string): string[] {
  const c = code.trim().toUpperCase();
  const pre = /^([LWJ])\s*P\s*[O0]\s*[_\-\s]?\s*(\d{6})$/.exec(c);
  if (pre) return [`${pre[1]}PO_${pre[2]}`];
  if (/^\d{6}$/.test(c)) return ["LPO_", "WPO_", "JPO_"].map((p) => p + c);
  return [];
}

const MatchOps = (codes: string[]): SqlOps<(InvoicePoMatch & { poCodeUpper: string })[]> => ({
  sql: `
    SELECT po.id, po.po_code, po.po_name, po.po_tran_name, po.po_pm_id, po.po_pm_name, po.po_price_sum, po.po_tax_sum,
           po.po_coin_code, po.inv_code, p.prj_code,
           (SELECT min(l.submission_id)::text FROM invoice_submission_line l
              JOIN invoice_submission s ON s.id = l.submission_id AND s.deleted = false WHERE l.po_id = po.id) AS other_id,
           (SELECT s.submitted_name FROM invoice_submission_line l
              JOIN invoice_submission s ON s.id = l.submission_id AND s.deleted = false WHERE l.po_id = po.id
             ORDER BY s.id LIMIT 1) AS other_by
      FROM purchase_order po
      LEFT JOIN project p ON p.id = po.project_id
     WHERE po.deleted = false AND upper(po.po_code) = ANY(:codes::text[])`,
  parameters: [param("codes", codes, "textArray")],
  mapper: (rows) =>
    rows.map((r) => ({
      code: "",
      poCodeUpper: (readText(r, "po_code") ?? "").toUpperCase(),
      poId: readId(r, "id") ?? "",
      poCode: readText(r, "po_code") ?? "",
      poName: readText(r, "po_name"),
      translatorName: readText(r, "po_tran_name"),
      pmId: readId(r, "po_pm_id"),
      pmName: readText(r, "po_pm_name"),
      poAmount: readMoney(r, "po_price_sum"),
      poTaxSum: readMoney(r, "po_tax_sum"),
      currency: readText(r, "po_coin_code"),
      prjCode: readText(r, "prj_code"),
      invCode: readText(r, "inv_code"),
      otherSubmissionId: readText(r, "other_id"),
      otherSubmissionBy: readText(r, "other_by"),
    })),
});

/**
 * 읽은 번호들로 PO 를 찾는다. 번호마다 맞는 PO 를 돌려준다 (숫자만인 번호는 여럿일 수 있다).
 * 다른 PM 의 PO 도 찾아야 하므로(확인요청) PO 범위를 걸지 않는다 — 대신 정확한 번호로만 찾는다.
 */
export async function matchInvoicePos(input: InvoiceMatch): Promise<ResponseData<{ items: InvoicePoMatch[] } | string>> {
  const wanted = new Map<string, string[]>();
  for (const code of input.codes) wanted.set(code, candidateCodes(code));
  const all = [...new Set([...wanted.values()].flat())];
  if (all.length === 0) return ok({ items: [] });
  return runDb("match invoice POs", async () => {
    const found = (await pgQuery(MatchOps(all))).data;
    const items: InvoicePoMatch[] = [];
    for (const [code, cands] of wanted) {
      for (const f of found) {
        if (!cands.includes(f.poCodeUpper)) continue;
        const { poCodeUpper: _u, ...rest } = f;
        items.push({ ...rest, code });
      }
    }
    return ok({ items });
  });
}

/* -------------------------------------------------------------------------- */
/* 파일                                                                        */
/* -------------------------------------------------------------------------- */

let s3Client: S3Client | null = null;
const s3 = (): S3Client => (s3Client ??= new S3Client({}));
const safeKeyPart = (fileName: string): string =>
  fileName
    .replace(/[\\/]/g, "_")
    .replace(/[^\p{L}\p{N}._-]/gu, "_")
    .slice(0, 120);

/** 원본 파일 올릴 주소 (브라우저가 바로 S3 에 PUT). 키는 invoice/ 아래 — 그 접두어에는 만료 규칙이 없다. */
export async function createInvoiceUpload(input: InvoiceUpload): Promise<ResponseData<{ uploadUrl: string; fileKey: string } | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) return { status: 500, body: "파일 저장소가 설정되어 있지 않습니다." };
  if (input.sizeBytes > MAX_FILE_BYTES) return badRequest("인보이스 파일은 30MB 까지 올릴 수 있습니다.");
  const month = new Date().toISOString().slice(0, 7);
  const fileKey = `invoice/${month}/${randomBytes(24).toString("base64url")}/${safeKeyPart(input.fileName)}`;
  const uploadUrl = await getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket, Key: fileKey, ContentType: input.contentType || "application/octet-stream" }), {
    expiresIn: 15 * 60,
  });
  return ok({ uploadUrl, fileKey });
}

const FileOps = (id: string): SqlOps<{ key: string; name: string; type: string | null; by: string } | null> => ({
  sql: `SELECT file_key, file_name, file_type, submitted_by FROM invoice_submission WHERE id = :id AND deleted = false`,
  parameters: [param("id", id, "id")],
  mapper: (rows) =>
    rows[0]
      ? { key: readText(rows[0], "file_key") ?? "", name: readText(rows[0], "file_name") ?? "", type: readText(rows[0], "file_type"), by: readId(rows[0], "submitted_by") ?? "" }
      : null,
});

/** 원본 파일 보기 — 1분짜리 주소. inline 으로 열어 PDF·이미지는 브라우저에서 바로 보인다. */
export async function invoiceFileUrl(caller: NeotmsCaller, id: string): Promise<ResponseData<{ url: string } | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) return { status: 500, body: "파일 저장소가 설정되어 있지 않습니다." };
  return runDb("invoice file", async () => {
    const f = (await pgQuery(FileOps(id))).data;
    if (!f) return notFound("invoice");
    const row = (await pgQuery(GetOps(id))).data;
    if (!row || !mayView(caller, row)) return { status: 403, body: "이 인보이스를 볼 수 없습니다." };
    const url = await getSignedUrl(
      s3(),
      new GetObjectCommand({
        Bucket: bucket,
        Key: f.key,
        ResponseContentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...(f.type ? { ResponseContentType: f.type } : {}),
      }),
      { expiresIn: 60 },
    );
    return ok({ url });
  });
}

/* -------------------------------------------------------------------------- */
/* 권한                                                                        */
/* -------------------------------------------------------------------------- */

type Who = Pick<NeotmsCaller, "staffId" | "roleCode" | "attributes" | "isSuperuser"> & Partial<Pick<NeotmsCaller, "permissions">>;
const isFinance = (who: Who): boolean => mayProcessBilling(who);
/** 볼 수 있는 사람: 올린 사람, 줄의 PO 담당 PM·확인요청 받은 사람, 경영지원부(제출된 것). */
export function mayView(who: Who, row: Pick<InvoiceSubmissionRow, "submittedBy" | "state" | "lines">): boolean {
  if (row.submittedBy === who.staffId) return true;
  if (row.lines.some((l) => l.pmId === who.staffId || l.requestedTo === who.staffId)) return true;
  return isFinance(who) && row.state !== "작성중";
}
/** 줄 [확인]: 올린 사람(모든 줄), 그 PO 의 PM, 확인요청 받은 사람. */
export function mayConfirmLine(who: Who, row: Pick<InvoiceSubmissionRow, "submittedBy">, line: Pick<InvoiceLineRow, "pmId" | "requestedTo">): boolean {
  return row.submittedBy === who.staffId || line.pmId === who.staffId || line.requestedTo === who.staffId;
}
/** [제출] 할 수 있는지 — 줄이 있고 모두 확인. 순수 함수 (시험용). */
export function readyToSubmit(lines: Pick<InvoiceLineRow, "confirmState">[]): boolean {
  return lines.length > 0 && lines.every((l) => l.confirmState === "확인");
}

/* -------------------------------------------------------------------------- */
/* 목록                                                                        */
/* -------------------------------------------------------------------------- */

export async function listInvoiceSubmissions(caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: InvoiceSubmissionRow[] } | string>> {
  const box = request.queryParams?.["box"] ?? "mine";
  const states = (request.queryParams?.["state"] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => (SUBMISSION_STATES as readonly string[]).includes(s));
  if (box === "finance" && !isFinance(caller)) return { status: 403, body: "제출된 인보이스는 '제출된 인보이스 처리' 권한이 있는 사람과 시스템관리자만 볼 수 있습니다." };
  const where =
    box === "finance"
      ? `AND s.state = ANY(:fin::text[]) AND (cardinality(:states::text[]) = 0 OR s.state = ANY(:states::text[]))`
      : box === "requested"
        ? `AND EXISTS (SELECT 1 FROM invoice_submission_line l WHERE l.submission_id = s.id AND l.requested_to = :me AND l.confirm_state = '확인요청')`
        : `AND s.submitted_by = :me AND (cardinality(:states::text[]) = 0 OR s.state = ANY(:states::text[]))`;
  return runDb("list invoice submissions", async () => {
    const items = (
      await pgQuery<InvoiceSubmissionRow[]>({
        sql: `${ROW_SQL} ${where} ORDER BY COALESCE(s.submitted_at, s.created_at) DESC, s.id DESC LIMIT 500`,
        parameters: [param("me", caller.staffId, "id"), param("states", states, "textArray"), param("fin", FINANCE_STATES, "textArray")],
        mapper: (rows) => rows.map(toRow),
      })
    ).data;
    return ok({ items });
  });
}

/* -------------------------------------------------------------------------- */
/* 만들기                                                                      */
/* -------------------------------------------------------------------------- */

const exec = (sql: string, params: ReturnType<typeof param>[]): SqlOps<null> => ({ sql, parameters: params, mapper: () => null });

const LineInsert = (submissionId: string, sort: number, rawCode: string | null, poId: string, amount: string | null) =>
  exec(
    `INSERT INTO invoice_submission_line (submission_id, sort, raw_code, po_id, amount)
     SELECT :sid, :sort, :raw, po.id, :amount FROM purchase_order po WHERE po.id = :po AND po.deleted = false
     ON CONFLICT (submission_id, po_id) DO UPDATE SET amount = COALESCE(invoice_submission_line.amount, 0) + COALESCE(EXCLUDED.amount, 0)`,
    [
      param("sid", submissionId, "id"),
      param("sort", sort, "int"),
      param("raw", rawCode),
      param("po", poId, "id"),
      param("amount", amount, "money"),
    ],
  );

/** 내 PO 줄은 처음부터 '미확인' — 확인은 사람이 누른다 (팀장님 2026-12-07). */
export async function createInvoiceSubmission(caller: NeotmsCaller, input: InvoiceSubmissionCreate): Promise<ResponseData<InvoiceSubmissionRow | string>> {
  return runDb("create invoice submission", async () => {
    const id = await pgTransaction(async (client) => {
      const made = (
        await pgQuery<string | null>(
          {
            sql: `INSERT INTO invoice_submission (vendor_name, currency, total, file_key, file_name, file_type, file_size, submitted_by, submitted_name)
                  VALUES (:vendor, :currency, :total, :key, :name, :type, :size, :me, :me_name) RETURNING id`,
            parameters: [
              param("vendor", input.vendorName || null),
              param("currency", input.currency || null),
              param("total", input.total ?? null, "money"),
              param("key", input.fileKey),
              param("name", input.fileName),
              param("type", input.fileType || null),
              param("size", input.fileSize ?? null, "int"),
              param("me", caller.staffId, "id"),
              param("me_name", caller.name || caller.mgrId),
            ],
            mapper: (rows) => (rows[0] ? readId(rows[0], "id") : null),
          },
          client,
        )
      ).data;
      if (!made) return null;
      let sort = 0;
      for (const l of input.lines) await pgExecute(LineInsert(made, sort++, l.rawCode || null, l.poId, l.amount ?? null), client);
      return made;
    });
    if (!id) return { status: 500, body: "인보이스를 저장하지 못했습니다." };
    const row = (await pgQuery(GetOps(id))).data;
    return row ? ok(row) : notFound("invoice");
  });
}

/* -------------------------------------------------------------------------- */
/* 메일                                                                        */
/* -------------------------------------------------------------------------- */

/** 메일 제목·본문의 '0월' — 1~10일이면 전월, 그 뒤면 이번 달 (한국 시각). 순수 함수 (시험용). */
export function invoiceMonth(now: Date): number {
  const k = new Date(now.getTime() + 9 * 3600 * 1000);
  const m = k.getUTCMonth() + 1;
  return k.getUTCDate() <= 10 ? (m === 1 ? 12 : m - 1) : m;
}

const esc = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 화면이 메일을 보내지 않았을 때 쓰는 기본 메일 (화면 양식 invoiceMail.ts 와 같은 문장). */
export function composeInvoiceMail(vendor: string, sender: string, now: Date): { subject: string; html: string } {
  const head = `${String(invoiceMonth(now))}월 ${vendor} 인보이스 전달드립니다.`;
  const html = `<div style="font-family:'맑은 고딕',sans-serif;font-size:13px"><p>안녕하세요, ${esc(sender)}입니다.</p><p>${esc(head)}<br>내역 이상 없으며, 지급 진행 부탁드리겠습니다.</p><p>감사합니다<br>- ${esc(sender)} 드림</p></div>`;
  return { subject: head, html };
}

async function sendInvoiceMail(
  caller: NeotmsCaller,
  row: InvoiceSubmissionRow,
  input: Extract<InvoiceSubmissionAction, { action: "submit" }>,
): Promise<{ sent: boolean; recipients: string[]; error?: string }> {
  const recipients = [...new Set(input.recipients ?? [])];
  if (recipients.length === 0) return { sent: false, recipients, error: "받는 사람이 없어 메일은 보내지 않았습니다." };
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  const fileKey = (await pgQuery(FileOps(row.id))).data;
  const credentials = await resolveHiworksCredentials(caller, input);
  if (!credentials.ok) {
    return { sent: false, recipients, error: typeof credentials.response.body === "string" ? credentials.response.body : "하이웍스 계정을 확인해 주세요." };
  }
  const signedIn = await hiworksLogin(credentials.credentials.id, credentials.credentials.password);
  if (!signedIn.result) return { sent: false, recipients, error: "하이웍스 로그인에 실패해 메일은 보내지 않았습니다 (제출은 되었습니다)." };
  const fallback = composeInvoiceMail(row.vendorName ?? "", caller.name || caller.mgrId, new Date());
  const subject = input.mailSubject || fallback.subject;
  const html = input.mailHtml?.trim() ? input.mailHtml : fallback.html;
  const files: HiworksAttachmentSource[] = [];
  if (bucket && fileKey) {
    const head = await openS3ObjectStream(bucket, fileKey.key);
    if (head) {
      // 크기를 알려고 연 몸통은 닫고, 실제 첨부 때 다시 연다 (HiworksAttachmentSource.open 은 늦게 연다).
      head.body.destroy();
      files.push({
        fileName: row.fileName,
        contentType: head.contentType,
        size: head.size,
        open: async () => {
          const again = await openS3ObjectStream(bucket, fileKey.key);
          if (!again) throw new Error("invoice file vanished");
          return again.body;
        },
      });
    }
  }
  // hiworksSendEmail 인자 순서는 (받는 사람, 숨은 참조, 참조).
  const sent = await hiworksSendEmail(signedIn.result, recipients, input.bcc ?? [], input.cc ?? [], subject, html, files);
  return sent.status === 200 ? { sent: true, recipients } : { sent: false, recipients, error: `하이웍스가 발송을 거절했습니다 (HTTP ${String(sent.status)}).` };
}

/* -------------------------------------------------------------------------- */
/* 동작                                                                        */
/* -------------------------------------------------------------------------- */

const NoticeOps = (staffId: string, kind: string, message: string, fromName: string) =>
  exec(`INSERT INTO staff_notice (staff_id, kind, message, from_name) VALUES (:staff_id, :kind, :message, :from_name)`, [
    param("staff_id", staffId, "id"),
    param("kind", kind),
    param("message", message.slice(0, 2000)),
    param("from_name", fromName),
  ]);

const FinanceStaffOps = (exceptStaffId: string): SqlOps<string[]> => ({
  sql: `
    SELECT s.id FROM staff s
     WHERE s.deleted = false AND s.active IS DISTINCT FROM false AND s.id <> :except
       AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = :attr)`,
  parameters: [param("except", exceptStaffId, "id"), param("attr", NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT)],
  mapper: (rows) => rows.map((r) => readId(r, "id") ?? "").filter(Boolean),
});

const LockOps = (id: string) =>
  exec(`SELECT id FROM invoice_submission WHERE id = :id AND deleted = false FOR UPDATE`, [param("id", id, "id")]);

const label = (row: InvoiceSubmissionRow) => `${row.vendorName || row.fileName} 인보이스 (PO ${String(row.lines.length)}건)`;

export type InvoiceActed = { submission: InvoiceSubmissionRow | null; mail?: { sent: boolean; recipients: string[]; error?: string } | null; message?: string };

export async function actOnInvoiceSubmission(
  caller: NeotmsCaller,
  id: string,
  input: InvoiceSubmissionAction,
): Promise<ResponseData<InvoiceActed | string>> {
  const who = caller.name || caller.mgrId;
  return runDb("invoice submission action", async () => {
    const result = await pgTransaction(async (client): Promise<{ error: string; status?: number } | { done: true; notify?: () => Promise<void> } | null> => {
      await pgExecute(LockOps(id), client);
      const row = (await pgQuery(GetOps(id), client)).data;
      if (!row) return null;
      if (!mayView(caller, row) && !(isFinance(caller) && row.state !== "작성중")) return { error: "이 인보이스를 볼 수 없습니다.", status: 403 };
      const run = (ops: SqlOps<null>) => pgExecute(ops, client);
      const idp = param("id", id, "id");
      const mine = row.submittedBy === caller.staffId;
      const draft = row.state === "작성중";
      const line = "lineId" in input ? row.lines.find((l) => l.id === input.lineId) : undefined;
      if ("lineId" in input && !line) return { error: "그 줄을 찾지 못했습니다." };
      const lp = param("line", "lineId" in input ? input.lineId : "0", "id");

      switch (input.action) {
        case "confirm":
        case "unconfirm": {
          if (!line) return null;
          if (!draft) return { error: "제출한 뒤에는 확인을 바꿀 수 없습니다." };
          if (!mayConfirmLine(caller, row, line)) return { error: "이 PO 를 확인할 수 없습니다.", status: 403 };
          if (input.action === "confirm") {
            await run(exec(`UPDATE invoice_submission_line SET confirm_state = '확인', confirmed_by = :me, confirmed_name = :who, confirmed_at = now() WHERE id = :line`, [
              lp,
              param("me", caller.staffId, "id"),
              param("who", who),
            ]));
            if (line.requestedTo && line.requestedTo === caller.staffId && !mine) {
              await run(NoticeOps(row.submittedBy, "invoice_check", `${line.poCode} — ${who} 님이 확인했습니다 (${label(row)}).`, who));
            }
          } else {
            await run(exec(`UPDATE invoice_submission_line SET confirm_state = CASE WHEN requested_to IS NULL THEN '미확인' ELSE '확인요청' END,
                              confirmed_by = NULL, confirmed_name = NULL, confirmed_at = NULL WHERE id = :line`, [lp]));
          }
          break;
        }
        case "request": {
          if (!line) return null;
          if (!draft || !mine) return { error: "확인요청은 작성 중인 내 인보이스에서만 보낼 수 있습니다." };
          if (!line.pmId) return { error: "이 PO 에는 담당 PM 이 없어 확인요청을 보낼 수 없습니다." };
          if (line.pmId === caller.staffId) return { error: "내가 만든 PO 는 바로 [확인] 해 주세요." };
          if (line.confirmState === "확인") return { error: "이미 확인된 PO 입니다." };
          await run(exec(`UPDATE invoice_submission_line SET confirm_state = '확인요청', requested_to = :to, requested_name = :to_name, requested_at = now() WHERE id = :line`, [
            lp,
            param("to", line.pmId, "id"),
            param("to_name", line.pmName),
          ]));
          await run(NoticeOps(line.pmId, "invoice_check", `${line.poCode} 확인요청 — ${label(row)}`, who));
          break;
        }
        case "removeLine":
        case "updateLine":
        case "addLine":
        case "edit":
        case "discard": {
          if (!draft || !mine) return { error: "작성 중인 내 인보이스만 고칠 수 있습니다." };
          if (input.action === "removeLine") {
            await run(exec(`DELETE FROM invoice_submission_line WHERE id = :line AND submission_id = :id`, [lp, idp]));
          } else if (input.action === "updateLine") {
            await run(exec(`UPDATE invoice_submission_line SET amount = :amount WHERE id = :line AND submission_id = :id`, [lp, idp, param("amount", input.amount, "money")]));
          } else if (input.action === "addLine") {
            const cands = candidateCodes(input.code);
            if (cands.length === 0) return { error: "PO 번호는 LPO_000000 모양이나 숫자 6자리로 적어 주세요." };
            const found = (await pgQuery(MatchOps(cands), client)).data;
            if (found.length === 0) return { error: `${input.code} — 그런 PO 가 없습니다.` };
            if (found.length > 1) return { error: `${input.code} — 같은 번호의 PO 가 여럿입니다 (${found.map((f) => f.poCode).join(", ")}). 앞 글자까지 적어 주세요.` };
            const f = found[0];
            if (!f) return null;
            if (row.lines.some((l) => l.poId === f.poId)) return { error: `${f.poCode} 는 이미 들어 있습니다.` };
            await run(LineInsert(id, row.lines.length, input.code, f.poId, input.amount ?? null));
          } else if (input.action === "edit") {
            await run(exec(`UPDATE invoice_submission SET vendor_name = :vendor, currency = :currency, total = :total, updated_at = now() WHERE id = :id`, [
              idp,
              param("vendor", input.vendorName || null),
              param("currency", input.currency || null),
              param("total", input.total ?? null, "money"),
            ]));
          } else {
            await run(exec(`UPDATE invoice_submission SET deleted = true, updated_at = now() WHERE id = :id`, [idp]));
          }
          break;
        }
        case "submit": {
          if (!draft || !mine) return { error: "작성 중인 내 인보이스만 제출할 수 있습니다." };
          if (!readyToSubmit(row.lines)) return { error: "모든 PO 가 확인되어야 제출할 수 있습니다." };
          await run(exec(`UPDATE invoice_submission SET state = '제출', submitted_at = now(), return_reason = NULL, returned_by = NULL, returned_at = NULL,
                            paid_day = NULL, paid_amount = NULL, decision_note = NULL, decided_by = NULL, decided_at = NULL, updated_at = now() WHERE id = :id`, [idp]));
          const fin = (await pgQuery(FinanceStaffOps(caller.staffId), client)).data;
          for (const f of fin) await run(NoticeOps(f, "invoice_submit", `${label(row)} — 제출`, who));
          break;
        }
        case "pay":
        case "partial":
        case "hold":
        case "return":
        case "reopen": {
          if (!isFinance(caller)) return { error: "지급 처리는 '제출된 인보이스 처리' 권한이 있는 사람과 시스템관리자만 할 수 있습니다.", status: 403 };
          if (input.action === "reopen") {
            if (draft || row.state === "제출") return { error: "되돌릴 처리가 없습니다." };
            await run(exec(`UPDATE invoice_submission SET state = '제출', paid_day = NULL, paid_amount = NULL, decided_by = NULL, decided_at = NULL, updated_at = now() WHERE id = :id`, [idp]));
            break;
          }
          if (draft) return { error: "제출된 인보이스만 처리할 수 있습니다." };
          if (input.action === "return") {
            await run(exec(`UPDATE invoice_submission SET state = '작성중', return_reason = :reason, returned_by = :who, returned_at = now(),
                              paid_day = NULL, paid_amount = NULL, decided_by = NULL, decided_at = NULL, updated_at = now() WHERE id = :id`, [
              idp,
              param("reason", input.reason),
              param("who", who),
            ]));
            await run(NoticeOps(row.submittedBy, "invoice_return", `${label(row)} — 돌려보냄: ${input.reason}`, who));
            break;
          }
          const sum = row.lines.reduce((a, l) => a + (Number(l.amount) || 0), 0);
          const paidAmount = input.action === "pay" ? (Number(row.total) || Math.round(sum * 1000) / 1000) : input.action === "partial" ? Number(input.amount) : null;
          const state = input.action === "pay" ? "지급완료" : input.action === "partial" ? "일부지급" : "지급보류";
          await run(exec(`UPDATE invoice_submission SET state = :state, paid_day = :day, paid_amount = :amount, decision_note = COALESCE(:note, decision_note),
                            decided_by = :who, decided_at = now(), updated_at = now() WHERE id = :id`, [
            idp,
            param("state", state),
            param("day", input.action === "hold" ? null : input.day, "date"),
            param("amount", paidAmount === null ? null : String(paidAmount), "money"),
            param("note", input.note || null),
            param("who", who),
          ]));
          if (row.submittedBy !== caller.staffId) {
            await run(NoticeOps(row.submittedBy, "invoice_paid", `${label(row)} — ${state}${input.note ? `: ${input.note}` : ""}`, who));
          }
          break;
        }
      }
      return { done: true };
    });
    if (!result) return notFound("invoice");
    if ("error" in result) return result.status === 403 ? { status: 403, body: result.error } : badRequest(result.error);

    let submission = (await pgQuery(GetOps(id))).data;
    let mail: InvoiceActed["mail"] = null;
    if (input.action === "submit" && input.sendMail && submission) {
      // 메일은 제출을 막지 않는다 — 실패하면 제출은 그대로 두고 이유를 돌려준다.
      mail = await sendInvoiceMail(caller, submission, input);
      if (mail.sent) {
        await pgExecute(exec(`UPDATE invoice_submission SET mail_sent = true WHERE id = :id`, [param("id", id, "id")]));
        submission = { ...submission, mailSent: true };
      }
    }
    return ok({ submission, mail });
  });
}
