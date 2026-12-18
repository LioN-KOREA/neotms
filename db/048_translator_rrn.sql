-- =====================================================================
-- db/048_translator_rrn.sql  (팀장님 2026-12-18)
-- =====================================================================
-- translator.tran_dup 의 설명을 실제 내용에 맞춘다.
--
-- 레거시 TRAN_DUP 은 '다른 표기' — 같은 사람이 "김민수 / Minsu Kim / M. Kim" 으로 중복 등록되는
-- 것을 막는 메모 — 였고 주석도 그렇게 적혀 있었다. 실제 운영에서는 **주민등록번호만** 적는
-- 칸으로 쓰고 있다. 화면 라벨은 '주민등록번호' 로 바꿨고, 이 파일은 DB 쪽 설명을 맞춘다.
--
-- 칼럼 이름(tran_dup)은 바꾸지 않는다. 레거시 자연키 수준으로 굳어 있어 ETL·인덱스·주석이
-- 한꺼번에 움직여야 하는데, 얻는 것은 이름뿐이다. 설명이 정확하면 다음 사람이 헷갈리지 않는다.
--
-- 데이터는 건드리지 않는다. 주석만 바꾼다. 재실행해도 된다. 다음 DB 파일 번호: 049.
--
-- ---------------------------------------------------------------------
-- 남아 있는 것 — 이 파일은 설명만 고쳤다
-- ---------------------------------------------------------------------
-- 적는 내용이 '다른 이름' 에서 '주민등록번호' 로 바뀌었으면 다루는 방식도 달라져야 하는데,
-- 아래 셋은 아직 옛 상태 그대로다. 결정이 필요해 여기 적어 둔다.
--
--   1. 검색 대상에 들어 있다. TRANSLATOR_SEARCH_COLUMNS 에 t.tran_dup 이 있어서, 번역가
--      검색창에 숫자를 넣으면 주민등록번호에 LIKE 로 걸린다. 앞자리만 넣어도 걸리므로
--      찾는 기능이 아니라 훑는 기능이 된다.
--   2. 목록에 그대로 인쇄된다. 번역가 목록에서 이름 아래 줄에 값이 그대로 나온다 —
--      번역가 조회 권한이 있는 사람 모두가 한 화면에서 전부 본다.
--   3. 평문이다. text 그대로 저장한다. 개인정보 보호법 24조의2 는 고유식별정보를
--      암호화해 저장하도록 하고 있고, 주민등록번호에는 예외가 없다.

BEGIN;

COMMENT ON COLUMN translator.tran_dup IS
  'Legacy TRAN_DUP. Named for its legacy use (duplicate-check alias: alternate spellings and romanisations of one person). IN PRACTICE THIS COLUMN HOLDS THE TRANSLATOR''S 주민등록번호 (Korean resident registration number) AND NOTHING ELSE -- confirmed by the team 2026-12-18, and the console labels it 주민등록번호. Treat it as 고유식별정보 under PIPA Art. 24-2: it is still stored as plain text, still listed in TRANSLATOR_SEARCH_COLUMNS (so the free-text translator search runs LIKE over it), and still printed in the translator list screen. Those three predate the relabelling and are open decisions, not settled design. The column name is kept because the legacy name is load-bearing in the ETL.';

COMMIT;
