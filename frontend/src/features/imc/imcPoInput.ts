/**
 * IMC PO 저장 내용 — IMC PO 창과 IMC 업무 워크시트(PO 줄 바로 고치기, 팀장님 2026-12-08)가 같이 쓴다.
 */
import type { PurchaseOrderRow } from '../../apis/neotms.types'
import { centsToText, deduct, deductRate, keptTax, type DeductKind } from './imc'

export interface ImcPoFields {
  /** 지출내역 (po_name). */
  memo: string | undefined
  subtask: string
  kind: DeductKind
  /** 지출일자 yyyy-mm-dd. */
  day: string
  /** 지출금액(공제 전), 센트. */
  amount: bigint
}

export function imcPoInput(
  f: ImcPoFields,
  ctx: { orig?: PurchaseOrderRow; jobCategory?: string | null; moneyState: string | null; content: string | null },
) {
  const c = deduct(f.amount, f.kind, f.day)
  // 금액·분류·지출일자가 그대로면 저장된 세액을 그대로 — 이미 지급한 건이 메모 고치기로 바뀌지 않게.
  const kept = keptTax(ctx.orig, f.kind, f.amount, f.day)
  const after = kept?.after ?? centsToText(c.after)
  return {
    poName: (f.memo ?? '').trim() || null,
    poWorkCode: ctx.orig?.poWorkCode ?? '기타',
    poType: 'IMC',
    poCategory: ctx.jobCategory ?? ctx.orig?.poCategory ?? null,
    poSubtask: f.subtask.trim() || null,
    translatorId: ctx.orig?.translatorId ?? null,
    poCoinCode: 'KRW',
    poCoinRate: null,
    poPriceSum: after,
    poPriceKsum: after,
    poTax: kept?.rate ?? deductRate(f.kind, f.day),
    poTaxPrice: kept?.tax ?? centsToText(c.tax),
    poTaxSum: centsToText(f.amount),
    poSday: f.day,
    poEday: f.day,
    poMoneyDay: f.day,
    poMoneyState: ctx.moneyState,
    poContent: ctx.content,
  }
}
