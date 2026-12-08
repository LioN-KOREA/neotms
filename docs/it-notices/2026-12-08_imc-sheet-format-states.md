# IMC 업무 워크시트 엑셀 모양 · 시트 서식 테이블(db/034) · IMC 진행 상태 완료/종료

2026-12-08, dev/jaeyoon. dev Supabase 에 적용 완료.

## DB
- `db/034_imc_sheet_format.sql` — 새 테이블 `imc_sheet_format` (project_id PK → project ON DELETE CASCADE, data jsonb ≤ 256KB, updated_at, updated_by).
  - data = `{ cells: { "<행>:<열>": { s: 꾸밈, n: 메모 } }, cols: { "<열>": 폭px } }` — IMC 시트의 칸 꾸밈·메모·열 폭. 배율·틀 고정은 브라우저(localStorage).
- 데이터 변경 없음 (dev 에 '납품' 상태 IMC 프로젝트가 없어 '완료' 로 바꿀 것이 없었음).

## 백엔드
- `GET /api/v0/imc-sheet/projects/:id` 응답에 `salesIncl`(작업 매출액 합계, 부가세 포함 = job_price_ksum + job_price_vat)과 `format` 추가.
- 새 경로 `PATCH /api/v0/imc-sheet/projects/:id/format` (WORKSPACE_READ + 시트 편집 권한 재확인). 열쇠별 덮어쓰기, null 은 지우기 (jsonb `||` 와 `- text[]`).
- `NeotmsProjectStates.ts`: IMC 프로젝트 상태 `완료`(납품 대신)·`종료`(아카이빙) 추가. `PROJECT_STATES_CLOSED` 에 포함, 대시보드의 알려진 상태 목록은 `PROJECT_STATES_KNOWN`(기존 5개 + 완료·종료).
  - `prj_state` 는 제약 없는 text 라 스키마 변경 없음.

- IMC 시트의 PO 줄 '지출내역' 은 이제 `purchase_order.po_name` 에서 읽는다 (전에는 po_content). IMC PO 창 표에 '지출내역' 칸이 생겨 po_name 에 저장하고, 비고는 po_content 그대로. po_name 은 번역 PO 화면에서 쓰지 않던 칸이라 스키마 변경 없음 (dev IMC PO 8건 모두 두 칸이 비어 있어 옮길 데이터 없음).

## 화면
- IMC 업무 워크시트를 PM 시트와 같은 ReactGrid 시트로 (도구모음·실행 취소·필터/정렬·틀 고정·배율).
- 모든 프로젝트 상세창 정보란에서 진행 상태를 바로 바꿈 (프로젝트 수정 권한).
- IMC 매니저 속성 사용자에게 '인보이스 확인·제출' 메뉴 숨김 (시스템관리자 제외).
- 인보이스: [원본 보기] → [인보이스 대조 검토], 목록 탭 [전체]/[내 인보이스]/[확인요청].

## CDK
- 변경 없음.
