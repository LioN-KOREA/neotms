# 한 PO 를 여러 인보이스에 넣기 — invoice_po 연결 표(db/004)와 인보이스 지급 상태 자동 계산

- 날짜: 2026-12-21 (팀장님 요청, 진우 님 안내에 따라 새 변경 파일은 `db/004`)
- **DB 변경: 있음** — `db/004_invoice_po.sql` 새 표 `invoice_po (invoice_id, po_id)` (PK 두 칸, `ON DELETE CASCADE`, `ix_invoice_po_po`).
  기존 `purchase_order.invoice_translator_id` 가 있는 PO 는 모두 이 표로 옮긴다(원래 칸은 지우지 않음). dev DB 에는 적용 완료(기존 인보이스 0건이라 옮긴 연결 0건). **코드 배포보다 먼저 적용해야 한다.**
- `purchase_order.invoice_translator_id` / `inv_code` / `inv_dt` 는 **가장 최근에 연결된 인보이스의 표시용 사본**으로 그대로 둔다(PO 목록의 '발행' 표시가 읽음). 진짜 관계는 `invoice_po`.
- 백엔드(`lambdas/neotms/.../purchase-orders/NeotmsPurchaseOrder.dbops.ts`, `invoices/NeotmsInvoice.dbops.ts`):
  - `PoInvoiceAssignOps` — 이미 다른 인보이스에 있는 PO 도 막지 않는다(`invoice_po` INSERT + 표시 사본 갱신, CTE 한 문장).
  - `PoInvoiceDetachOps` — 연결을 지우고, 표시 사본이 이 인보이스를 가리키던 PO 는 남은 가장 최근 인보이스로 옮기거나 비운다.
  - 인보이스의 PO 수·합계·보이는 범위·PO 목록 `invoiceTranslatorId` 필터가 `invoice_po` 를 읽는다.
  - **인보이스 지급 상태는 읽을 때 PO 들의 `po_money_state` 에서 계산한다**(`invMoneyStateSql`): 모두 정산완료 → 정산완료, 하나라도 정산완료·부분정산 → 부분정산, 아니면 미정산. PO 가 없는 옛 인보이스만 저장된 `inv_mo_state` 로 되돌아간다. 목록의 지급 필터도 같은 식을 쓴다.
- 화면: 인보이스 발행 창의 '지급' 드롭다운 삭제(자동 계산), 이미 인보이스가 있는 PO 도 담을 수 있음.
- CDK·비용 변경: 없음.
- 시험: dev DB 에서 되돌리는 시험 트랜잭션으로 확인(같은 PO 두 인보이스, 상태 계산 4가지, 해제 뒤 표시 사본 이동). 결과는 모두 기대대로.
