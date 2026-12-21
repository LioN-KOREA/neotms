-- =====================================================================
-- db/006_prjcat_l10n.sql  (팀장님 2026-12-21)
-- =====================================================================
-- 프로젝트 분야(PRJCAT)에 'L10N' 을 추가한다.
--
-- 템플릿 프로젝트 생성(frontend/src/features/projects/templates/templateRun.ts)은
-- 만드는 프로젝트의 대분류(project.prj_field)를 PRJCAT 에서 이름이 'L10N' 인 코드로
-- 찾는다. 그런데 PRJCAT 에는 L10N 이 없었고 (L10N 은 FIELD2 '대분류(영업방식)' 에만 있다),
-- 그래서 3/4 확인 단계에서 모든 줄이
--   "프로젝트 대분류 'L10N' 코드를 찾지 못했습니다."
-- 로 막혔다. 코드는 그대로 두고 빠진 값만 넣는다.
--
-- 값 한 줄 추가뿐이라 구조 변경은 없다. 다시 실행해도 안전하다.
-- =====================================================================
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES ('PRJCAT_000010', 'L10N', 'L10N', 'PRJCAT', 10, true)
ON CONFLICT (code) DO NOTHING;
