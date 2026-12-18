-- =====================================================================
-- db/053_remove_po_state.sql  (팀장님 2026-12-18 — PO 진행 상태 폐지)
-- =====================================================================
-- 구조 변경: purchase_order.po_state · po_state_dt 칸과 그 인덱스를 없앤다.
--
-- 이유: PO 는 '승인 여부'(po_approved)와 '정산 여부'(po_money_state)만 있으면 된다.
--   미승인 -> 진행 -> 납품 -> 완료 -> 취소 라는 별도 진행 상태는 두 칸과 같은 말을 되풀이했고,
--   서로 어긋날 수 있었다. 승인 = PM 이 경영지원부에 "지급해도 된다"고 알리는 신호,
--   취소 = PO 삭제(승인된 PO 를 되돌리면 미승인).
--
-- 하는 일 (재실행해도 된다):
--   1. 승인 안 된 채로 인보이스에 묶이거나 정산이 시작된 PO 는 승인으로 맞춘다
--      (po_approved_by = 'backfill-053'). 새 규칙(인보이스·정산은 승인된 PO 만)에서 빠지지 않게.
--   2. 상태가 '취소' 인 PO 는 삭제 처리(deleted = true).
--   3. po_state · po_state_dt 칸 삭제 (ix_po_state 는 칸과 함께 사라진다).
--   4. 인덱스 ix_po_approval (po_approved, po_state) 은 칸과 함께 사라지므로 po_approved 하나로 다시 만든다.
--
-- 배포 순서가 중요하다: po_state 를 읽고 쓰지 않는 코드를 먼저 배포한 뒤에 이 파일을 적용한다.
-- 순서가 거꾸로면 배포가 끝날 때까지 PO 조회가 모두 오류가 난다.
-- 다음 DB 파일 번호: 054.
-- =====================================================================

BEGIN;

-- 1. 인보이스에 묶였거나 정산이 시작됐는데 승인이 없는 PO 를 승인으로 맞춘다 (po_state 를 쓰지 않는다).
UPDATE purchase_order
   SET po_approved    = true,
       po_approved_by = 'backfill-053',
       updated_at     = now()
 WHERE NOT deleted
   AND NOT po_approved
   AND (invoice_translator_id IS NOT NULL OR po_money_state IN ('부분정산', '정산완료'));

-- 2. 상태가 '취소' 인 PO 는 삭제 처리. 칸이 아직 있을 때만 (재실행 대비).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'purchase_order' AND column_name = 'po_state'
  ) THEN
    EXECUTE $q$
      UPDATE purchase_order
         SET deleted = true, updated_at = now()
       WHERE NOT deleted AND po_state = '취소'
    $q$;
  END IF;
END
$$;

DROP INDEX IF EXISTS ix_po_approval;
DROP INDEX IF EXISTS ix_po_state;

ALTER TABLE purchase_order DROP COLUMN IF EXISTS po_state;
ALTER TABLE purchase_order DROP COLUMN IF EXISTS po_state_dt;

CREATE INDEX IF NOT EXISTS ix_po_approval ON purchase_order (po_approved) WHERE NOT deleted;

COMMIT;
