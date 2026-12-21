# 정산 등록·이월금 설정 창에 통화 칸 추가 (백엔드 조회 1개 추가, DB 변경 없음)

팀장님 요청(2026-12-21): 정산 등록 표와 이월금 설정 창에 **통화 칸**을 둔다. 고르는 칸이 아니라 **업체 통화로 자동으로 채워지고 바꿀 수 없는 칸**이다.

## 백엔드
- 새 읽기 전용 경로 `POST /api/v0/settlements/coins` (권한은 기존 `/settlements/suggest` 와 같은 `anyStaff` + 서버의 `mayHandleSettlements`).
  - 입력: `{ rows: [{ prjCode?, customerName? }] }` (최대 1,000줄)
  - 출력: `{ rows: [{ index, coin }] }` — PRCODE 가 있으면 그 프로젝트 고객사, 없으면 유일하게 찾은 거래처명의 통화. 외화 업체는 그 통화, 아니면 `KRW`, 못 찾거나 같은 이름이 여럿이면 `null`.
  - 구현: `projects/NeotmsSettlements.ts` `settlementCoins` / 순수 함수 `judgeCoins` (기존 `loadFxRates`·`TargetsOps`·`CustomersOps` 재사용).
- 정산 저장·계산 로직은 바뀌지 않았다 (통화는 지금처럼 서버가 업체 정보로 정함).

## DB
- 변경 없음 (다음 DB 번호는 005 그대로).

## 화면
- `SettlementBulkModal`: 정산액 오른쪽 잠긴 `통화`(F) 열, 거래처명·PRCODE 입력 0.4초 뒤 조회.
- `CarryModal`: 이월 금액 오른쪽 잠긴 통화 칸 (업체를 고르기 전 `-`, 국내 업체 `KRW`).
