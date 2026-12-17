/**
 * 내 메일 서명 HTML (팀장님 2026-12-07) — 의뢰메일 국문 양식(requestMail.ko.html)의 서명 표에 내 정보를 채운 것.
 * 하이웍스로 보내는 모든 메일(청구 요청·인보이스 제출·카드결제·인계 메일)이 같은 서명을 붙인다. 내 정보를 아직 못 읽었으면 ''.
 */
import { useMailSignature } from '@/apis/queries/neotms.query'
import koTemplate from '@/features/purchaseorders/mail/requestMail.ko.html?raw'
import { signatureHtml } from '@/features/projects/billingRequestMail'

export function useSignatureHtml(): { html: string; loading: boolean } {
  const signature = useMailSignature()
  const s = signature.data
  const html = s
    ? signatureHtml(koTemplate, { name: s.name ?? null, position: s.position ?? null, phone: s.phone ?? null, email: s.email ?? null, l10n: s.l10n }, `${window.location.origin}/mail-logo.png`)
    : ''
  return { html, loading: signature.isLoading }
}
