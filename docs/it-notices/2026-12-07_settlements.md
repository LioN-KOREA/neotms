# 백엔드 추가: 결제 > 정산 확인 · 정산 내역 일괄 등록 (DB 변경 없음)

팀장님 요청(2026-12-07)으로 **결제 > 정산 확인** 메뉴를 추가했습니다 (경영지원부 HR_MANAGEMENT 속성·시스템관리자, `mayProcessBilling`).

## 백엔드 (lambdas/neotms)

- 새 모듈 `neotms/projects/NeotmsSettlements.ts`:
  - `GET /api/v0/settlements?from&to&method&settle&q` — 세금계산서·나라빌 청구 줄(`project_billing`)이 있는 프로젝트를 프로젝트마다 한 줄로. 발행액·정산액·정산 잔액·정산상태는 기존 함수(`neotms_project_billing_balance`, `neotms_project_settle_state`, `neotms_project_settle_day`)로 계산.
  - `POST /api/v0/settlements/bulk {rows:[{prjCode, method, day, amount}], dryRun}` — 붙여넣은 정산 줄을 `project_billing`(kind='settle')에 더하고 `neotms_billing_sync_project` 로 상태를 맞춤. 한 트랜잭션, 대상 프로젝트 `FOR UPDATE` 뒤 잔액을 다시 계산해 넘는 줄·없는 PRCODE 줄은 빼고 저장. 최대 1,000줄.

## DB · 인프라

- **DB 구조 변경 없음, CDK 변경 없음.** 기존 `project_billing` 표와 함수만 씁니다.
