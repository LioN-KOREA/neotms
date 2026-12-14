# 품의 기안 — 품의서(지출/예산) 엔드포인트 추가 (2026-12-14)

팀장님 요청으로 IMC·MICE 프로젝트 상세에서 하이웍스 **품의서(지출/예산)** (양식 번호 16540) 를 올리는 기능을 넣었습니다. DB 스키마·CDK 변경은 없습니다.

## 바뀐 것
- 새 엔드포인트 (권한: `PO_READ` 또는 `INVOICE_READ` — 지출결의서와 같음)
  - `POST /api/v0/purchase-orders/approval-document/preview` — `{ poIds }` → 기본 제목·글·금액. 하이웍스 로그인 없음.
  - `POST /api/v0/purchase-orders/approval-document` — 제목·글(과업명·사용 목적·줄별 날짜/거래처/결제방법·첨부파일 줄)·결재선 → 하이웍스 결재 등록.
- 새 파일: `lambdas/.../hiworks/NeotmsApprovalDocument.ts` (조회·제출), `lambdas/.../purchase-orders/NeotmsPoApprovalDocument.ts` (문서 HTML, jest `test/neotms.approval-document.test.ts`).
- 진우 님 `NeotmsCompanyDocument.ts` 는 고치지 않았습니다 — `APPROVAL_ROLES`·`documentTitle` 만 import, 로그인 도우미·역할 매핑은 새 파일에 따로 두었습니다.

## 지출결의서와 같은 원칙
- PO 는 행 범위(PoGetOps)로 먼저 읽고(못 보면 404), IMC·MICE PO 만 받습니다.
- 금액(지출금액·총 예산=작업 job_price_ksum·누적 사용 금액=그 작업 PO 공급가 합계·잔여)은 서버가 읽고, 화면은 글만 보냅니다. 모든 글은 이스케이프.
- 공급가: 공제방식 10(부가세 공제)은 po_price_sum, 3.3%·미공제는 po_tax_sum.
- 저장된 하이웍스 계정만, 결재자는 제출 때 다시 불러와 맞춤, 기안 부서는 로그인 세션 기준.

## 확인 부탁
- `postCompanyDocumentForApproval` 의 `pDocumentType=remittance` 를 품의서 양식(16540)에도 그대로 씁니다. 품의서에 다른 값이 필요하면 알려 주세요.

## 지출상세내역 품의 진행 표시 (같은 날 추가)
- 품의 제출이 성공하면 서버가 그 MICE PO 들의 지출상세내역 '품의 진행' 칸을 '완료' 로 적습니다: `imc_sheet_format.data.cells['po:<PO id>:ext'].v = {"approval":"완료"}` (서식·메모는 유지, 시트 편집 권한과 무관 — 결재를 올린 기록). 표 구조 변경 없음.
- 표시에 실패해도 결재 문서는 이미 올라갔으므로 오류로 돌려주지 않고 로그만 남깁니다 (`marked` 가 빈 배열).
- 시트 쪽: 지출상세내역 M열 PO 줄 = [품의 기안] 단추(올린 뒤 '✓ 품의 완료'), 행·칸 여러 개 골라 우클릭 → '품의 기안'.
