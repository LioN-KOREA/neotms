# 품의 완료 표시를 IMC PO 에도 기록 (2026-12-14)

DB 구조 변경 없음 · CDK 변경 없음 · 비용 변화 없음.

- `hiworks/NeotmsApprovalDocument.ts` `markApprovalDone`: 품의서 제출 성공 뒤 `imc_sheet_format.data.cells['po:<PO id>:ext'].v = {"approval":"완료"}` 를
  적는 대상을 MICE PO → **IMC·MICE PO** 로 넓혔다 (같은 표·같은 열쇠, 칸 서식·메모는 그대로).
- 화면: IMC 업무 워크시트 프로젝트 시트 I열 '상태'(PO 상태) → '품의'. PO 줄은 [품의 기안] / '✓ 품의 완료' 단추,
  행·칸 우클릭 '품의 기안' (MICE 지출상세내역 M열과 같음).
