# 영업 시트 정산 칸 선결제 표시·아카이빙 범위 (2026-12-03)

- 대상: dev 만. **DB 구조 변경 없음** (새 마이그레이션 파일 없음, 다음 번호는 그대로 `026`).
- 서버(Lambda) 변경은 읽기 질의 하나입니다.

## 서버
- `SalesSheetRowsOps` (`lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.dbops.ts`) — 영업 시트 행에 두 값을 더 읽습니다.
  - `prepays`: 그 프로젝트의 작업(지우지 않은 것)이 쓰는 선결제 `{ id, code }` 목록 (LATERAL + json_agg, 지운 선결제 제외, 코드 순).
  - `prjPrepayShort`: `project.prj_prepay_short` (db/018 트리거 값) — 0 이면 선결제로 다 소진, 0 보다 크면 일부 소진.
- 새 경로·권한 변경 없음. 장부는 기존 `GET /api/v0/prepayments/:id` (anyStaff) 를 씁니다.

## 화면
- 영업 시트 정산 칸: `선결제 소진·코드` (일부 소진이면 두 줄 — `선결제 일부 소진·코드` + 나머지 정산). 코드를 누르면 선결제 장부 창.
- 영업 시트 [아카이빙]: 범위 선택 창 — 정산 완료 건(계산서 발행·카드 결제·나라빌 청구 + 날짜) / 선결제 소진 건(부족액 0). 고른 행은 지금처럼 함께.
