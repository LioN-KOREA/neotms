# IMC 업무 워크시트 포맷 API 확장 (미연동 자유 셀·중간 열 추가·자유 행)

- 날짜: 2026-12-08
- 브랜치: `dev/jaeyoon`
- DB 스키마 변경: **없음** (`db/034_imc_sheet_format.sql` 의 `imc_sheet_format.data` jsonb 컬럼 그대로 사용)
- 백엔드 변경: `lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcSheet.ts`

## 변경 요약

IMC 업무 워크시트에서 중간 열 추가, 자유 행 추가, 3~13행 빈 셀 입력, 수식 입력을 지원하기 위해 기존 `GET /api/v0/imc-sheet/projects/:id` 응답의 `format` 과 `PATCH /api/v0/imc-sheet/projects/:id/format` 요청 본문 스키마를 확장했습니다.

| 필드 | 위치 | 설명 |
|---|---|---|
| `cells[key].v` | `ImcSheetFormatPatchSchema.cells` | 프로젝트 미연동 자유 셀 값 (일반 텍스트·숫자·`=` 수식, 최대 2000자) |
| `colOrder` | `ImcSheetFormatPatchSchema.colOrder` | 시트 열 순서 배열 (기본 `A`~`I` + 추가된 미연동 열 `x1`, `x2`…, 최대 60열) |
| `extraRows` | `ImcSheetFormatPatchSchema.extraRows` | 프로젝트 미연동 자유 행 목록 (`{ id, after }[]`, 최대 200행) |

- 기존 `cells` (`s`, `n`) 및 `cols` (열 폭) 동작은 그대로 유지됩니다.
- `colOrder` / `extraRows` 를 보내지 않으면 기존 저장 값을 그대로 유지하도록 SQL `ON CONFLICT DO UPDATE` 에서 조건부 병합합니다.
