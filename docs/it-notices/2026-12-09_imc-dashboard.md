# 대시보드(IMC) — db/037 새 표 2개와 /api/v0/imc-dashboard 경로 (2026-12-09)

팀장님 요청으로 **대시보드 > 대시보드(IMC)** 를 만들었습니다. IMC 사용자의 팀(staff.mgr_team) IMC 프로젝트를 한 장의 시트로 보이고, 같은 팀 사람이 함께 고칩니다.

## DB (dev 적용 완료, 다시 실행해도 안전)

`db/037_imc_dashboard.sql`

| 표 | 내용 |
|----|------|
| `imc_dash_sheet` | 팀 하나에 문서 하나 (`team` text PK, `data` jsonb ≤ 512KB, `updated_at`, `updated_by`). 사람이 적는 칸(비고·메모·휴가 신청 현황·자유 칸)과 서식만 저장 — 모양은 `imc_sheet_format.data` 와 같음. 프로젝트 금액·날짜·사람은 저장하지 않고 그때그때 읽음 |
| `imc_dash_history` | 칸 값 수정 기록 (`team`, `cell_key`, `cell_addr`, `old_value`, `new_value`, `changed_by`=mgr_id, `changed_at`). 인덱스 2개 (칸별·팀 최근순) |

- 팀은 이름(글자)으로 묶습니다 — 팀 이름을 바꾸면 새 문서로 보입니다(옛 문서는 남음).
- 다음 DB 번호는 **038** 입니다. (db/035 는 로컬 커밋에만 있고 아직 적용·배포 전)

## 서버 (lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcDashboard.ts)

| 경로 | 권한(라우트 표) | 매니저가 더 보는 것 |
|------|----------------|--------------------|
| `GET /api/v0/imc-dashboard?team=&year=` | WORKSPACE_READ | IMC 속성 또는 관리자. 팀 = 자기 팀(관리자만 `team` 으로 고름). 해 기본 올해(서울) |
| `PATCH /api/v0/imc-dashboard/format?team=` | WORKSPACE_READ | 그 팀 사람 또는 관리자만. IMC 시트 서식 PATCH 와 같은 스키마(산출내역서·끝 빈 줄은 거절) |
| `POST /api/v0/imc-dashboard/history?team=` | WORKSPACE_READ | 그 팀 사람 또는 관리자 |
| `GET /api/v0/imc-dashboard/history?team=&key=` | WORKSPACE_READ | key 없으면 팀 최근 수정 100건 |

프로젝트 고르기: 분야 IMC · 보류/취소 제외 · 그 팀 사람이 총괄PM·추가 PM(prj_pm_extra)·작업 담당PM 중 하나 · 기간이 고른 해와 겹침.
금액: 수주 = 작업 `job_price_ksum` 합(취소 작업 제외) + 세액 `job_price_vat`, 원가 = 프로젝트 PO(미승인 포함; IMC PO 공급가 = 부가세 공제면 `po_price_sum`, 아니면 `po_tax_sum` / 부·포 = `po_tax_sum`; 번역 PO 는 원화 환산), 발생 금액 = `project_billing` 세금계산서 줄(금액 없는 전액 줄은 `neotms_project_billing_due`).
'최종 확인일자' = 프로젝트·작업·PO·IMC 시트 서식·시트 줄·셀 수정 기록의 가장 최근 시각.

화면은 30초마다 다시 읽습니다(팀 공유 화면). 큰 쿼리는 아니지만(팀 프로젝트 수십 건) 사용자가 많아지면 주기를 늘릴 수 있습니다.

## 프로젝트 창 (DB 변경 없음)

IMC·MICE 프로젝트 등록창: 총괄PM 한 명 + **담당PM**(여러 명, 총괄PM 자동 포함). 저장은 기존 칸 그대로 — 총괄PM = `prj_pm_id`, 나머지 담당PM = `prj_pm_extra` (db/031). 권한은 지금처럼 같습니다.

CDK·비용 변경은 없습니다.
