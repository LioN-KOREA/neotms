// SPDX-License-Identifier: MIT
//
// The 품의서 (Hiworks form 1431) for a 언어 및 통번역 purchase order (팀장님 2026-12-14).
//
// The body is the form 팀장님 supplied:
//   제목  {고객사명} {품의 항목} 비용 지급 요청 건 ({작업자명})          - 품의 항목 defaults to "공증"
//   일자  {PO 납기일, "2026년 11월 10일"}
//   품의 내용
//     1. 품의 요청 배경  - {납기일} {배경, default "법무법인강남 공증"} 진행 / - 프로젝트 코드: {코드}
//     2. 지급 요청 비용  - 지급 대상: {작업자명} / - 지급 비용: {합계, VAT 포함} (VAT 포함)
//     3. 첨부서류        - {파일 이름} one line each
//   - 위와 같이 품의 드리오니 허가하여 주시기 바랍니다. -
//
// One PO per document (팀장님 2026-12-14). As with the 품의서(지출/예산), the console sends TEXT only
// (품의 항목, 배경, 첨부서류); the customer, worker, due date, code and amount are read from the PO again.
//
// ## 지급 비용
//
// "PO의 합계 액수(VAT포함가)": the PO's 합계 in won (po_price_ksum - the KRW worth fixed on the PO, so a
// foreign-currency PO is still in won) plus 10% VAT, 홈택스 rounding (원 미만 반올림, 이어가기 안내 8.1).

import { esc, koreanDate, toCents, wonText } from "./NeotmsPoApprovalDocument.js";

/** What the server reads for a 언어 PO. */
export interface LingApprovalFacts {
  readonly customerName: string;
  readonly worker: string;
  /** PO 납기일, yyyy-mm-dd (or empty). */
  readonly due: string;
  readonly projectCode: string;
  /** 합계 (원화) - po_price_ksum, falling back to po_price_sum. */
  readonly priceKsum: string | null;
}

/** What a person may change. */
export interface LingApprovalTexts {
  /** 제목의 품의 항목 — 기본 "공증". */
  readonly subject: string;
  /** 1. 품의 요청 배경 — 날짜 뒤의 글, 기본 "법무법인강남 공증". */
  readonly background: string;
  readonly attachments: readonly string[];
}

export const LING_DEFAULT_SUBJECT = "공증";
export const LING_DEFAULT_BACKGROUND = "법무법인강남 공증";

export const lingDefaults = (): LingApprovalTexts => ({
  subject: LING_DEFAULT_SUBJECT,
  background: LING_DEFAULT_BACKGROUND,
  attachments: [],
});

/** 합계 + 부가세 10% (원 미만 반올림), cents. */
export function lingAmountCents(priceKsum: string | null): bigint {
  const supply = toCents(priceKsum);
  // 세액 = 공급가 × 10%, 원 미만 반올림 (cents ÷ 10 = 세액 cents → 원 단위로 반올림).
  const neg = supply < 0n;
  const a = neg ? -supply : supply;
  const vatWon = (a + 500n) / 1000n; // a/10 cents → /100 won, half up
  return supply + (neg ? -vatWon : vatWon) * 100n;
}

export const lingAmountText = (priceKsum: string | null): string => wonText(lingAmountCents(priceKsum));

/** "{고객사명} {품의 항목} 비용 지급 요청 건 ({작업자명})" — 비어 있는 부분은 빼고 이어 붙인다. */
export function lingTitle(facts: Pick<LingApprovalFacts, "customerName" | "worker">, subject: string): string {
  const head = [facts.customerName.trim(), subject.trim()].filter((s) => s.length > 0).join(" ");
  const worker = facts.worker.trim();
  return `${head ? `${head} ` : ""}비용 지급 요청 건${worker ? ` (${worker})` : ""}`;
}

