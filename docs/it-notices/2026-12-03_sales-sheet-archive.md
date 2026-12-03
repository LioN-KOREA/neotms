# 영업 시트 완료 업무·타 영업 업무 + db/025 (2026-12-03)

- 대상: dev Supabase(`lntfojvhdxggwmapxtln`)에만 적용했습니다. 다음 파일 번호는 `026` 입니다.

## 1. DB 변경 — `db/025_archive_sheet_kind.sql` (다시 실행해도 됨)

- `pm_sheet_archive.sheet text NOT NULL DEFAULT 'pm'` + CHECK(`pm`·`sales`). 기존 14행은 모두 `pm`.
- 색인 `pm_sheet_archive_staff_idx` 를 지우고 `pm_sheet_archive_staff_sheet_idx (staff_id, sheet, handover_at)` 로 바꿨습니다.
- 이유: 영업 업무 워크시트에도 [아카이빙]·'완료 업무' 가 생겨, 두 시트를 다 쓰는 관리자의 보관함이 섞이지 않게.

## 2. 서버(Lambda)

- `GET /api/v0/pm-sheet/archive?sheet=sales`, `POST /api/v0/pm-sheet/archive` 본문 `sheet`(`pm`|`sales`, 없으면 pm).
- `GET /api/v0/pm-sheet/staff?sheet=sales` — 영업 시트의 '타 영업 업무' 목록: 역할 `SALES_MGR` 인 사람, 줄 수는 영업 시트 기준.
- 남의 시트 열기(`mayOpenSheetOf`)에 종류를 넣었습니다: PM↔PM, 영업↔영업, 관리자는 모두.
- 영업 시트 [아카이빙] 기준(화면): 정산(방식·날짜)이 채워진 행 + 누를 때 고른 행.

## 3. 영업담당 지정 기준 (같은 날, `2026-12-03_sales-sheet.md` 2-1 참고)

- 영업담당으로 지정할 수 있는 사람 = 영업담당 속성 **또는** 역할 `SALES_MGR`.

## 4. CDK(인프라)

- 바뀐 것 없습니다.
