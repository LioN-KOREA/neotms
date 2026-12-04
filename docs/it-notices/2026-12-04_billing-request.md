# [DB 변경] 청구 요청 표 추가 (db/027) · 청구상태/정산상태 · 진행상태에서 청구·정산/종료 제거

작성: 2026-12-04 · 브랜치 `dev/jaeyoon` · 적용 대상: dev Supabase (`lntfojvhdxggwmapxtln`, 적용 완료)

## 무엇이 바뀌나

### DB — `db/027_billing_request.sql` (다시 실행해도 됨)
1. **새 표 `billing_request`**: 영업담당이 프로젝트의 [청구] 로 경영지원부에 보내는 청구 요청.
   - `method` 세금계산서/나라빌/현금영수증/카드결제, `amount` 공급가(원화, > 0), `due_day` 요청 일정(비워도 됨), `memo`
   - `state` 요청 → 발행 → 입금 (카드결제는 요청 → 입금), 또는 반려. 처리 정보(발행일·승인번호·입금일·입금액·반려 사유·처리자) 열.
   - soft delete(`deleted`) — 지우는 화면은 아직 없음.
2. **`project_billing.request_id`** (FK, ON DELETE SET NULL): 청구요청 처리로 생긴 청구·정산 줄.
3. **함수**
   - `neotms_project_billing_due(pid)` = 매출 − 선결제 소진 (0 아래로 안 감)
   - `neotms_project_requested(pid)`, `neotms_project_issued(pid)`, `neotms_project_sales_vat(pid)`
   - `neotms_project_bill_state(pid)` → NULL(미청구)·일부 청구 요청·전체 청구 요청·일부 발행·전체 발행
   - `neotms_project_settle_state(pid)` → NULL(미정산)·일부 정산·전체 정산 (선결제 소진 포함)
   - `neotms_project_settle_day(pid)` 마지막 정산일
   - `neotms_billing_sync_project` 바꿈: **이제 작업 `job_state`(일부청구/전체청구)만** 맞추고 프로젝트 `prj_state` 는 건드리지 않음.
   - 청구상태·정산상태는 **저장하지 않고 읽을 때 계산** (작업 금액·선결제가 바뀌어도 늘 맞게). 프로젝트 목록·상세·영업 시트 행에서 행마다 부름.
4. **데이터 변경**: `project.prj_state IN ('청구·정산','종료')` → `'납품'` (dev 1건). 진행 상태는 견적/진행/납품/보류/취소 다섯 개로.
5. **`staff_notice`**: `project_id` 열 추가, kind 에 `billing_request`·`billing_issued`·`billing_reject` 추가 (CHECK 다시 만듦).

### 백엔드
- `projects/NeotmsBillingRequest.ts` (새 파일)
  - `POST /api/v0/projects/:id/billing-requests` (PROJECT_READ + 매니저가 영업담당 역할 `SALES_MGR`·시스템관리자만 허용)
    - 한 트랜잭션: 프로젝트 잠금 → 남은 금액(매출 − 선결제 소진 − 기존 요청) 넘으면 400 → 넣기 → 경영지원부(HR_MANAGEMENT 속성) 전원에게 앱 알림
    - 트랜잭션 뒤 메일(선택): **요청자 본인의 하이웍스 계정**(저장 계정 또는 입력)으로 경영지원부 메일 주소에 발송. 메일 실패는 요청을 막지 않고 응답에 이유만 실음.
  - `GET /api/v0/billing-requests` (anyStaff + 매니저가 경영지원부·시스템관리자만) — 조건 state·from·to·method·q, 최대 1000행
  - `PATCH /api/v0/billing-requests/:id` (같은 게이트) — action issue/card/paid/reject/undo/note. 발행·입금은 `project_billing` 줄을 넣고(되돌리기는 지움) 작업 상태 동기화, 요청자에게 알림(발행·결제 완료, 반려).
- `NeotmsProjectBilling.ts`: GET 응답에 requested·salesVat·billState·settleState·requests 추가, 저장 줄에 `requestId` 유지.
- `NeotmsProject.dbops.ts`: 프로젝트 행에 `prjBillState`·`prjSettleState` (함수 호출).
- `NeotmsPmSheet.dbops.ts`: 영업 시트 행에 billState·settleState·settleDay, 알림에 projectId, 시트→프로젝트 진행상태 연동의 청구·정산/종료 예외 제거.
- `NeotmsProjectStates.ts`: `PROJECT_STATE_BILLING`·`PROJECT_STATE_ENDED`·`PROJECT_STATES_BILLING` 제거.

## 순서 주의
DB(027) 를 먼저 적용한 뒤 Lambda 를 배포해야 한다 — 새 함수·표를 읽는다. (dev 는 적용 완료, 지금 배포된 이전 Lambda 와도 함께 돌아감.)

## CDK·비용
CDK(infra/) 변경 없음. 비용 변화 없음 (메일은 기존 하이웍스 직접 발송 경로).