const FONT = 'font-variant-numeric: tabular-nums; font-family: &quot;맑은 고딕&quot;; font-size: 16px;';
const INH = "font-variant-numeric: tabular-nums; font-family: inherit;";
const HEAD_TD = `${INH} background: rgb(242, 242, 242); font-size: 16px; color: rgb(0, 0, 0); padding: 0px; margin: 0px; border: 1px solid rgb(0, 0, 0); word-break: break-all;`;
const BODY_TD = `${INH} font-size: 16px; color: rgb(0, 0, 0); padding: 0px; margin: 0px; border: 1px solid rgb(0, 0, 0); word-break: break-all;`;
const P = `${INH} padding: 0px; margin: 0px;`;
const P_CENTER = `${INH} text-align: center; line-height: normal; padding: 0px; margin: 0px;`;

const s = (value: string) => `<span style="${INH}">${value.length > 0 ? esc(value) : "&nbsp;"}</span>`;
const b = (value: string) => `<span style="${INH} font-weight: bold;">${esc(value)}</span>`;
const line = (value: string) => `<p style="${P}">${s(value)}</p>`;
const blankLine = `<p style="${P}"><br></p>`;
/** "제  목" — two bold halves with two spaces between, like the form. */
const headCell = (a: string, c: string) =>
  `<td style="${HEAD_TD}"><p style="${P_CENTER}">${b(a)}<span style="${INH}">&nbsp;&nbsp;</span>${b(c)}</p></td>`;

/** The document body for one 언어 PO. */
export function buildLingApprovalHtml(title: string, facts: LingApprovalFacts, texts: LingApprovalTexts): string {
  const dueText = koreanDate(facts.due);
  const background = [dueText, texts.background.trim()].filter((x) => x.length > 0).join(" ");
  const attachments = texts.attachments
    .map((a) => a.trim())
    .filter((a) => a.length > 0)
    .map((a) => line(`- ${a}`))
    .join("");
  const closing = ["위와", "같이", "품의", "드리오니", "허가하여", "주시기", "바랍니다."]
    .map((w) => b(w))
    .join(`<span style="${INH}">&nbsp;</span>`);

  return (
    `<div class="se-contents" style="box-sizing: content-box; font-family: &quot;맑은 고딕&quot;; font-size: 16px; line-height: 1.6; margin: 0px;" data-document-padding-top="18" data-document-padding-left="23" data-document-padding-right="23">` +
    `<div id="hw_dext_default_style" class="se-div">` +
    `<table style="${FONT} border-collapse: collapse; border-spacing: 0px; color: rgb(0, 0, 0); background-color: rgb(255, 255, 255); vertical-align: text-bottom; margin-left: auto; margin-right: auto; width: 723px; border: 1px solid rgb(128, 128, 128);" cellpadding="0" data-template-id="1">` +
    `<colgroup><col><col></colgroup><tbody>` +
    `<tr style="${INH} height: 40px;">${headCell("제", "목")}` +
    `<td style="${BODY_TD} text-align: center;"><p style="${P}">${s(title)}</p></td></tr>` +
    `<tr style="${INH} height: 45px;">${headCell("일", "자")}` +
    `<td style="${BODY_TD}"><p style="${P_CENTER}">${s(dueText)}</p></td></tr>` +
    `<tr style="${INH} height: 360px;"><td style="${HEAD_TD}"><p style="${P_CENTER}">${b("품의")}<span style="${INH}">&nbsp;</span>${b("내용")}</p></td>` +
    `<td style="${BODY_TD} vertical-align: top;">` +
    line("") +
    line("1. 품의 요청 배경") +
    line(`- ${background} 진행`) +
    line(`- 프로젝트 코드: ${facts.projectCode}`) +
    blankLine +
    line("2. 지급 요청 비용") +
    line(`- 지급 대상: ${facts.worker}`) +
    line(`- 지급 비용: ${lingAmountText(facts.priceKsum)} (VAT 포함)`) +
    blankLine +
    line("3. 첨부서류") +
    attachments +
    `</td></tr>` +
    `<tr style="${INH} height: 84px;"><td style="${BODY_TD}" colspan="2"><p style="${P_CENTER}"><span style="${INH}">&nbsp;-&nbsp;</span>${closing}<span style="${INH} font-weight: bold;"> -</span></p></td></tr>` +
    `</tbody></table>` +
    `<div class="se-div" style="clear: both;"><p style="margin: 0px;"><span>&nbsp;</span></p></div>` +
    `</div></div>`
  );
}
