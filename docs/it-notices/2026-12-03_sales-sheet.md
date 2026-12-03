# 영업 업무 워크시트 + db/024 (2026-12-03)

- 대상: dev Supabase(`lntfojvhdxggwmapxtln`)에만 적용했습니다. prod 는 없습니다.
- 브랜치: `dev/jaeyoon`. 새 마이그레이션은 `db/024_project_pay_and_sales_sheet.sql` 하나입니다(다시 실행해도 됨). 다음 파일 번호는 `025` 입니다.

## 1. DB 변경 — `db/024_project_pay_and_sales_sheet.sql`

1. `project.prj_pay_method text` (CHECK: NULL 또는 `세금계산서`·`카드결제`·`나라빌`), `project.prj_pay_day date`.
   - 영업 시트의 '정산' 칸(프로젝트 단위). 기존 프로젝트는 모두 NULL. 매출·리포트 계산은 이 두 칸을 보지 않습니다.
2. `pm_sheet_pref_kind_check` 확장: `sales_columns`·`sales_cf`·`sales_filters`·`sales_view` 추가.
   - 관리자처럼 PM 시트와 영업 시트를 둘 다 가진 사람의 설정이 섞이지 않게 합니다(단축키는 함께 씀).
3. 데이터 한 줄: 역할 `SALES_MGR` 에 `NEOTMS_PERMISSION_WORKSPACE_READ` 추가(`sys_role_permission`, created_by `db/024`, 없을 때만).
   - 영업 시트가 영업담당자의 '나의 업무' 이고, 시트 경로가 이 권한을 봅니다.

## 2. 서버(Lambda)

- `GET /api/v0/pm-sheet?sheet=sales` — 영업 업무 워크시트. 행 = `project.prj_mgr_id` 가 시트 주인인 프로젝트의 작업(인계와 무관).
  착수일·통화·단가·할인·공급가액·운영PM·고객 담당자 이메일/전화(`customer_contact`)·정산 두 칸을 더 돌려줍니다(`SalesSheetRowsOps`).
- 권한(`pmsheet/NeotmsSheetAccess.ts`): `SHEET_KINDS` 에 `sales`(역할 `SALES_MGR`). `?sheet=sales` 는 SALES_MGR·관리자만,
  종류를 안 밝힌 시트 공통 경로(행·칸·설정 쓰기 등)는 PM·영업·관리자. 남의 시트 규칙은 그대로.
- 시트 쓰기 문(`PmSheetHasJobOps`)에 "영업담당자인 프로젝트의 작업" 을 더했습니다 — 영업 시트 행의 비고·꾸밈·순서를 저장할 수 있게.
  행 꾸밈·순서·숨김은 PM 시트와 같은 `pm_sheet_row` 를 씁니다(같은 사람·같은 작업이면 공유).
- 행 값 키에 `salesRemark`(영업 시트 비고) 추가. 설정 종류(`PM_PREF_KINDS`)에 `sales_*` 넷 추가.
- 프로젝트 쓰기(`POST/PATCH /api/v0/projects`)에 `prjPayMethod`(세 값 중 하나)·`prjPayDay` 추가.

## 2-1. 영업담당 지정 기준 넓힘 (같은 날 추가)

- `staff/NeotmsAssignable.dbops.ts`: 영업담당(`prj_mgr_id`)으로 지정할 수 있는 사람 = 속성 `NEOTMS_USER_ATTRIBUTE_SALES_MANAGER` **또는 역할 `SALES_MGR`**.
  - 목록(`GET /api/v0/staff/assignable?attribute=…SALES_MANAGER`)과 저장 검사(`ProjectAssigneeCheckOps`) 둘 다. PM 쪽 기준은 그대로.
  - 이유: 영업 시트가 역할 기준이고, 영업담당자가 프로젝트를 등록하면 자신이 기본 영업담당으로 채워지게(팀장님 요청). dev 에서 역할만 있고 속성이 없던 최태양·테스트PM(가상) 두 명이 새로 지정 가능해집니다.
  - 목록이 돌려주는 칸은 그대로(id·이름·사번) — 역할은 거르는 데만 씁니다. `test/neotms.acceptance.test.ts` 의 관련 시험을 "SELECT 목록에 없음" 으로 고쳤습니다.

## 3. CDK(인프라)

- 바뀐 것 없습니다.
