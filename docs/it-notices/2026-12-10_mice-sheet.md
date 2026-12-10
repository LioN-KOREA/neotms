# MICE 업무 워크시트 — IMC 시트 API 를 MICE 프로젝트까지 확장 (백엔드 변경, DB 변경 없음)

팀장님 요청(2026-12-10)으로 MICE 업무 워크시트(`/workspace/mice`)를 추가했습니다. 새 표·열·CDK 변경은 없고, 기존 IMC 업무 워크시트 API(`/api/v0/imc-sheet/*`)가 MICE 프로젝트도 다루도록 넓혔습니다.

## 바뀐 서버 코드
- `lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcSheet.ts`
  - `GET /api/v0/imc-sheet/people?kind=MICE`, `GET /api/v0/imc-sheet/projects?staffId=&kind=MICE` — `kind` 가 없거나 다른 값이면 예전처럼 IMC.
  - 시트 한 장(`GET /projects/:id`)은 프로젝트 분야(PRJCAT `IMC`/`MICE`)로 종류를 정하고 응답에 `kind` 를 넣음. MICE 면 `mice`(총괄PM·담당PM 이름, 고객사, 고객사 담당자 이름·직위·부서·전화·휴대전화·메일 — `customer_contact` LEFT JOIN)와 작업별 `miceSubtasks`(job_subtasks 원본)·`salesIncl`(job_price_ksum + job_price_vat), PO 의 `po_major/po_vendor/po_pay_method/po_spender` 를 함께 보냄.
  - PO 목록·줄 연결 확인은 `po_type = 프로젝트 종류`(IMC 또는 MICE).
  - 권한: 보기는 그 종류의 속성(IMC → `NEOTMS_USER_ATTRIBUTE_IMC`, MICE → `NEOTMS_USER_ATTRIBUTE_MICE`) 또는 시트 관리자. IMC 직원은 MICE 프로젝트 시트를 열 수 없고 그 반대도 같음. 고치기 규칙(PM·팀장 이상)은 IMC 와 같음.
- `pmsheet/NeotmsSheetAccess.ts` — `canUseMiceSheet` 추가.
- `neotms.handler.ts` — people 핸들러에 request 전달.

## 저장
- 기존 `imc_sheet_line`·`imc_sheet_format`·`imc_cell_history` 를 그대로 함께 씀. MICE 시트의 덧붙은 칸(대항목·업체명·결제방식·지출자명·품의 진행)은 `imc_sheet_format.data.cells` 의 `<줄>:ext` 칸(JSON 글)에 둠. 산출내역서 세부작업은 작업의 `job_subtasks`(기존 PUT /jobs/:id).

## 비용
- 없음 (Lambda·DB 호출 모양 동일).
