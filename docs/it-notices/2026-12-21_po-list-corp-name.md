# PO 목록 응답에 법인 이름(corpName) 추가

- 날짜: 2026-12-21 (팀장님 요청 — PO 승인·정산 화면에 법인 열)
- DB 스키마 변경: **없음** (새 테이블·칸 없음, 마이그레이션 파일 없음)
- 백엔드: `lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPurchaseOrder.dbops.ts` — PO 목록·상세 조회 SELECT 에
  `(SELECT co.corp_name FROM corp co WHERE co.id = p.corp_id) AS corp_name` 한 줄 추가, 응답 `corpName` 추가.
  기존 칸·정렬·필터는 그대로이고 읽기 전용 상관 서브쿼리 하나만 늘었다 (corp 표는 몇 행).
- CDK·비용 변경: 없음.
- 화면: PO 승인·정산 표에 PO 코드 옆 '법인' 열, 날짜 단추 짝 깜빡임, 승인/정산 단추 폭 정렬.
