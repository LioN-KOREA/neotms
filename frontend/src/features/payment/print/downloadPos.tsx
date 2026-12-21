import { createRoot } from 'react-dom/client'
import type { PurchaseOrderRow } from '@/apis/neotms.types'
import type { CodeText } from '@/apis/neotms.codes'
import { buildZip } from '@/shared/utils/zipStore'
import { pdfBlobFromElement, pdfFileName, savePdfFromElement } from './exportPdf'
import { PoPrintDoc } from './PoPrintDoc'
import { printLangOf } from './PrintDocModal'

/**
 * PO 다운로드 (팀장님 2026-12-17) — 고른 PO 를 PDF 로 받는다. 한 건이면 PDF 한 파일, 여러 건이면 PDF 를 zip 하나로 묶는다.
 * 서식·언어는 PO 목록의 [국]/[영] 문서와 같다(PoPrintDoc, 언어는 PO 의 po_lang). 화면에 보이지 않는 곳에 그려서 PDF 로 뜬다.
 * 파일 이름은 `PO코드_번역가명.pdf` (pdfFileName).
 */

/** 서식 한 장을 화면 뒤쪽에 그리고 `work(el)` 을 돌린 뒤 지운다. html2canvas 가 읽을 수 있게 '보이는' 상태(display:none 아님)로 둔다. */
async function withRenderedPo<T>(po: PurchaseOrderRow, names: CodeText, work: (el: HTMLElement) => Promise<T>): Promise<T> {
  const host = document.createElement('div')
  host.setAttribute('data-error-report-body', '')
  host.style.cssText = 'position:fixed;left:0;top:0;z-index:-1;pointer-events:none;background:#fff;'
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    root.render(<PoPrintDoc po={po} lang={printLangOf(po.poLang)} names={names} />)
    // 그려지고 이미지(로고)가 읽힐 때까지 잠깐 — 두 프레임 + 이미지 로드.
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
    await Promise.all(Array.from(host.querySelectorAll('img')).map((img) => (img.complete ? Promise.resolve() : new Promise<void>((r) => { img.onload = () => r(); img.onerror = () => r() }))))
    const el = host.firstElementChild as HTMLElement | null
    if (!el) throw new Error('PO 문서를 그리지 못했습니다.')
    return await work(el)
  } finally {
    root.unmount()
    host.remove()
  }
}

/**
 * 고른 PO 를 내려받는다. 반환: 받은 파일 이름.
 *
 * `names` 를 부르는 쪽에서 받는다 — 여기서 만들 수 없다. 이 함수는 훅이 아니고, 그리는 트리에는
 * `QueryClientProvider` 가 없다(`withRenderedPo` 가 `createRoot` 로 떼어낸 트리를 만든다).
 * 화면 쪽에서 `useCodeText()` 로 만들어 넘긴다.
 */
export async function downloadPurchaseOrders(pos: readonly PurchaseOrderRow[], names: CodeText, onProgress?: (done: number, total: number) => void): Promise<string> {
  if (pos.length === 0) throw new Error('다운로드할 PO 를 골라 주세요.')
  if (pos.length === 1) {
    const po = pos[0]!
    const name = pdfFileName(po.poCode, po.poTranName)
    await withRenderedPo(po, names, (el) => savePdfFromElement(el, name))
    return name
  }
  const entries: { name: string; data: Uint8Array }[] = []
  for (let i = 0; i < pos.length; i += 1) {
    const po = pos[i]!
    const blob = await withRenderedPo(po, names, (el) => pdfBlobFromElement(el))
    entries.push({ name: pdfFileName(po.poCode, po.poTranName), data: new Uint8Array(await blob.arrayBuffer()) })
    onProgress?.(i + 1, pos.length)
  }
  const zip = new Blob([buildZip(entries) as BlobPart], { type: 'application/zip' })
  const name = `PO_${new Date().toLocaleDateString('sv-SE').replaceAll('-', '')}_${String(pos.length)}건.zip`
  const url = URL.createObjectURL(zip)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return name
}
