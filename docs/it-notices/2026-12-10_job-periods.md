# 작업 과업 일자 목록 칸 추가 (db/041 job.job_periods) · MICE 세부작업 칸

## DB (구조 변경 — 팀장님 승인 2026-12-10)
- `db/041_job_periods.sql`: `ALTER TABLE job ADD COLUMN IF NOT EXISTS job_periods jsonb NOT NULL DEFAULT '[]'` + 주석. dev(lntfojvhdxggwmapxtln) 적용 완료. 다시 실행해도 됨.
- 한 줄 = `{ start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' | null, oneDay: boolean }`. 하루 일정이면 서버가 end = start 로 맞춘다(JobPeriodSchema transform).
- `job_sday` / `job_eday` 는 그대로 쓰고, MICE 작업 창이 "가장 이른 시작일 / 가장 늦은 완료일" 로 함께 저장한다 — 목록·시트·리포트는 바뀌지 않음.

## 서버
- `neotms.schemas.ts`: `JobPeriodSchema`, Job 입력에 `jobPeriods`(최대 100줄). `JobSubtaskSchema` 에 MICE 칸(선택): `content`·`unitPrice`·`qty1`·`unit1`·`qty2`·`unit2`·`amount`·`amountVatIncl`·`note` — 같은 `job_subtasks` jsonb 에 들어가므로 DB 구조 변경 없음. IMC 줄 모양은 그대로.
- `jobs/NeotmsJob.dbops.ts`: `job_periods` 읽기·저장(JOB_FIELDS json), `readSubtasks` 가 MICE 칸이 있을 때만 붙여 읽음.
- 운영 DB 를 만들 때 041 도 함께 적용해 주세요.

## 같이 바꾼 것 — MICE 세부작업 아래 계산 칸 (DB 구조 변경 없음)
- `JobSubtaskSchema` 에 `kind`('adjust' | 'calc')·`mgmtRate`·`profitRate`·`mgmtOn`·`profitOn`·`cut`(0·1000·10000·100000) 추가 — 같은 `job_subtasks` jsonb 배열 안.
  - `kind: 'adjust'` = 매출액 맞춤 줄(화면이 금액을 계산해 저장), `kind: 'calc'` = 일반관리비·이윤 %·뺐는지·절사 단위 설정 줄(기본값이면 저장 안 함, 화면 목록에서는 숨김).
- 계산: ① 금액 합계(공급가) → ② 일반관리비 ① × 5% → ③ 이윤 (①+②) × 10% → ④ 부가세(원 미만 반올림) → 총계 → 최종 총계(천·만·십만 이하 절사). 매출액이 있으면 최종 총계 = 매출액이 되도록 맞춤 줄 금액을 정함.
