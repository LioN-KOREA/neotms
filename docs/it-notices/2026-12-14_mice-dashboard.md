# 대시보드(MICE) 추가 — 새 권한 DASHBOARD_MICE_READ (db/043)

팀장님 요청(2026-12-14)으로 왼쪽 메뉴 '대시보드(MICE)'를 새로 만들었습니다.

## DB (dev 에 적용 완료)
- `db/043_mice_dashboard_permission.sql`
  - `ck_sys_role_permission` CHECK 목록에 `NEOTMS_PERMISSION_DASHBOARD_MICE_READ` 추가 (db/039 와 같은 방식으로 다시 만듦).
  - MICE 역할(role_name 'MICE')·MICE 속성 직원이 쓰는 역할에 미리 부여, 시스템관리자는 `sys_role_grant_all_permissions`.
- **새 표·열 없음**: 시트 문서는 대시보드(IMC) 표 `imc_dash_sheet` / `imc_dash_history`(db/037)에 `team = '@MICE'` 한 줄로 저장합니다.
- 다음 DB 파일 번호: 044.

## 백엔드
- `lambdas/neotms/nodejs/neotms/imcsheet/NeotmsMiceDashboard.ts` (새 파일)
  - `GET /api/v0/mice-dashboard?year=`, `PATCH /format`, `POST·GET /history` — 권한 DASHBOARD_MICE_READ.
  - 고치기는 MICE 역할·MICE 속성·시스템관리자만 (서버가 한 번 더 확인).
- `NeotmsImcDashboard.ts`: 서식 저장·수정 기록 함수가 문서 고르는 함수(resolver)를 받도록 바꿈 (IMC 동작은 그대로).
- CDK·비용 변경 없음.
