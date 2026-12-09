# IMC 시트 조건부 서식 저장 항목 추가 (2026-12-09)

DB 표 구조 변경 없음. 백엔드 코드만 바뀌었습니다.

- `PATCH /imc-sheet/projects/:id/format` 에 `cf` 키 추가 — `{ rules: object[] (최대 50), defaults: boolean } | null`, JSON 100KB 이하.
  `imc_sheet_format.data.cf` (jsonb) 에 통째로 덮어쓰고, null 이면 지웁니다. 규칙 모양은 PM 시트 조건부 서식(PmCondRule)과 같습니다.
- 읽기(`GET .../format` 포함 시트 응답)에 `cf` 가 있으면 함께 돌려줍니다.
- 그 밖에 이번 배포의 IMC 시트 변경(단축키·칸 우클릭 메뉴·열 숨기기·열 옮기기)은 화면만 바뀌었습니다. 열 숨기기는 사람별 보기라 브라우저에만 저장합니다.
