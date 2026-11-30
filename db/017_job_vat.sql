-- 017: 작업 세액(부가세) (팀장님 2026-11-30).
--
-- job.job_price_vat : 세액(원). 공급가액은 job_price_ksum(원화 합계 = 매출) 그대로이고,
--                     부가세 포함가 = job_price_ksum + job_price_vat (따로 저장하지 않는다).
--   - 원화(KRW) 작업만 값이 있다. 외화 작업과, 외화였다가 원화로 환산한 작업(coin_rate 있음)은
--     영세율이라 NULL.
--   - 보통은 공급가액의 10% 를 원 미만 반올림. 작업 등록 창의 '부가세 포함금액 세팅' 을 쓰면
--     홈택스처럼 공급가액 = 포함금액 ÷ 1.1 반올림, 세액 = 포함금액 − 공급가액.
--   - 리포트의 매출은 지금처럼 job_price_ksum 이다 (세액은 매출이 아니다).
--
-- 다시 실행해도 된다.

ALTER TABLE job ADD COLUMN IF NOT EXISTS job_price_vat numeric(18,2);

COMMENT ON COLUMN job.job_price_vat IS
  'VAT amount in KRW (supply amount = job_price_ksum; VAT-inclusive total = job_price_ksum + job_price_vat). NULL for foreign-currency jobs and for jobs exchanged from a foreign currency (zero-rated). Not revenue: reports keep summing job_price_ksum.';
