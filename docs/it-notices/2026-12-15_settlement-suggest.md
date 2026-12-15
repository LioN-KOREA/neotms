# 정산 등록 시트 PRCODE 추천 API 추가 (DB 변경 없음)

- 날짜: 2026-12-15 · 브랜치 dev/jaeyoon
- 새 경로: `POST /api/v0/settlements/suggest` (읽기 전용, 권한은 기존 정산 등록과 같음 — `mayHandleSettlements`)
  - 몸체: `{ rows: [{ customerName, amount }] }` (최대 1,000줄, amount 는 부가세 포함)
  - 응답: 줄마다 `picks: [{ prjCode, prjName, left, sales, by }]` — 그 업체(띄어쓰기·(주) 무시) 프로젝트 가운데
    남은 정산 잔액이 있고, **매출액(부가세 포함)** 또는 **남은 정산 잔액(부가세 포함)** 이 정산액과 1원 이하 차이인 것.
- 코드: `lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements.ts` (`SettlementSuggestSchema`·`judgeSuggest`·`suggestSettlementCodes`), 경로는 `neotms.handler.ts`.
- 기존 DB 함수 `neotms_project_billing_balance`·`neotms_project_sales_total`·`neotms_project_sales_vat` 를 그대로 씀. 스키마·CDK·비용 변경 없음.
