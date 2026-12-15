# 새 API: 영업 데일리리스트 (/api/v0/sales-daily) — DB 구조 변경 없음

팀장님 요청(2026-12-15)으로 영업 업무 워크시트에 '데일리리스트' 탭을 추가했습니다.

## 바뀐 것
- **DB 구조 변경 없음.** 기존 `imc_dash_sheet`(db/037) 표에 사람마다 문서 하나를 `team = '@DAILY:<staff id>'` 열쇠로 저장합니다. 셀 수정 기록도 기존 `imc_dash_history`.
- 새 경로 (권한 `NEOTMS_PERMISSION_WORKSPACE_READ`, 영업 시트 접근 검사 `pmSheetAccess(caller, owner, "sales")`):
  - `GET /api/v0/sales-daily?team=<staff id>` — 시트 문서 + 고객사 이름 목록(자동완성용, 지우지 않은 고객사)
  - `PATCH /api/v0/sales-daily/format?team=` — 칸 값·서식 (대시보드 format 과 같은 모양)
  - `POST|GET /api/v0/sales-daily/history?team=` — 셀 수정 기록
- 보기: 같은 종류(영업) 사용자의 시트. 고치기: 시트 주인과 시스템관리자.
- 코드: `lambdas/neotms/nodejs/neotms/imcsheet/NeotmsSalesDaily.ts`, 화면 `frontend/src/features/salesdaily/`.
- 비용·CDK 변경 없음.
