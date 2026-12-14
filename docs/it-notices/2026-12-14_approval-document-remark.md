# 품의서(지출/예산) 비고 칸 추가 — POST 본문 `remark` (2026-12-14)

DB 구조 변경 없음 · CDK 변경 없음 · 비용 변화 없음.

## 서버
- `hiworks/NeotmsApprovalDocument.ts` `ApprovalDocumentSchema` 에 `remark` (선택, 문자열 ≤ 2000자, 기본 "") 추가.
- `purchase-orders/NeotmsPoApprovalDocument.ts` `buildApprovalDocumentHtml`: 요청 내역 표와 '2. 예산 현황' 사이에
  굵은 '비고' 문단 + 다음 줄부터 비고 글(줄마다 `<p>`, 이스케이프). 비어 있으면 '비고' 제목까지 넣지 않는다.
  `approvalDefaults` 는 `remark: ""` 를 준다.
- 시험: `test/neotms.approval-document.test.ts` (비고 자리·이스케이프·빈 비고면 없음).

## 화면만 바뀐 것 (참고)
- 품의 기안·지출결의서 창의 결재선: 찾기 칸(회색 추천·Tab)·드롭다운·줄 끌어 옮기기·자주 쓰는 결재선.
  자주 쓰는 결재선은 사용자별 개인 설정 `pm_sheet_pref` 의 `view.approvalFav` (기존 `view.ccFav` 와 같은 방식, 스키마 변경 없음).
