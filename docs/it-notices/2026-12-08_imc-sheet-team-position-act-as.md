# IMC 업무 워크시트·사용자 팀/직위·시스템관리자 계정 전환 (db/033, 인증 가드 변경)

팀장님 요청 (2026-12-08). dev 에만 적용·배포. 진우 님 확인 부탁드립니다.

## 1. DB — `db/033_staff_team_imc_sheet.sql` (dev `lntfojvhdxggwmapxtln` 적용 완료, 다시 실행해도 안전)

- `staff.mgr_team text` 추가 (팀, 직접 입력). 기존 행은 빈 값.
- `staff.mgr_position` 은 그대로, 이제 사용자 관리 화면(관리자)이 `매니저 / 파트장 / 팀장 / 이사 / 대표` 중 하나를 쓴다. 옛 값('PM' 등)은 지우지 않았다. 서버 `StaffAdminUpdateSchema` 에 `team`, `position`(picklist) 추가 — 관리자 쓰기 열이 `role_id, active` 에서 `role_id, active, mgr_team, mgr_position` 이 됨 (테스트도 고침).
- 새 표 `imc_sheet_line` — IMC 업무 워크시트의 'PO 없는 지출 줄'. `project_id` (CASCADE), `job_id`, `po_id` (SET NULL, 부분 유일 인덱스), 금액·날짜·공제 분류(`vat|wht|none` CHECK).

## 2. 새 API — `lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcSheet.ts` (모두 WORKSPACE_READ + 매니저 안 검사)

- `GET /api/v0/imc-sheet/people`, `GET /api/v0/imc-sheet/projects?staffId=`, `GET /api/v0/imc-sheet/projects/:id`
- `POST /api/v0/imc-sheet/projects/:id/lines`, `PATCH|DELETE /api/v0/imc-sheet/lines/:id`
- 보기: IMC 속성 또는 시스템관리자. 고치기: 관리자, 또는 IMC 직원 중 그 프로젝트 PM(총괄·추가·작업 담당)이거나 직위 팀장 이상 (`mayEditImcSheet`).

## 3. 인증 가드 — 시스템관리자 계정 전환 (`auth/NeotmsAuthGuard.ts`)

- 요청 헤더 `X-Neotms-Act-As: <staff id>` (CORS 허용 헤더에 추가). **진짜 호출자를 토큰으로 먼저 확인한 뒤**, 그 사람이 시스템관리자(역할 `NEOTMS_SYSADMIN` 또는 슈퍼유저)일 때만 그 직원으로 caller 를 다시 만든다(`resolveActAs`). 관리자가 아닌 사람이 보내면 403.
- 전환된 caller 는 대상의 역할 권한·속성으로 만들고, `isSuperuser` 는 대상 속성으로만 판단(관리자의 bootstrap authority 를 물려받지 않음). `caller.actingAs` 에 진짜 관리자.
- 전환 중 요청마다 `console.warn("NEOTMS ACT-AS: <관리자 mgr_id> (staff n) is acting as <대상 mgr_id> (staff m).")` — 전환 중 만든 기록의 `created_by` 는 대상 사람이므로 이 로그가 진짜 작성자 기록이다.
- 전환 중에는 하이웍스 자격 읽기·저장·삭제를 막는다(`NeotmsHiworksManager` — 남의 메일함으로 실제 메일이 나가지 않게).
- `GET /api/v0/me` 도 헤더를 보고 대상의 프로필 + `actingAs`, `mayActAs`, (거절 시) `actAsRefused` 를 준다.
- 화면: sessionStorage(탭 단위)에 대상 번호를 두고 모든 API 호출에 헤더를 붙인다. 레일 '내 정보' 밑 [계정 전환] / 전환 중 [계정 복귀] + 머리줄 주황 띠.

## 4. 그 밖

- `jobs/NeotmsJob.dbops.ts` `readSubtasks` 가 `realVatIncl` 을 읽지 않던 것 고침 (저장은 되는데 다시 열면 공급가로 보였음).
