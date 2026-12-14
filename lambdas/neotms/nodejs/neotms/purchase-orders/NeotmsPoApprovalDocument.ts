// SPDX-License-Identifier: MIT
//
// The 품의서(지출/예산) document (Hiworks form 16540), built from IMC / MICE purchase orders
// (팀장님 2026-12-14).
//
// The body is the company's own 품의서 form as 팀장님 supplied it: 제목 / 일자 / 품의 내용, where 품의
// 내용 is three numbered sections - 1. 품의 요청 내역 (과업명, 사용 목적, one row per PO), 2. 예산 현황
// (총 예산 / 사용 금액 / 누적 사용 금액 / 잔여 금액, all VAT 별도), 3. 첨부파일.
//
// ## Who decides what (same split as the 지출결의서)
//
// Every NUMBER here comes from rows this server reads: the PO amounts, the job's 매출 and the sum of
// the job's POs. The console may only supply TEXT - the 과업명 and 사용 목적 lines, each row's 지출일자 /
// 거래처 / 결제방법 wording and the 첨부파일 lines (팀장님 2026-12-14: "글은 고치고 금액은 고정").
// Everything is escaped on the way in.
//
// ## Several POs
//
// One document may cover several POs (팀장님 2026-12-14). The title and the 과업명 follow the FIRST
// PO's job with " 외" appended; table 1 gets one row per PO; 사용 금액 is the sum over the selected
// POs, and 총 예산 / 누적 사용 금액 / 잔여 금액 are the first PO's job.

/** One PO, already read through its row scope. Money fields are the database's decimal strings. */
export interface ApprovalPo {
  readonly poId: string;
  readonly poCode: string;
  readonly jobId: string;
  readonly jobName: string;
  /** 소분류. */
  readonly subtask: string;
  /** 지출내역. */
  readonly name: string;
  /** 지출일자, yyyy-mm-dd (or empty). */
  readonly day: string;
  /** 협력업체 (MICE PO only - empty for IMC). */
  readonly vendor: string;
  /** 결제방식 (MICE PO only). */
  readonly pay: string;
  /** 지출금액(부가세 포함) - po_tax_sum. */
  readonly amountIncl: string | null;
  /** 공제방식 - "10" 부가세 공제, "3.3", "0". */
  readonly tax: string | null;
  /** 공제 후 금액 - po_price_sum. */
  readonly priceSum: string | null;
}

/** The first PO's job and project, as the budget section needs them. */
export interface ApprovalContext {
  readonly corpName: string;
  readonly customerName: string;
  /** 오늘, yyyy-mm-dd (KST). */
  readonly today: string;
  /** The job's 매출 (원화, 공급가액) - job_price_ksum. */
  readonly budget: string | null;
  /** The supply cost of every live PO on that job, already summed by the database (see `supplyCents`). */
  readonly cumulative: string | null;
}

/** What a person may change. Everything else in the document is fixed. */
export interface ApprovalTexts {
  readonly task: string;
  readonly purpose: string;
  readonly rows: readonly { readonly poId: string; readonly date: string; readonly vendor: string; readonly pay: string }[];
  /** 비고 under the request table (팀장님 2026-12-14). Blank leaves the heading out as well. */
  readonly remark?: string;
  readonly attachments: readonly string[];
  /** 언어 PO 품의서만 (NeotmsLingApprovalDocument). */
  readonly subject?: string;
  readonly background?: string;
}

/** The fixed numbers, formatted. */
export interface ApprovalNumbers {
  /** 지출금액(부가세 포함) per PO id. */
  readonly amounts: Readonly<Record<string, string>>;
  readonly budget: string;
  readonly used: string;
  readonly cumulative: string;
  readonly remain: string;
}

/** Decimal string → cents. Empty or unreadable is 0 - a budget line with no figure is a zero line. */
export function toCents(value: string | null | undefined): bigint {
  const raw = (value ?? "").trim().replace(/,/g, "");
  const m = /^(-?)(\d+)(?:\.(\d{0,2})\d*)?$/.exec(raw);
  if (!m) return 0n;
  const cents = BigInt(m[2]!) * 100n + BigInt((m[3] ?? "").padEnd(2, "0") || "0");
  return m[1] === "-" ? -cents : cents;
}

