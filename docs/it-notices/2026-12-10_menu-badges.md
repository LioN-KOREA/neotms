# 메뉴 숫자 배지 — GET /api/v0/me/badges 추가 (DB 변경 없음)

팀장님 요청 (2026-12-10). 왼쪽 메뉴에 "처리 안 한 일" 숫자 배지를 단다.

## 서버
- 새 API `GET /api/v0/me/badges` (anyStaff, 읽기 전용) — `lambdas/neotms/nodejs/neotms/profile/NeotmsBadges.ts`.
- **DB 구조 변경 없음.** 기존 표(job_handover, invoice_submission(_line), project, job, billing_request)와 db/027 함수 `neotms_project_bill_state` 만 읽는다.
- 돌려주는 값
  - `handover`: 나에게 온 작업 인계 중 최신 행이 대기(status 0) — 재인계 포함 (기존 PendingHandoverCountOps 와 같은 조건)
  - `invoiceConfirm`: 다른 PM 이 나에게 보낸 인보이스 줄 확인요청
  - `salesUnhanded`: 내가 영업담당(prj_mgr_id)인 '진행' 프로젝트(IMC 제외) 중 인계 안 된 작업(인계 없음·거부·수정 요청)이 있는 것
  - `salesUnbilled`: 내가 영업담당인 '납품' 프로젝트 중 청구 요청이 없거나 일부만 한 것
  - `billingRequests` / `invoices`: 역할 이름이 '경지부'(또는 '경영지원부')인 사람에게만 — '요청' 상태 청구 요청 수, '제출' 상태 인보이스 수. 다른 사람은 null.

## 호출 수(비용)
- 화면이 1분마다 한 번 부른다(배경 탭 포함 — 기존 /me/notices 와 같은 주기).
- 저장·처리(mutation) 성공 뒤 1.5초 모아 한 번 더 부른다.
- 쿼리는 count(*) 몇 개 — 기존 인덱스(job_handover_to_idx, billing_request_state_idx, invoice_submission_state_idx, invoice_submission_line_req_idx) 로 충분.

## 화면
- `frontend/src/shared/menuBadges.ts`(메뉴별 숫자), `apis/badges.api.ts`, `NeotmsApp.tsx` 레일·2차 메뉴 배지, `AppRoot.tsx` MutationCache.
- 시험 `test/neotms.menubadges.test.ts`.
