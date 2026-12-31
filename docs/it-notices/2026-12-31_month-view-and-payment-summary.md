# 2026-12-31 dev 배포 알림: 내 업무 월별 라벨링 · 결제 변경 정리

## 이번 배포: 내 업무 [월별 라벨링]
- PM(인계일)·영업(착수일) 내 업무에서 월별 묶음 보기를 켜고 끕니다. 화면만 바꾸며 저장된 행 자리는 그대로입니다.
- DB 구조·CDK·비용 변경 없음. 개인 설정 `prefs.view.monthView` 만 추가됩니다.

## 오늘 앞서 배포한 것 (6e33a8f, 자세한 내용은 2026-12-31_withholding-2.2.md)
- 부가세 번역가(-10 더함 / 10 뺌), 정산 지급액 = 세금 반영 금액, PO 승인일 열·검색(`approvedFrom`·`approvedTo`).

## 확인 부탁
- dev 의 승인 PO 207,036건 중 158,876건은 `po_approved_at` 이 비어 있습니다. 옛 승인일이 원본에 있으면 ETL 보완 부탁드립니다.
- `test/neotms.droppedtables.test.ts` 가 읽는 `db/repair_drop_obsolete_tables.sql` 이 없어 테스트 1건이 실패합니다. 파일 커밋 부탁드립니다.
- dev/james 의 `e3b6a17`(ETL 시퀀스 보정)은 아직 dev/jaeyoon 에 병합하지 않았습니다.
