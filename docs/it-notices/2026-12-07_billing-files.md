# DB 변경: 카드결제 정산 첨부 (db/030_billing_files) · 인계 메일 서명

팀장님 요청(2026-12-07). 프로젝트 등록·수정창 **청구·정산 탭**에서 정산 유형이 카드결제이면 견적서·결제 영수증을 끌어다 놓아 정산 줄에 첨부합니다 (메일 보내기는 없음).

## DB (dev `lntfojvhdxggwmapxtln` 에 적용)

- `project_billing.files jsonb NOT NULL DEFAULT '[]'` 열 추가 — `[{key, name, type, size}]`. 줄은 저장 때마다 지우고 다시 넣으므로(db/026) 따로 표 대신 줄의 열로 두고, 화면이 기존 파일 목록을 같이 보내 이어집니다.
- 서버는 `billing/<project id>/` 아래 키만 저장합니다 (다른 프로젝트 키는 걸러 냄). 다시 실행해도 안전합니다.

## 백엔드 (lambdas/neotms)

- 새 모듈 `neotms/projects/NeotmsBillingFiles.ts`:
  - `POST /api/v0/projects/:id/billing/uploads` (PROJECT_UPDATE) — S3 presigned PUT, 키 `billing/<id>/<token>/<파일명>`, 30MB 까지.
  - `GET /api/v0/projects/:id/billing/file?key=` (PROJECT_READ) — 그 프로젝트 줄에 붙은 파일만, 1분짜리 presigned GET.
- `PUT /projects/:id/billing` 이 정산 줄의 `files` 를 받아 저장하고, `GET` 이 돌려줍니다.
- 인계 메일(`HandoverMailSchema`, `JobHandoverSchema`)에 `signatureHtml` (선택) 추가 — 화면이 만든 보내는 사람 서명을 본문 아래(인용 위)에 붙입니다. 미리보기에도 붙습니다.
- 작업 인계(`JobHandoverSchema`)에 `bcc` (선택) 추가 — 숨은 참조로 보냅니다. 인계 메일 맨 위 '아래와 같이 인계합니다.' 문구는 뺐습니다.

## 인프라·비용

- **CDK 변경 없음.** 기존 첨부 버킷의 새 접두어 `billing/` (만료 규칙은 `tmp/`·`po-request/` 에만 있어 지워지지 않음). 운영 때 보관 기간을 정해 주시면 좋겠습니다.
