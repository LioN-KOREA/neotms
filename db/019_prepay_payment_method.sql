-- 019: 선결제 결제 방식·발행일 (팀장님 2026-12-01).
--
-- prepayment.pay_method       : 결제 방식 — '세금계산서' | '카드결제' | '현금영수증' (비우면 미정).
-- prepayment.tax_invoice_day  : 세금계산서 발행일 (결제 방식이 세금계산서일 때만 쓴다).
-- prepayment.cash_receipt_day : 현금영수증 발행일 (결제 방식이 현금영수증일 때만 쓴다).
--
-- 다시 실행해도 된다.

ALTER TABLE prepayment ADD COLUMN IF NOT EXISTS pay_method text;
ALTER TABLE prepayment ADD COLUMN IF NOT EXISTS tax_invoice_day date;
ALTER TABLE prepayment ADD COLUMN IF NOT EXISTS cash_receipt_day date;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'prepayment_pay_method_chk') THEN
    ALTER TABLE prepayment ADD CONSTRAINT prepayment_pay_method_chk
      CHECK (pay_method IS NULL OR pay_method IN ('세금계산서', '카드결제', '현금영수증'));
  END IF;
END $$;

COMMENT ON COLUMN prepayment.pay_method IS 'Payment method: 세금계산서 (tax invoice) | 카드결제 (card) | 현금영수증 (cash receipt); NULL = not set.';
COMMENT ON COLUMN prepayment.tax_invoice_day IS 'Tax invoice issue date; used when pay_method = 세금계산서.';
COMMENT ON COLUMN prepayment.cash_receipt_day IS 'Cash receipt issue date; used when pay_method = 현금영수증.';
