# 결제 화면의 PO 승인 권한 분리 (DB 변경 db/048)

- 날짜: 2026-12-16 · 팀장님 요청. dev 에 적용했습니다.
- `db/048_payment_po_approve.sql`: `ck_sys_role_permission` 에 `NEOTMS_PERMISSION_PAYMENT_PO_APPROVE` 추가,
  그때 `PO_APPROVE` 와 `PAYMENT_PO_READ` 를 함께 가진 역할에 한 번 부여, 시스템관리자에 전부 부여. 다음 DB 049.
- 화면: 결제 > PO 승인·정산의 승인·미승인·품의 = 새 권한. 업무 화면 승인 = 기존 `PO_APPROVE`.
  정산·미정산 = `INVOICE_UPDATE`, 인보이스 발행 = `INVOICE_CREATE` (권한별로 따로 보임).
- **서버 한계**: 승인 API 는 한 길(`PATCH /purchase-orders/:id/approval`)이라 둘 중 하나면 통과합니다. 분리는 화면 기준입니다.
