# 결제 > 정산 확인 개편 — 업체별 정산·이월금·PRCODE 없는 정산 (db/044, 2026-12-15)

팀장님 요청으로 결제 > 정산 확인 화면을 업체(고객사) 단위로 바꿨습니다. **DB 스키마 변경이 있습니다** (dev Supabase 에 적용 완료).

## DB — `db/044_customer_ledger.sql` (다시 실행해도 됨)

1. 새 표 `customer_ledger` — 업체 단위 장부
   - `kind = 'carry'`: 이월금 설정 (부가세 포함, 음수 = 미리 받은 돈), `method` 없음
   - `kind = 'settle'`: PRCODE 없이 등록한 정산 (`카드결제`/`계좌송금`, 정산일, 부가세 포함). 프로젝트에 붙지 않아 프로젝트 정산상태는 바뀌지 않음
   - 지우기는 `deleted` 표시만 (`deleted_at`, `deleted_by`)
2. `project_billing.amount_vat numeric(18,2)` 칸 추가 — 정산 등록 창에서 부가세 포함가로 넣은 정산액.
   공급가(`amount`)는 프로젝트 공급가:세액 비율로 바꿔 함께 저장합니다(프로젝트 잔액 계산은 예전 그대로 공급가).
   프로젝트 상세·수정창 입력은 공급가 그대로라 NULL — 읽을 때 같은 비율로 포함가로 바꿉니다.
   프로젝트 청구·정산 저장(줄 전체 다시 쓰기) 때 유형·방식·날짜·금액이 같은 줄은 옛 `amount_vat`·`created_at`·`created_by` 를 이어 붙입니다.

## API (`lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements.ts`, 정산 확인 권한)

| 경로 | 내용 |
|---|---|
| `GET /api/v0/settlements?basis=start\|end\|issue&from&to` | **응답 모양 바뀜** — 업체마다 한 줄 (전기 이월 매출/발행 기준, 매출·청구·카드·송금, 두 잔액, 상태 정산 완료/청구 대기/장기 미수, 영업담당자). 계산은 `customerSettlementModel.ts` (순수 함수, jest) |
| `GET /api/v0/settlements/entries?from&to&type&q` | 새 — 정산 등록 내역 (프로젝트 정산 줄 + 업체 장부) |
| `DELETE /api/v0/settlements/entries/{key}` | 새 — `b<id>` 프로젝트 정산 줄 삭제(정산상태 다시 계산) / `l<id>` 업체 장부 표시 삭제. **역할 '경지부'(경영지원부)와 시스템관리자** (2026-12-15 추가) |
| `POST /api/v0/settlements/carry` | 새 — 이월금 설정 `{customerId, amount, memo}` |
| `POST /api/v0/settlements/bulk` | **입력 바뀜** — 줄에 `customerName` 추가, `prjCode` 선택, `amount` 는 부가세 포함가. 결과 상태에 `noCustomer`·`ambiguous`·`noTarget` 추가 |

CDK·비용 변경은 없습니다. 목록은 매번 고객사·프로젝트·청구 줄 전체를 읽어 서버에서 합칩니다 (dev 4,704 업체·34 프로젝트 0.4초). 운영 데이터가 많아져 느려지면 SQL 집계로 옮기겠습니다.
