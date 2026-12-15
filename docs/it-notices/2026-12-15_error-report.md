# 오류 보고 기능 (db/047 error_report · 새 권한 ERROR_REPORT_READ · S3 error-report/)

- 날짜: 2026-12-15 (팀장님 요청)
- DB: `db/047_error_report.sql` (dev 적용)
  - 새 표 `error_report` — 보낸 사람·위치·내용·직전 행동 기록(actions jsonb, 최근 30)·오류 글(errors jsonb, 최근 20)·브라우저 정보(env jsonb)·캡처 키(shot_key)·처리(done/done_at/done_by/done_note).
  - 권한 `NEOTMS_PERMISSION_ERROR_REPORT_READ` 추가 (ck_sys_role_permission 다시 만듦), 시스템관리자 역할에 부여.
  - `staff_notice` 종류에 `error_report` 추가 — 새 보고가 오면 시스템관리자(역할 NEOTMS_SYSADMIN·권한 보유 역할·SUPERUSER 속성)에게 앱 알림.
- 서버: `errorreport/NeotmsErrorReport.ts`
  - `POST /api/v0/error-reports` (anyStaff) — 저장 + 캡처 presigned PUT (첨부 버킷 `error-report/YYYY-MM/…jpg`, 15분).
  - `GET /api/v0/error-reports?state=open|done|all`, `GET /:id` (캡처 presigned GET 5분), `PATCH /:id {done, note}` — 오류보고 권한(함수 안에서 검사).
  - `/me/badges` 에 `errorReports` (권한 있는 사람만).
- 저장소: 기존 첨부 버킷의 `error-report/` 접두어 — **만료 규칙 없음(계속 보관)**. CDK·버킷 설정 변경 없음. 캡처는 장당 수백 KB 정도.
- 화면: 머리줄 [오류 보고](로그아웃 왼쪽, html2canvas-pro 캡처·빨간 네모), 운영관리 > 오류보고(/admin/error-reports).
- 참고: 행동 기록은 브라우저 메모리에만 있다가 [전송] 때만 서버로 간다. 입력칸 값은 40자까지 적고 비밀번호 칸은 '(비밀번호)'.
