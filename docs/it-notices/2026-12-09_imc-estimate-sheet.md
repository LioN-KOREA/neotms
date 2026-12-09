# IMC 업무 워크시트 산출내역서 시트 (imc_sheet_format.data.estimate)

2026-12-09 · dev/jaeyoon

## 무엇이 바뀌었나
- IMC 업무 워크시트 1행 F열에 [산출내역서 생성] 단추, 시트 아래에 시트 탭(프로젝트 시트 / 산출내역서)을 추가했습니다.
- 산출내역서 내용은 **기존 `imc_sheet_format.data` jsonb 안의 새 키 `estimate`** 에 저장합니다.
  - **표 구조(스키마) 변경 없음, 마이그레이션 없음.**
  - 백엔드 `lambdas/neotms/nodejs/neotms/imcsheet/NeotmsImcSheet.ts`:
    - `PATCH /imc-sheet/projects/:id/format` 본문에 `estimate` 추가 (객체면 통째로 덮어쓰기, `null` 이면 지우기, valibot `EstimateSchema`, 줄 최대 1000)
    - 읽을 때 `format.estimate` 를 함께 돌려줌 (`readEstimate` 로 모양 정리)
- `estimate` 값은 모두 글자(빈 값 '')로 저장합니다 — 기존 `jsonb_strip_nulls` 가 null 을 지우기 때문입니다.

## 비용·인프라
- 변경 없음 (CDK·Lambda 설정 그대로).
