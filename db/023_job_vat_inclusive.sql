-- 023: 부가세 포함 단가 (팀장님 2026-12-02).
--
-- job.job_price_vat_incl : 이 작업의 단가·할인(언어 업무)이나 합계 입력(비언어)이 **부가세 포함** 금액인지.
--   - true 면 작업 등록 창이 `물량 × 단가 − 할인` (비언어는 입력한 합계)을 부가세 포함 총액으로 보고 역산한다:
--     공급가액 = round(포함 총액 ÷ 1.1) (원 미만 반올림, 홈택스 방식), 세액 = 포함 총액 − 공급가액.
--   - 저장되는 금액은 지금과 같다: job_price_sum = job_price_ksum = 공급가액(매출), job_price_vat = 세액.
--     job_price(단가)·job_price_dis(할인)만 입력한 포함 금액 그대로 남는다 — 그래서 이 표시가 없으면
--     `물량 × 단가 − 할인 ≠ 합계` 인 이유를 알 수 없다.
--   - 원화 작업에서만 의미가 있다(외화·영세율은 세액이 없다). 기본 false = 지금까지의 모든 작업.
--   - 리포트의 매출은 지금처럼 job_price_ksum 이다.
--
-- 다시 실행해도 된다.

ALTER TABLE job ADD COLUMN IF NOT EXISTS job_price_vat_incl boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN job.job_price_vat_incl IS
  'True when the unit price / discount (linguistic) or the typed total (non-linguistic) were entered VAT-inclusive. Stored amounts are unchanged in meaning: job_price_sum = job_price_ksum = supply amount (revenue), job_price_vat = VAT; only job_price and job_price_dis keep the inclusive figures as typed. KRW jobs only; default false.';
