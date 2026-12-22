# 2026-12-22 업무 워크시트 행 높이 (자동 높이 · 끌어서 조정)

**IT 담당자(진우 님) 확인 요청 — 서버(Lambda) 코드 변경 있음. DB 구조(표·열) 변경은 없습니다.**

## 무엇이 바뀌었나
1. 칸 안 줄바꿈(Alt+Enter)이 있거나 자동 줄바꿈이 켜진 칸은 모든 줄이 보이도록 행 높이가 자동으로 커집니다.
2. 행 번호 아래 경계를 끌어 행 높이를 정할 수 있습니다. 여러 행(또는 열)을 골라 놓고 끌면 고른 것이 모두 같은 높이(폭)로 바뀝니다. 글이 더 길면 자동 높이가 우선합니다.

## 서버 변경 (lambdas/neotms/nodejs/neotms/imcsheet)
- `NeotmsImcSheet.ts`: 시트 서식(`imc_sheet_format.data` jsonb)에 `rowH`(행 id → px) 키 추가 — 읽기(FormatOps), 저장(`ImcSheetFormatPatchSchema.rowH`, 8~1000px·최대 2000행, null=자동), PATCH SQL 병합(`cols` 와 같은 방식).
- `NeotmsImcDashboard.ts`: 같은 방식으로 `imc_dash_sheet.data.rowH` (대시보드 IMC·MICE, 카카오, 데일리리스트가 이 PATCH 를 같이 씁니다).
- **DB 표·열 변경 없음** — 기존 jsonb 안에 키만 늘어납니다. 마이그레이션 파일 없음, 다음 DB 번호는 그대로.
- PM·영업 시트는 서버 변경 없이 개인 설정 `prefs.view.rowHeights` 에 저장합니다.

## 배포 순서
서버(Lambda)를 먼저, 화면은 그 다음이어야 합니다(화면이 먼저 나가면 IMC·대시보드의 행 높이 저장이 400 으로 거절됨).
