-- =====================================================================
-- db/052_ceo_role_report.sql  (팀장님 2026-12-17, 대표님 지시 — 리포트 보강)
-- =====================================================================
-- 데이터만 넣는다 (구조 변경 없음 — 권한 이름 CHECK 도 그대로):
--   1. 역할 '대표자' (role_code CEO) 새로 추가.
--   2. 리포트(보고서) 보기 권한 REPORT_READ 를 대표자 · 경지부(경영지원부) 에 처음 부여.
--      (시스템관리자는 모든 권한을 가지고, L10N 은 이미 있다 — 같이 확인차 넣어도 충돌 없음.)
-- 이름이 달라진 역할은 역할 관리에서 손으로 켠다. 재실행해도 된다. 다음 DB 파일 번호: 053.
-- =====================================================================

BEGIN;

INSERT INTO sys_role (role_code, role_name, active, created_by)
VALUES ('CEO', '대표자', true, 'db/052')
ON CONFLICT (role_code) DO NOTHING;

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_REPORT_READ', 'db/052'
  FROM sys_role r
 WHERE r.role_code IN ('CEO', 'NEOTMS_SYSADMIN', 'L10N')
    OR trim(r.role_name) = '경지부'
ON CONFLICT (role_id, permission) DO NOTHING;

COMMIT;
