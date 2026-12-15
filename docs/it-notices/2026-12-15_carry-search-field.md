# 이월금 등록 내역 검색 항목 선택 (GET /settlements/carries ?field=)

- 날짜: 2026-12-15 (팀장님 요청)
- 바뀐 곳: `lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements.ts` — `readCarryFilter`·`CarriesOps`
- 내용: `GET /api/v0/settlements/carries` 에 `field` 쿼리(customer | memo | by, 기본 customer) 추가. 검색어 `q` 를 거래처명·메모·등록자 중 고른 한 항목에서만 찾는다 (전에는 셋을 한꺼번에).
- DB 구조 변경 없음, 비용·CDK 변경 없음.
