-- 021: 고객사 담당자 비고 (팀장님 2026-12-02).
--
-- 고객사 등록창 아래에 담당자(이름·부서·직책·연락처·핸드폰·이메일·비고)를 줄로 쌓는다.
-- 담당자 표(customer_contact, 레거시 CUSTB_MGR)는 001 에 이미 있고, 비고 칸만 없었다.
--   * cus_mgr_note : 담당자 비고 (자유 글).
-- 지운 담당자는 행을 없애지 않고 active = false 로 둔다 — project.customer_contact_id 가 가리키는
-- 옛 담당자 기록이 끊기지 않게. 화면은 active = true 인 담당자만 보인다.
--
-- 다시 실행해도 된다.

ALTER TABLE customer_contact ADD COLUMN IF NOT EXISTS cus_mgr_note text;

COMMENT ON COLUMN customer_contact.cus_mgr_note IS
  'Free-text note about this contact, typed on the customer form (2026-12-02). New in 021; legacy CUSTB_MGR had no such column.';

CREATE INDEX IF NOT EXISTS customer_contact_customer_idx ON customer_contact (customer_id) WHERE active;
