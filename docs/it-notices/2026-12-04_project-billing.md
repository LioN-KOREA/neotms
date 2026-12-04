# [DB 변경] 프로젝트 청구·정산 표 추가 (db/026) · 진행상태 '완료' → '납품'

작성: 2026-12-04 · 브랜치 `dev/jaeyoon` · 적용 대상: dev Supabase (`lntfojvhdxggwmapxtln`)

## 무엇이 바뀌나

### DB — `db/026_project_billing.sql` (다시 실행해도 됨)
1. **새 표 `project_billing`**: 프로젝트의 청구 줄(kind=`bill`: 세금계산서/나라빌/현금영수증)과 정산 줄(kind=`settle`: 카드결제/계좌송금).
   - `amount` 는 공급가(원화). `NULL` = 전액 (일부 청구·정산이 아닌 줄 — 매출이 바뀌어도 따라감).
   - 화면이 저장할 때 그 프로젝트의 줄을 **통째로 지우고 다시 넣는다** (soft delete 없음).
   - CHECK: kind·method 조합, amount ≥ 0.
2. **함수 4개**
   - `neotms_project_sales_total(pid)` — 작업 `job_price_ksum` 합 (취소·삭제 제외)
   - `neotms_project_prepay_covered(pid)` — 선결제로 소진된 금액 (공급가 비율로 환산, `prepay_allocation.shortfall` 사용)
   - `neotms_project_billing_balance(pid, 'bill'|'settle')` — 잔액
   - `neotms_billing_sync_project(pid, actor)` — 저장 뒤 상태 맞추기:
     - 프로젝트 `prj_state`: 줄이 있으면 `청구·정산`, 정산 잔액 ≤ 0 이면 `종료`, 줄을 다 지우면 `납품` 으로 (취소 프로젝트는 그대로)
     - 작업 `job_state`: 청구 잔액 > 0 → `일부청구`, ≤ 0 → `전체청구`, 청구 줄이 없으면 `완료` 로 되돌림 (취소 작업은 그대로)
3. **데이터 변경**
   - `project.prj_state = '완료'` → `'납품'` (진행 상태 목록이 견적/진행/납품/보류/취소/청구·정산/종료 로 바뀜)
   - 옛 정산 칸(db/024 `prj_pay_method`·`prj_pay_day`) 값을 `project_billing` 줄로 옮김. **두 열은 남겨 두지만 더 쓰지 않음** (COMMENT 에 표시) — 운영 준비 때 지워도 됨.

### 백엔드
- `GET /api/v0/projects/:id/billing` (프로젝트 읽기 권한), `PUT /api/v0/projects/:id/billing` (프로젝트 수정 권한) — `projects/NeotmsProjectBilling.ts`. PUT 은 한 트랜잭션에서 지우기·넣기·`neotms_billing_sync_project`.
- `NeotmsProjectStates.ts`: `PROJECT_STATE_DONE` 이 `"납품"` (옛 값 `"완료"` 는 `PROJECT_STATE_DONE_LEGACY`), `청구·정산`·`종료` 추가. 대시보드의 "끝난 상태"(PROJECT_STATES_CLOSED)에 납품·청구·정산·종료·취소.
- PM 시트 진행상태 → 프로젝트 진행상태 연동(`PmProjectStateSyncOps`): '납품 완료' → `납품`, 그리고 프로젝트가 `청구·정산`/`종료` 면 시트 상태로 되돌리지 않음.
- 영업 시트 행(`SalesSheetRowsOps`)에 청구·정산 줄과 정산 잔액(LATERAL, `project_billing`)을 더함.
- `NeotmsJobStates.ts`: `일부청구`·`전체청구` 상수.

## 순서 주의
DB(026) 를 먼저 적용한 뒤 Lambda 를 배포해야 한다 — 영업 시트 쿼리가 `project_billing` 과 새 함수를 읽는다.

## CDK·비용
CDK(infra/) 변경 없음. 비용 변화 없음.
