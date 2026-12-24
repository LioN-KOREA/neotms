/**
 * 청구 요청 메일 한 통 만들기 (팀장님 2026-12-17) — 청구 요청창(한 건)과 일괄 청구 요청창(여러 건)이 같이 쓴다.
 * 가져오는 것이 없다(DOM·`@/` 없음) — 서버 쪽 테스트(jest)가 그대로 시험한다.
 *   * L10N 역할이고 청구 방식이 세금계산서면 정해 준 L10N 양식, 아니면 기존 양식.
 *   * 영세율이면 세액 0.
 */
import {
  billingMailBody,
  billingMailSubject,
  l10nMailBody,
  l10nMailSubject,
  signatureHtml,
  withCorpTag,
  type BillingBasis,
  type BillingMailSender,
} from './billingRequestMail'
import { supplyOfTotal, vatOfRequest } from './billingRequestMath'

export interface ComposeInput {
  /** 보내는 사람이 L10N 역할인지. */
  l10n: boolean
  method: string
  /** 프로젝트 법인 이름 — 제목 앞 '[법인명] '. */
  corp?: string | null
  prjCode: string
  customer: string
  /** 프로젝트 매출액(공급가 합)·매출 부가세 — 부가세 어림에 쓴다. */
  salesTotal: string
  salesVat: string
  /** 청구액 (공급가). */
  amount: number
  basis: BillingBasis
  dueDay: string | null
  memo: string | null
  sender: BillingMailSender & { team?: string | null }
  contactName: string | null
  contactEmail: string | null
  /** 오늘 'YYYY-MM-DD'. */
  today: string
  /** 의뢰메일 국문 양식 글 + 로고 주소 — 서명 표를 자르는 데 쓴다. */
  koTemplate: string
  logoUrl: string
}

/** 청구액의 세액 — 영세율은 0. */
export function requestVat(amount: number, basis: BillingBasis, b: { salesTotal: string; salesVat: string }): number {
  return basis === 'zero' ? 0 : vatOfRequest(amount, b)
}

/** 부가세 포함 금액으로 친 값 → 공급가 (basis 가 incl 일 때만 바꾼다). */
export function supplyFromTyped(total: number, basis: BillingBasis, b: { salesTotal: string; salesVat: string }): number {
  return basis === 'incl' ? supplyOfTotal(total, b) : total
}

export function composeRequestMail(i: ComposeInput): { subject: string; html: string } {
  const vat = requestVat(i.amount, i.basis, i)
  if (i.l10n && i.method === '세금계산서') {
    const m = {
      customer: i.customer,
      dueDay: i.dueDay,
      today: i.today,
      basis: i.basis,
      amount: i.amount,
      amountVat: vat,
      contactName: i.contactName,
      contactEmail: i.contactEmail,
      team: i.sender.team ?? null,
      name: i.sender.name,
    }
    return { subject: withCorpTag(l10nMailSubject(m), i.corp), html: l10nMailBody(m, signatureHtml(i.koTemplate, { ...i.sender, l10n: true }, i.logoUrl)) }
  }
  const facts = {
    method: i.method || '세금계산서',
    prjCode: i.prjCode,
    customer: i.customer,
    salesTotal: Number(i.salesTotal) || 0,
    salesVat: Number(i.salesVat) || 0,
    amount: i.amount,
    amountVat: vat,
    vatZero: i.basis === 'zero',
    dueDay: i.dueDay,
    memo: i.memo?.trim() || null,
    sender: { name: i.sender.name, position: i.sender.position, phone: i.sender.phone, email: i.sender.email, l10n: i.sender.l10n },
  }
  const sig = signatureHtml(i.koTemplate, facts.sender, i.logoUrl)
  return { subject: withCorpTag(billingMailSubject(facts), i.corp), html: billingMailBody(facts, sig) }
}
