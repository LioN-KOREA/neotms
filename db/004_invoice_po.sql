-- =====================================================================
-- db/004_invoice_po.sql  (팀장님 2026-12-21, 진우 님 요청: 새 변경 파일은 004 번)
-- =====================================================================
-- 하나의 PO 를 여러 인보이스에 넣을 수 있게 한다 (분할 청구 등).
--
-- 지금까지는 purchase_order.invoice_translator_id 한 칸이 "이 PO 가 올라간 인보이스" 라서 PO 한 건이
-- 인보이스 한 장에만 속할 수 있었다. 그 칸은 그대로 두고(= 가장 최근에 연결된 인보이스, 화면의
-- '발행' 표시와 인보이스 코드 표시가 읽는다), 진짜 관계는 이 연결 표가 갖는다.
--
--   invoice_po (invoice_id, po_id)   PRIMARY KEY (invoice_id, po_id)
--
-- ## 순서
-- 코드 배포보다 **먼저** 이 파일을 적용한다. 새 코드는 invoice_po 를 읽는다.
-- 재실행해도 된다(IF NOT EXISTS · ON CONFLICT DO NOTHING).
--
-- ## 기존 데이터
-- invoice_translator_id 가 있는 PO 는 모두 연결 표로 옮긴다. 옮기는 것뿐이고 원래 칸은 지우지 않는다.

BEGIN;

CREATE TABLE IF NOT EXISTS invoice_po (
  invoice_id  bigint      NOT NULL REFERENCES invoice_translator(id) ON DELETE CASCADE,
  po_id       bigint      NOT NULL REFERENCES purchase_order(id)     ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (invoice_id, po_id)
);

CREATE INDEX IF NOT EXISTS ix_invoice_po_po ON invoice_po (po_id);

COMMENT ON TABLE invoice_po IS
  'Which POs are on which translator invoice. A PO may be on several invoices (split billing) and an invoice has several POs. purchase_order.invoice_translator_id / inv_code keep the MOST RECENT invoice only, as a display copy; this table is the source of truth for membership. An invoice''s payment state is derived from its POs'' po_money_state (all paid = paid, any paid/partial = partial, else unpaid).';

INSERT INTO invoice_po (invoice_id, po_id)
SELECT po.invoice_translator_id, po.id
  FROM purchase_order po
 WHERE po.invoice_translator_id IS NOT NULL
ON CONFLICT DO NOTHING;

DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM invoice_po;
  RAISE NOTICE 'db/004: invoice_po now holds % link(s).', n;
END $$;

COMMIT;
