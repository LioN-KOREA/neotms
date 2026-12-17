# 작업 그룹 코드 검증 정규식 수정 (db/028 뒤 두 자리 반영)

- 증상: 작업 추가에서 도착어를 2개 이상 골라 저장하면 첫 작업만 만들어지고 둘째부터 `These fields are missing or invalid: jobGroup` 로 실패.
- 원인: db/028 에서 작업 그룹 코드가 `J6036w9`(뒤 두 자리)로 바뀌었는데 `lambdas/neotms/.../neotms.schemas.ts` 의 `jobGroup` 검증이 옛 모양 `^[A-Z]\d{4,6}$` 만 받음.
- 수정: 검증을 `^[A-Z]\d{4,6}([a-z0-9]{2})?$` 로, `NeotmsJobGroup.ts` 의 `groupNumber` 도 새 모양을 읽게 함. DB 구조 변경 없음. Lambda 재배포 필요(백엔드 코드 변경).
- 별도 데이터 보정(dev): `seq_customer_code` 가 34 로 뒤처져 고객사 등록이 막혀 `setval('seq_customer_code', 4826)` 로 맞춤. 운영 ETL 이관 때 모든 시퀀스(`seq_*`)를 옛 데이터 최대값 이상으로 setval 해야 함.
