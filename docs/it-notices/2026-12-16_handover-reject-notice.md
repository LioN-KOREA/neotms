# 인계 반려 알림을 PM 팀장에게도 보냄 (Lambda 변경, DB 구조 변경 없음)

- 날짜: 2026-12-16 (dev 배포)
- 요청: 팀장님
- 바뀐 곳: `lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheetManager.ts` `answerHandover`, `NeotmsPmSheet.dbops.ts` `PmLeaderStaffOps`
- 동작: 인계 반려(reject) 시 인계한 사람에 더해, 역할 코드 `PRJ_MGR` 이면서 직위(`staff.mgr_position`)가 `팀장` 인 사용 중 직원에게 `staff_notice`(kind `reject`)를 넣음
- DB 스키마·인프라(CDK)·비용 변경 없음
- 운영 준비 때 확인할 것: 운영 데이터의 PM 역할 코드와 직위 표기가 같은지
