-- =====================================================================
-- 042_mice_po_fields.sql — MICE PO 등록 (2026-12-10, 팀장님 요청)
--
-- MICE PO 창(IMC PO 창 준용)은 한 줄이 PO 하나: 대분류 / 소분류 / 지출일자 / 협력업체 / 지출내역 /
-- 지출금액(부가세 포함) / 공제방식 / 공제 후 금액 / 결제방식 / 지출자명.
-- 기존 칸으로 적는 것: 소분류 = po_subtask, 지출내역 = po_name, 지출일자 = po_sday·po_eday·po_money_day,
--   공제방식 = po_tax(0/10/3.3), 지출금액 = po_tax_sum, 세액 = po_tax_price, 공제 후 금액 = po_price_sum, po_type = 'MICE'.
-- 새 칸(모두 글자, 비어도 됨 — 기존 행은 그대로):
--   po_major      : 대분류 (그 작업 MICE 세부작업의 대분류 글자, 직접 입력도 가능)
--   po_vendor     : 협력업체 (자유 입력)
--   po_pay_method : 결제방식 — 계좌이체 / 법인카드 / 세금계산서 / 직접 입력 글자 (MICE PO 창은 비우면 저장 안 됨)
--   po_spender    : 지출자명 (기본은 작성자 이름)
-- 다시 실행해도 안전하다.
-- =====================================================================

BEGIN;

ALTER TABLE purchase_order ADD COLUMN IF NOT EXISTS po_major      text;
ALTER TABLE purchase_order ADD COLUMN IF NOT EXISTS po_vendor     text;
ALTER TABLE purchase_order ADD COLUMN IF NOT EXISTS po_pay_method text;
ALTER TABLE purchase_order ADD COLUMN IF NOT EXISTS po_spender    text;

COMMENT ON COLUMN purchase_order.po_major      IS 'MICE PO 대분류 (db/042)';
COMMENT ON COLUMN purchase_order.po_vendor     IS 'MICE PO 협력업체 (db/042)';
COMMENT ON COLUMN purchase_order.po_pay_method IS 'MICE PO 결제방식 — 계좌이체/법인카드/세금계산서/직접 입력 (db/042)';
COMMENT ON COLUMN purchase_order.po_spender    IS 'MICE PO 지출자명 (db/042)';

COMMIT;
