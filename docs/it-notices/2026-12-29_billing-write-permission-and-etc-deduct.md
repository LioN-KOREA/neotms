# 2026-12-29 DB 변경 — '청구·정산 등록' 권한 신설 · PO 없는 지출 줄 8.8% 저장 (db/010)

12-24 에 '상의 뒤에 할 것' 으로 알려 드린 2건을 반영했습니다.

## DB (dev 적용)
`db/010_billing_write_and_etc_deduct.sql` — 다음 번호는 011 입니다.
- `ck_sys_role_permission` 에 `NEOTMS_PERMISSION_PROJECT_BILLING_WRITE` 추가
- 새 권한을 '프로젝트 수정' 권한이 있는 역할에 지급 (MICE 제외)
- MICE 역할에서 `PROJECT_BILLING_SECTION` 회수
- `ck_imc_sheet_line_deduct` 에 `'etc'` 추가

새 설치용으로 `001_schemas.sql`·`003_access_control.sql` 에도 같은 내용을 넣었습니다.

## 서버
- `PUT /projects/:id/billing`, `POST /projects/:id/billing/uploads` 의 권한이 '프로젝트 수정' 에서 '청구·정산 등록' 으로 바뀌었습니다.
- `GET` 은 그대로입니다. CDK 구성 변경 없음.

## 순서
운영에 옮길 때는 **010 을 먼저 적용한 뒤 코드를 배포**해야 합니다 (반대면 시스템관리자 외에는 청구 저장이 막힙니다).
