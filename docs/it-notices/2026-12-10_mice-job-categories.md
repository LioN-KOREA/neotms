# MICE 업무 분류 코드 5개 추가 (db/040, 데이터만)

- `db/040_mice_job_categories.sql` — `sys_code` 의 JOBCAT 에 `mice_export`(수출)·`mice_training`(연수)·`mice_event`(행사)·`mice_promotion`(홍보)·`mice_meeting`(회의) 다섯 줄을 넣는다. 표 구조 변경 없음, `ON CONFLICT DO NOTHING` 이라 다시 실행해도 된다. dev(lntfojvhdxggwmapxtln)에는 2026-12-10 적용 완료.
- 화면: MICE 사용자의 작업 등록창은 IMC 작업 창을 그대로 쓰고(업무 구분 기본 MICE·담당 PM 여러 명·세부작업 등), 업무 분류 목록은 위 다섯 개만. IMC 작업 창은 예전 네 개만 보인다(`frontend/src/features/jobs/jobCategories.ts`). 서버 검사는 바뀌지 않음 — JOBCAT 어느 값이든 저장 가능.
- 운영 DB 를 만들 때 040 도 함께 적용해 주세요.
