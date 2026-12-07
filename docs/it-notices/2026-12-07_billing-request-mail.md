# 청구 요청 메일 — 화면에서 만든 제목·본문을 그대로 발송 (2026-12-07)

DB 변경 없음. 백엔드 입력 항목만 추가됐습니다.

- `POST /api/v0/projects/{id}/billing-requests` 입력에 선택 항목 `mailSubject`(최대 500자)·`mailHtml`(최대 500,000자) 추가.
  - 값이 있으면 서버는 기존 `composeBillingRequestMail` 대신 이 제목·본문을 요청자 하이웍스 계정으로 그대로 보냅니다. 없으면 예전 양식(대체용).
  - 화면(청구 요청 창)이 팀장님 양식(인사·방식 문장·프로젝트 코드/매출액/요청액/비고·서명)으로 만들고, [메일 미리보기]에서 고칠 수 있습니다.
- 앱 알림과 대체 메일의 날짜 이름: `발행일/결제일` → `발행요청일/결제요청일`.
- 관련 파일: `lambdas/neotms/nodejs/neotms/projects/NeotmsBillingRequest.ts`, `frontend/src/features/projects/billingRequestMail.ts`, `BillingRequestModal.tsx`.
