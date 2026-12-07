/** 인보이스 원본 파일을 새 탭으로 연다 (팀장님 2026-12-07). */
import { fetchInvoiceFileUrl } from '@/apis/invoiceSubmission.api'

export async function openInvoiceFile(id: string) {
  // 새 탭을 먼저 열어 두고 주소를 채운다 — 비동기 뒤에 window.open 하면 팝업 차단에 걸린다.
  const tab = window.open('', '_blank')
  try {
    const { url } = await fetchInvoiceFileUrl(id)
    if (tab) tab.location.href = url
    else window.location.href = url
  } catch (e) {
    tab?.close()
    throw e
  }
}
