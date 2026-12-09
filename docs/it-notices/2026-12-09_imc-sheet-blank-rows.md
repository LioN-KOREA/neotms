# IMC 시트 빈 줄 지우기·산출내역서 시트화 (백엔드 PATCH format 키 추가, DB 스키마 변경 없음)

- 날짜: 2026-12-09, 브랜치 dev/jaeyoon
- **DB 스키마 변경 없음** — 모두 기존 `imc_sheet_format.data` (jsonb) 안의 새 키입니다.
- **백엔드 변경** `lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcSheet.ts`
  - `PATCH /api/v0/imc-sheet/projects/:id/format` 에 키 2개 추가 (있을 때만 덮어씀, 기존 estimate·extraRows 와 같은 방식)
    - `hiddenRows: string[]` (최대 100개, 각 80자) — 사용자가 지운 빈 줄(표 사이 빈 줄 등)의 행 id
    - `blankTail: number | null` (0~20 정수, null = 기본) — 예산 사용내역 끝 빈 입력 줄 수
  - GET 응답 `format` 에도 두 키를 돌려줌
  - 칸 열쇠(cells 의 키) 길이 제한 120 → 300자: 산출내역서 칸 열쇠가 줄 열쇠(작업 id·대분류·소분류)를 품어 길어질 수 있음
- 산출내역서 시트는 이제 프로젝트 시트와 같은 ReactGrid 로 그림 — 산출내역서 칸 서식은 같은 `cells` 에 `e:` 로 시작하는 열쇠, 열 폭은 `cols` 에 `e:A` 같은 열쇠로 저장
- 비용·CDK 변경 없음
