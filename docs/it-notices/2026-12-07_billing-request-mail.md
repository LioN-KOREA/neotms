# 청구 요청 메일 — 화면에서 만든 제목·본문을 그대로 발송 (2026-12-07)

DB 변경 없음. 백엔드 입력 항목만 추가됐습니다.

- `POST /api/v0/projects/{id}/billing-requests` 입력에 선택 항목 `mailSubject`(최대 500자)·`mailHtml`(최대 500,000자) 추가.
  - 값이 있으면 서버는 기존 `composeBillingRequestMail` 대신 이 제목·본문을 요청자 하이웍스 계정으로 그대로 보냅니다. 없으면 예전 양식(대체용).
  - 화면(청구 요청 창)이 팀장님 양식(인사·방식 문장·프로젝트 코드/매출액/요청액/비고·서명)으로 만들고, [메일 미리보기]에서 고칠 수 있습니다.
- 앱 알림과 대체 메일의 날짜 이름: `발행일/결제일` → `발행요청일/결제요청일`.
- 관련 파일: `lambdas/neotms/nodejs/neotms/projects/NeotmsBillingRequest.ts`, `frontend/src/features/projects/billingRequestMail.ts`, `BillingRequestModal.tsx`.

## 추가 (같은 날) — 받는 사람·참조·숨은 참조
- 같은 입력에 선택 항목 `recipients`(최대 20)·`cc`·`bcc`(각 최대 30, 메일 주소 검사) 추가.
- `recipients` 가 있으면 그 주소로 보내고(창 기본값 `biz@lion-korea.com`), 비어 있으면 예전처럼 경영지원부(HR_MANAGEMENT) 직원 메일로 보냅니다. 앱 알림은 그대로 경영지원부 직원에게.
- `hiworksSendEmail(…, recipients, bcc, cc, …)` 인자 순서(숨은 참조가 먼저)에 맞췄습니다.

## 추가 (같은 날) — 청구 요청 목록에 프로젝트 매출
- 청구 요청 행(`GET /billing-requests`, 프로젝트 청구 정보의 requests)에 `salesTotal`(= `neotms_project_sales_total`) 읽기 전용 열 추가. DB 변경 없음.
