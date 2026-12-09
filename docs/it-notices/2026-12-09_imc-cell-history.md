# DB 변경: IMC 시트 셀 수정 기록 표 추가 (db/036, 2026-12-09)

팀장님 승인(2026-12-09). dev Supabase 에 적용 완료.

- 새 표 `imc_cell_history` (`db/036_imc_cell_history.sql`, 다시 실행해도 됨) — IMC 업무 워크시트 칸 값이 바뀔 때마다 한 줄.
  열: project_id(FK project), sheet('project'|'estimate'), cell_key(시트 서식 열쇠와 같은 칸 열쇠), cell_addr(보기용 주소), old_value, new_value, changed_by(mgr_id), changed_at.
  인덱스 (project_id, sheet, cell_key, changed_at DESC). 기존 표는 바꾸지 않았습니다.
- API
  - `POST /api/v0/imc-sheet/projects/:id/history` — `{ entries: [{ sheet, key, addr?, old, new }] }` (최대 500), 시트를 고칠 수 있는 사람만. 값이 같으면 남기지 않음. 204.
  - `GET /api/v0/imc-sheet/projects/:id/history?sheet=&key=` — 한 칸의 기록, 최근 200개.
- 화면이 동작·실행취소 뒤 바뀐 칸을 보냅니다(기록 실패는 저장에 영향 없음). PO 창에서 고친 값은 이 표에 남지 않습니다.
- 운영 준비 때 001/002 에 합칠 대상에 db/036 을 더해 주세요. db/035(옛 작업 부가세)는 아직 dev/jaeyoon 에 올리지 않았습니다(팀장님 '배포는 나중에').
