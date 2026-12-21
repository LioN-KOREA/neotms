# 영업담당 변경 시 영업 업무 시트 배정 방식 선택 (db/008 — 칼럼 2개 추가)

진우 님 사전 확인 완료(칼럼 추가·NOT NULL 없음·인덱스는 구조 변경으로 보기 어려워 문제없음, 2026-12-21).

- 요구: 프로젝트 영업담당을 바꿔 저장할 때 "전체 작업 이전 / 이후 등록 작업 한정 이전" 을 고르게 한다. 영업담당이 바뀐 적이 있는 프로젝트의 작업 목록에 [시트 배정] 단추(영업 역할만)를 두어 같은 선택창을 다시 연다.
- DB (`db/008_sales_sheet_assign.sql`, dev 적용 완료, 재실행 안전):
  - `job.sales_staff_id bigint REFERENCES staff(id)` — 이 작업의 영업 시트 주인. NULL = 프로젝트 영업담당을 따라감(기존 작업은 모두 NULL, 백필 없음).
  - `project.prj_mgr_prev_id bigint REFERENCES staff(id)` — 직전 영업담당.
  - 부분 인덱스 `ix_job_sales_staff`.
- 백엔드: 영업 시트 조회·접근 확인·배지 집계 조건을 `COALESCE(j.sales_staff_id, p.prj_mgr_id)` 로. 프로젝트 수정 때 영업담당이 바뀌면 `prj_mgr_prev_id` 기록. 새 API `POST /api/v0/projects/:id/sales-sheet {mode: all|future}` (권한 PROJECT_UPDATE). 대시보드·청구 요청·보고서·메일의 영업담당은 계속 `project.prj_mgr_id`.
- 되돌리기: 칼럼 두 개와 인덱스 삭제. 다음 DB 번호는 009.
