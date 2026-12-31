/** 지급 처리하면서 서버가 원천징수 세액을 바꿨는지 (NeotmsWht.ts). */
type Tax = { poTax?: string | null; poTaxPrice?: string | null }
export const whtChanged = (before: Tax, after: Tax | null | undefined): boolean =>
  !!after && (Number(before.poTax ?? 0) !== Number(after.poTax ?? 0) || Number(before.poTaxPrice ?? 0) !== Number(after.poTaxPrice ?? 0))
