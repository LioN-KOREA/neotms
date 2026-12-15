-- 045_settlement_fx.sql — 해외 업체 외화 정산·이월금 수정 (팀장님 2026-12-15)
--
-- 결제 > 정산 확인을 [업체별 정산 내역(국내)] / [업체별 정산 내역(해외)] / [정산 등록 내역] / [이월금 등록 내역] 으로 나눈다.
--   * 국내/해외 = 업체 기본 통화(customer.cus_coin): KRW 이거나 비어 있으면 국내, 그 밖이면 해외.
--   * 해외 업체의 정산·이월금은 그 업체 통화로 직접 넣는다 → 외화 금액(amount_fx)과 통화(coin_code)를 함께 저장한다.
--     원화 칸(amount, amount_vat)도 지금처럼 채운다 (프로젝트 작업 환율로 바꾼 값) — 국내 쪽 계산·옛 화면은 그대로 원화를 쓴다.
--   * 이월금 등록 내역에서 이월금을 고칠 수 있다 → 고친 때·사람.
-- 다시 실행해도 된다.

ALTER TABLE project_billing ADD COLUMN IF NOT EXISTS amount_fx numeric(18, 2);
ALTER TABLE project_billing ADD COLUMN IF NOT EXISTS coin_code varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'project_billing_amount_fx_check') THEN
    ALTER TABLE project_billing ADD CONSTRAINT project_billing_amount_fx_check
      CHECK (amount_fx IS NULL OR (amount_fx >= 0 AND coin_code IS NOT NULL));
  END IF;
END $$;
COMMENT ON COLUMN project_billing.amount_fx IS
  'Settlement amount in the customer''s own currency (coin_code), typed for an overseas customer in 결제 > 정산 확인 > 정산 등록 (db/045, 2026-12-15). '
  'amount / amount_vat still hold the KRW value converted at the project''s job rate. NULL for KRW lines.';
COMMENT ON COLUMN project_billing.coin_code IS 'Currency of amount_fx (db/045). NULL for KRW lines.';

ALTER TABLE customer_ledger ADD COLUMN IF NOT EXISTS amount_fx numeric(18, 2);
ALTER TABLE customer_ledger ADD COLUMN IF NOT EXISTS coin_code varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT;
ALTER TABLE customer_ledger ADD COLUMN IF NOT EXISTS updated_at timestamptz;
ALTER TABLE customer_ledger ADD COLUMN IF NOT EXISTS updated_by text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_ledger_amount_fx_check') THEN
    ALTER TABLE customer_ledger ADD CONSTRAINT customer_ledger_amount_fx_check
      CHECK (amount_fx IS NULL OR coin_code IS NOT NULL);
  END IF;
END $$;
COMMENT ON COLUMN customer_ledger.amount_fx IS
  'Amount in the customer''s own currency (coin_code) for an overseas customer (db/045, 2026-12-15); amount_vat keeps the KRW value at the customer''s rate. NULL for KRW rows.';
COMMENT ON COLUMN customer_ledger.coin_code IS 'Currency of amount_fx (db/045). NULL for KRW rows.';
COMMENT ON COLUMN customer_ledger.updated_at IS 'Last edit time — 이월금 등록 내역 [수정] (db/045).';
COMMENT ON COLUMN customer_ledger.updated_by IS 'Last editor (staff mgr_id) — 이월금 등록 내역 [수정] (db/045).';
