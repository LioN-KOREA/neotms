# DB 변경 db/045 — 해외 업체 외화 정산·이월금 등록 내역 (dev 적용 완료)

- 날짜: 2026-12-15 · 브랜치 dev/jaeyoon · 팀장님 요청 (결제 > 정산 확인 탭 4개로 개편)
- **스키마 변경 (db/045_settlement_fx.sql, dev Supabase 에 적용함, 다시 실행해도 됨)**
  - `project_billing` + `amount_fx numeric(18,2)`, `coin_code varchar(20) → currency` (CHECK: amount_fx 있으면 coin_code 필수, 0 이상)
  - `customer_ledger` + `amount_fx`, `coin_code`, `updated_at`, `updated_by` (CHECK: amount_fx 있으면 coin_code 필수)
  - 원화 칸(amount, amount_vat)은 지금처럼 채움 — 해외 업체 줄은 작업 환율(작업 원화 합 ÷ 외화 합, 없으면 fx_rate 최근값)로 바꾼 값.
- 국내/해외 구분 = `customer.cus_coin` (KRW·비어 있음 = 국내, 그 밖 = 해외).
- **새/바뀐 API** (모두 정산 확인 권한 `mayHandleSettlements`)
  - `GET /api/v0/settlements?scope=domestic|overseas` — 해외는 금액을 업체 통화로 (`coin`, `rateMissing` 추가)
  - `GET /api/v0/settlements/carries` · `PATCH /api/v0/settlements/carries/:id` (고치기 = 넣은 사람·경영지원부·시스템관리자)
  - `GET /api/v0/settlements/carry-coin/:id` (이월금 창 — 업체 통화)
  - `POST /api/v0/settlements/carry`·`/bulk` — 해외 업체면 금액을 그 통화로 받아 amount_fx·coin_code 도 저장
  - `GET /api/v0/settlements/entries` — 이월금 줄은 빠짐(이월금 등록 내역 탭으로), amount_fx·coin 추가
- 코드: `lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements.ts`, `customerSettlementModel.ts`(fxRates·toForeignInput·summarizeForeign). CDK·비용 변경 없음.
