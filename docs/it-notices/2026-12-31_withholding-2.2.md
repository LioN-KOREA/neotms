# 원천징수 3.3% → 2.2% (2027-01-01 지급분) — 서버·데이터 변경

- 표 구조 변경 없음, CDK·비용 변경 없음.
- 서버: PO 지급 처리(`settlePurchaseOrder`, PO 수정)에서 지급일 기준 세율로 `po_tax`·세액을 다시 계산해 저장 (`purchase-orders/NeotmsWht.ts`). 미지급 → 지급으로 바뀔 때만, 원화만. 소액부징수는 없앰.
- 데이터: `db/repair_translator_ictax_22.sql` 를 dev 에 적용 — 번역가 `tran_ictax` 'ICTAX_000002'/'3.3' → '2.2' (약 3,300명).
- **부탁:** 옛 DB 를 다시 올리면 위 repair SQL 도 다시 적용해 주세요. ETL 이 번역가 세율을 다시 'ICTAX_000002' 로 넣지 않는지 확인 부탁드립니다.
- **참고:** 2026-12-31 오전 dev DB 의 `imc_dash_sheet`·`imc_dash_history`·`imc_sheet_format` 이 비어 있어 카카오 시트를 다시 넣었습니다.

## 추가 (2026-12-31 오후): 번역 PO·인보이스 원천징수 자동 계산

- 화면(`frontend/src/features/purchaseorders/poTax.ts`)에서 번역가 `tran_ictax` 와 지급일로 `po_tax`·`po_tax_price`·`po_tax_sum` 을 채워 저장합니다 (등록·수정·일괄·복제·번역가 교체). 인보이스 발행 때 `inv_tax` 도 채웁니다.
- **뜻이 바뀜:** `invoice_translator.inv_sum` 은 이제 세액을 뺀 Total(세후)입니다. 결제 정산과 함께 자동 발행할 때 `inv_mo_sum`(세후)·`inv_mo_tax` 도 채웁니다. ETL 이 `inv_sum` 을 채운다면 같은 뜻인지 확인해 주세요.
- 서버: 하이웍스 품의서의 누적 지출(`NeotmsApprovalDocument.dbops.ts`)에서 번역 PO 는 `po_tax_sum`(세후) 대신 원화 원가(세전)를 더합니다.
- DB 구조 변경 없음.

## 확인 부탁 (2026-12-31)

- `test/neotms.droppedtables.test.ts` 가 읽는 `db/repair_drop_obsolete_tables.sql` 이 dev/james(1c43396) 에 없어 테스트 1건이 실패합니다. 파일 커밋 부탁드립니다.

## 추가: 부가세 대상(-10·10)과 해외 거주자 (2026-12-31)

- 번역가 `tran_ictax` -10(ICTAX_000005) = 부가세 10% 더함(`po_tax=-10`, `po_tax_price` 음수), 10(ICTAX_000004) = 뺌. 옛 TMS 저장 방식 그대로. `inv_tax` 도 같은 부호.
- `tran_ictax` 가 NULL/빈 값이면 해외 거주자로 보고 떼지 않습니다. DB 데이터는 바꾸지 않았습니다.
- 서버: `poTax` 입력이 음수(-10)를 받도록 `TaxRateSchema` 추가 (`neotms.schemas.ts`).

## 추가: 정산 지급액 · 승인일 검색 (2026-12-31)

- 일괄 정산의 `po_money_price` 기본값이 세전 총액 → **실제 보내는 돈**(세금 반영)으로 바뀌었습니다. 이미 정산된 데이터는 그대로입니다.
- PO 목록 API 에 `approvedFrom`·`approvedTo`(한국 날짜, 승인된 PO 만) 추가. DB 변경 없음.
- **참고:** dev 의 승인 PO 207,036건 중 158,876건은 `po_approved_at` 이 비어 있습니다(옛 데이터). 승인일 열은 `-`, 승인일 검색에는 나오지 않습니다. 옛 승인일이 원본에 있다면 ETL 보완이 필요합니다.