/** Cents → "1,234,567" (won, rounded half away from zero). */
export function wonText(cents: bigint): string {
  const neg = cents < 0n;
  const a = neg ? -cents : cents;
  const won = (a + 50n) / 100n;
  return `${neg && won > 0n ? "-" : ""}${won.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

/**
 * The PO's cost, VAT 별도.
 *
 * 부가세 공제 ("10"): the amount was VAT-inclusive, so the supply is the 공제 후 금액 the PO already
 * stores (홈택스 rounding, 이어가기 안내 8.1). 3.3% and 미공제: no VAT in it - the whole 지출금액 is
 * what the company spends (the withheld 3.3% is still paid, to the tax office).
 */
export function supplyCents(po: Pick<ApprovalPo, "amountIncl" | "tax" | "priceSum">): bigint {
  const tax = Number((po.tax ?? "").trim());
  if (tax === 10) return toCents(po.priceSum);
  return toCents(po.amountIncl);
}

const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];

/** "2026-12-14" → "2026년 12월 14일". */
export function koreanDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  return m ? `${m[1]}년 ${String(Number(m[2]))}월 ${String(Number(m[3]))}일` : "";
}

/** "2026-12-07" → "26.12.07.(월)". Empty stays empty - a blank cell is one somebody fills in. */
export function shortDay(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return "";
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return `${m[1]!.slice(2)}.${m[2]}.${m[3]}.(${WEEKDAY[day]!})`;
}

const join = (...parts: string[]) => parts.filter((p) => p.trim().length > 0).join("_");

/** The text a person starts from. */
export function approvalDefaults(pos: readonly ApprovalPo[], ctx: ApprovalContext): { title: string } & ApprovalTexts {
  const first = pos[0];
  const more = pos.length > 1 ? " 외" : "";
  const corp = ctx.corpName.trim();
  const title = `${corp ? `[${corp}] ` : ""}${join(ctx.customerName, first?.jobName ?? "", first?.name ?? "")}${more}`.trim();
  return {
    title,
    task: `${first?.jobName ?? ""}${more}`,
    purpose: `${join(first?.subtask ?? "", first?.name ?? "")}${more}`,
    rows: pos.map((po) => ({ poId: po.poId, date: shortDay(po.day), vendor: po.vendor, pay: po.pay })),
    remark: "",
    attachments: ["주문내역"],
  };
}

/** The numbers - never from the console. */
export function approvalNumbers(pos: readonly ApprovalPo[], ctx: ApprovalContext): ApprovalNumbers {
  const budget = toCents(ctx.budget);
  const cumulative = toCents(ctx.cumulative);
  const used = pos.reduce((sum, po) => sum + supplyCents(po), 0n);
  return {
    amounts: Object.fromEntries(pos.map((po) => [po.poId, wonText(toCents(po.amountIncl))])),
    budget: wonText(budget),
    used: wonText(used),
    cumulative: wonText(cumulative),
    remain: wonText(budget - cumulative),
  };
}

/** Escape for HTML text content - every value, including the ones that came from the database. */
export const esc = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const FONT = 'font-family: &quot;맑은 고딕&quot;; font-size: 16px;';
const TD = "text-align: left; padding: 5px; border-color: rgb(0, 0, 0); border-style: solid; border-width: 1px; word-break: break-word;";
const TD_HEAD = `background-color: rgb(204, 204, 204); ${TD}`;
const TD_CENTER = "text-align: center; padding: 5px; border-color: rgb(0, 0, 0); border-style: solid; border-width: 1px; word-break: break-word;";
const P_CENTER = "text-align: center; margin: 0px; display: block; overflow-wrap: break-word;";

const text = (value: string) => (value.length > 0 ? esc(value) : "&nbsp;");
const span = (value: string, bold = false) => `<span style="${bold ? "font-weight: bold; " : ""}${FONT}">${text(value)}</span>`;
const headTd = (label: string) => `<td style="${TD_HEAD}"><p style="${P_CENTER}">${span(label)}</p></td>`;
const centerTd = (value: string) => `<td style="${TD}"><p style="${P_CENTER}">${span(value)}</p></td>`;
const blank = `<p style="margin: 0px;"><span style="${FONT}" class="se-zws-run"><br></span></p>`;

/**
 * The document body. `title` is the one shown in the 제목 row (the same text Hiworks files the
 * document under); `today` is yyyy-mm-dd.
 */
export function buildApprovalDocumentHtml(
  title: string,
  today: string,
  pos: readonly ApprovalPo[],
  texts: ApprovalTexts,
  numbers: ApprovalNumbers,
): string {
  const rowText = new Map(texts.rows.map((r) => [r.poId, r]));
  const requestRows = pos
    .map((po) => {
      const t = rowText.get(po.poId);
      return (
        `<tr style="height: 33.7188px;">` +
        `<td style="${TD_CENTER}"><p style="margin: 0px; display: block; overflow-wrap: break-word;">${span(t?.date ?? "")}</p></td>` +
        `<td style="${TD_CENTER}"><p style="margin: 0px; display: block; overflow-wrap: break-word;">${span(t?.vendor ?? "")}</p></td>` +
        `<td style="${TD_CENTER}"><p style="margin: 0px; display: block; overflow-wrap: break-word;">${span(numbers.amounts[po.poId] ?? "")}</p></td>` +
        `<td style="${TD_CENTER}"><p style="margin: 0px; display: block; overflow-wrap: break-word;">${span(t?.pay ?? "")}</p></td>` +
        `</tr>`
      );
    })
    .join("");
  const budgetRow = (label: string, value: string) =>
    `<tr style="height: 33.9375px;">${centerTd(label)}${centerTd(value)}${centerTd("VAT 별도")}</tr>`;
  // 비고: bold heading, then the text from the next line; nothing at all when blank.
  const remarkLines = (texts.remark ?? "").replace(/\r\n?/g, "\n").split("\n");
  while (remarkLines.length > 0 && remarkLines[remarkLines.length - 1]!.trim() === "") remarkLines.pop();
  while (remarkLines.length > 0 && remarkLines[0]!.trim() === "") remarkLines.shift();
  const remark =
    remarkLines.length === 0
      ? ""
      : blank +
        `<p style="margin: 0px;">${span("비고", true)}</p>` +
        remarkLines
          .map((line) => `<p style="margin: 0px; display: block; overflow-wrap: break-word;">${line.trim() ? span(line) : "<br>"}</p>`)
          .join("");
  const attachments = texts.attachments
    .filter((line) => line.trim().length > 0)
    .map((line) => `<p style="margin: 0px; display: block; overflow-wrap: break-word;">${span(`- ${line.trim()}`)}</p>`)
    .join("");

  return (
    `<div class="se-contents" style="box-sizing: content-box; ${FONT} line-height: 1.6; margin: 0px;" data-document-padding-top="18" data-document-padding-left="23" data-document-padding-right="23">` +
    `<div id="hw_dext_default_style" class="se-div"><div class="se-div" style="box-sizing: content-box; ${FONT} line-height: 1.6; margin: 0px;">` +
    `<table style="border-collapse: collapse; vertical-align: text-bottom; line-height: normal; width: 837px; word-break: break-all;" data-template-id="1">` +
    `<colgroup><col style="width: 81px;"><col style="width: 756px;"></colgroup><tbody>` +
    `<tr style="height: 37.5px;"><td style="${TD}"><p style="text-align: center; line-height: normal; margin: 0px;"><span style="font-weight: bold;">제</span><span>&nbsp;&nbsp;</span><span style="font-weight: bold;">목</span></p></td>` +
    `<td style="${TD}"><p style="margin: 0px;"><span>${text(title)}</span></p></td></tr>` +
    `<tr style="height: 37.5px;"><td style="${TD}"><p style="text-align: center; line-height: normal; margin: 0px;"><span style="font-weight: bold;">일</span><span>&nbsp;&nbsp;</span><span style="font-weight: bold;">자</span></p></td>` +
    `<td style="${TD}"><p style="${P_CENTER}"><span>${text(koreanDate(today))}</span></p></td></tr>` +
    `<tr><td style="${TD}"><p style="text-align: center; line-height: normal; margin: 0px;"><span style="font-weight: bold;">품의</span></p><p style="text-align: center; line-height: normal; margin: 0px;"><span style="font-weight: bold;">내용</span></p></td>` +
    `<td style="${TD}">` +
    `<p style="margin: 0px;">${span("1. 품의 요청 내역", true)}</p>` +
    `<p style="line-height: 1.6; margin: 0px;"><span style="${FONT}">&nbsp;- 과업명 :&nbsp;${esc(texts.task)}</span></p>` +
    `<p style="line-height: 1.6; margin: 0px;"><span style="${FONT}">&nbsp;- 사용 목적 :&nbsp;${esc(texts.purpose)}</span></p>` +
    `<table style="border-collapse: collapse; vertical-align: text-bottom; line-height: normal; width: 724.5px; word-break: break-all;" data-template-id="0">` +
    `<colgroup><col style="width: 185px;"><col style="width: 185px;"><col style="width: 125px;"><col style="width: 229px;"></colgroup><tbody>` +
    `<tr>${headTd("날짜(지급일)")}${headTd("거래처 명")}${headTd("금액")}${headTd("결제방법")}</tr>` +
    requestRows +
    `</tbody></table>` +
    remark +
    blank +
    `<p style="margin: 0px;">${span("2. 예산 현황", true)}</p>` +
    `<table style="border-collapse: collapse; vertical-align: text-bottom; line-height: normal; width: 725.5px; word-break: break-all;" data-template-id="0">` +
    `<colgroup><col style="width: 130px;"><col style="width: 255px;"><col style="width: 340px;"></colgroup><tbody>` +
    `<tr>${headTd("항목")}${headTd("금액")}${headTd("비고")}</tr>` +
    budgetRow("총 예산", numbers.budget) +
    budgetRow("사용 금액", numbers.used) +
    budgetRow("누적 사용 금액", numbers.cumulative) +
    budgetRow("잔여 금액", numbers.remain) +
    `</tbody></table>` +
    blank +
    `<p style="margin: 0px; display: block; overflow-wrap: break-word;">${span("3. 첨부파일", true)}</p>` +
    attachments +
    blank +
    `</td></tr></tbody></table></div></div></div>`
  );
}
