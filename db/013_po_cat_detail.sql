-- =====================================================================
-- 013_po_cat_detail.sql — PO 의 CAT 분량 표 (2026-11-25, 팀장님 요청)
--
-- PO 등록 창의 'CAT 분량' 표: 반복 / 100% / 95% / 85% / 75% / 50% / 일치없음 일곱 구간의 단어 수와,
-- 그때 적용한 가중치(%)를 함께 저장한다. 소계 = round(단어 × 가중치), 합계 = 소계의 합이고, 합계가
-- PO 의 물량(단위 '단어')이 된다.
--
-- 가중치는 이 표에서 고칠 수 없다 — 번역가에게 저장된 값을 쓴다(db/054 translator_cat_tool).
-- 그래도 저장 당시의 값을 같이 적어 두는 것은, 나중에 그 번역가의 가중치가 바뀌어도 이미 발행한
-- PO 의 계산이 그대로 읽히게 하려는 것이다.
--
-- (2026-11-25 당시에는 담을 곳이 없어 코드에 박힌 기본값을 썼고, 번역가 '[거래처] Taijia' 하나만
--  이름으로 예외를 두었다. db/054 가 표를 만들고 db/056 이 그 값을 옮기면서 예외는 없어졌다.)
--
--   { "words": [반복, 100, 95, 85, 75, 50, 일치없음], "weights": [10, 0, 30, 30, 30, 30, 100] }
--
-- 기존 po_cat_use / po_cat_word / po_cat_mid / po_cat_stotal 도 계속 채운다(일치없음 단어 / 95~50%
-- 단어 합 / 가중 합계) — 그 칸을 읽는 화면·보고가 그대로 돌아가게.
--
-- 기본값 없는 nullable 열 하나 — 기존 데이터는 바뀌지 않는다. 다시 실행해도 안전하다.
-- =====================================================================

BEGIN;

ALTER TABLE purchase_order
  ADD COLUMN IF NOT EXISTS po_cat_detail jsonb;

COMMENT ON COLUMN purchase_order.po_cat_detail IS
  'CAT analysis table of the PO form: {"words":[rep,100,95,85,75,50,new],"weights":[...%]}. Subtotal per band = round(words * weight / 100), total = sum of subtotals = the PO volume in words. Weights are stored as applied so a later change of the defaults does not alter issued POs. po_cat_word / po_cat_mid / po_cat_stotal keep being filled (new words / 95-50% words / weighted total).';

COMMIT;
