-- =====================================================================
-- 030_billing_files.sql — 정산 줄 첨부 파일 (2026-12-07, 팀장님 요청)
--
-- 프로젝트 청구·정산 탭에서 정산 유형이 '카드결제' 이면 견적서·결제 영수증을 끌어다 놓아 첨부한다.
-- 첨부는 [확인] 으로 저장되는 그 정산 줄에 붙고, 상세 '정산 확인' 란에서 [보기] 로 연다.
--
-- 줄은 저장할 때마다 통째로 지우고 다시 넣으므로(db/026) 파일 목록은 따로 표가 아니라 줄의 열로 둔다 —
-- 화면이 저장할 때 기존 줄의 파일 목록도 같이 보내 이어진다.
--   files: [{ "key": "billing/<project id>/…", "name": "영수증.pdf", "type": "application/pdf", "size": 12345 }, …]
-- 파일은 S3 첨부 버킷의 billing/ 아래 (그 접두어에는 만료 규칙이 없다 — 인프라 변경 없음).
--
-- 바뀌는 것: project_billing 에 열 하나. 다시 실행해도 안전하다.
-- =====================================================================

BEGIN;

ALTER TABLE project_billing ADD COLUMN IF NOT EXISTS files jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN project_billing.files IS
  'Attachments on a billing line (db/030): array of {key, name, type, size}. key is an S3 key in the attachment bucket under billing/<project id>/. Used for card-payment quotes and receipts.';

COMMIT;
