# DB 변경: 인보이스 확인·제출 (db/029_invoice_submission)

팀장님 요청(2026-12-07)으로 **업무 > 인보이스 확인·제출** 메뉴와 경영지원부의 **결제 > 번역가 인보이스 › 제출된 인보이스** 란을 추가했습니다.

## DB (dev `lntfojvhdxggwmapxtln` 에 적용)

- 새 표 `invoice_submission` — PM 이 올린 벤더 인보이스 한 장 (원본 파일 S3 키, 벤더명, 통화, 합계, 상태 `작성중·제출·지급완료·일부지급·지급보류`, 지급일·지급액·메모, 돌려보낸 사유).
- 새 표 `invoice_submission_line` — 그 인보이스의 PO 한 줄 (`po_id` FK, 인보이스에 적힌 금액, 확인 상태 `미확인·확인요청·확인`, 확인한 사람, 확인요청 받은 사람). `UNIQUE (submission_id, po_id)`.
- `staff_notice.kind` CHECK 에 `invoice_check`, `invoice_submit`, `invoice_return`, `invoice_paid` 추가.
- 기존 표의 열은 바꾸지 않았습니다. `purchase_order` 의 지급 상태(`po_money_state`)도 이 기능에서는 건드리지 않습니다.
- 파일은 다시 실행해도 안전합니다 (`IF NOT EXISTS`, CHECK 는 DROP 후 다시 추가).

## 백엔드 (lambdas/neotms)

- 새 모듈 `neotms/invoicesubmit/NeotmsInvoiceSubmission.ts`, 라우트 `/api/v0/invoice-submissions`:
  - `POST /match` (PO 번호 → PO 찾기, 정확한 번호로만·범위 제한 없음 — 다른 PM 의 PO 확인요청 때문), `POST /uploads` (S3 presigned PUT),
  - `GET` (`box=mine|requested|finance`), `POST` (작성중으로 저장), `PATCH /:id` (확인·확인요청·제출·지급 처리 등), `GET /:id/file` (원본 1분짜리 presigned GET).
- 경영지원부 판단은 청구 요청과 같은 `mayProcessBilling` (HR_MANAGEMENT 속성·시스템관리자).
- [제출·메일송부] 는 요청한 사람의 하이웍스 계정으로 메일을 보내고 원본 파일을 S3 에서 읽어 첨부합니다 (`hiworksSendEmail` 의 files).

## 인프라·비용

- **CDK 변경 없음.** 원본 파일은 기존 첨부 버킷(`…-attachments-…`)의 새 접두어 `invoice/` 아래에 둡니다. 그 버킷의 만료 규칙은 `tmp/`·`po-request/` 접두어에만 걸려 있어 `invoice/` 파일은 지워지지 않습니다 (API 함수는 이미 그 버킷에 읽기·쓰기 권한이 있음).
- 인보이스 글자 읽기(PDF·엑셀·스캔본 OCR)는 **브라우저 안에서** 합니다 (pdf.js, tesseract.js — 프런트엔드 패키지 `pdfjs-dist`, `tesseract.js` 추가). OCR 인식 데이터는 처음 쓸 때 tesseract.js 기본 CDN(jsdelivr)에서 내려받습니다. 서버 비용은 늘지 않습니다.
- 운영으로 옮길 때 `invoice/` 파일의 보관 기간(지금은 무기한)을 정해 주시면 좋겠습니다.
