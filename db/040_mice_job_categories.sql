-- =====================================================================
-- 040 -- MICE 업무 분류 다섯 개 (팀장님 2026-12-10)
-- =====================================================================
-- 데이터만 넣는다 (표 구조 변경 없음). MICE 작업 등록창의 업무 분류는
-- 수출 · 연수 · 행사 · 홍보 · 회의 다섯 개만 보인다. IMC 작업 창은 예전 네 개
-- (온라인홍보·오프라인홍보·온오프라인홍보·행사운영)만 보인다 -- 화면이 고른다
-- (frontend/src/features/jobs/jobCategories.ts). 서버·DB 는 여전히 JOBCAT
-- 하나의 목록이고, 어떤 분류든 어느 업무 구분에나 저장할 수 있다.
-- 다시 실행해도 된다.
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('mice_export',    '수출', 'Export',    'JOBCAT', 11, true),
  ('mice_training',  '연수', 'Training',  'JOBCAT', 12, true),
  ('mice_event',     '행사', 'Event',     'JOBCAT', 13, true),
  ('mice_promotion', '홍보', 'Promotion', 'JOBCAT', 14, true),
  ('mice_meeting',   '회의', 'Meeting',   'JOBCAT', 15, true)
ON CONFLICT (code) DO NOTHING;
