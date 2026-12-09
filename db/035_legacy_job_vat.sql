-- =====================================================================
-- 035_legacy_job_vat.sql — 세액이 빈 옛 원화 작업의 부가세 (2026-12-09, 팀장님 결정 '나')
--
-- 문제: 부가세 칸(job.job_price_vat, db/017 2026-11-30) 이전에 만든 원화 작업은 세액이 NULL 이다
--   (dev 37건, 운영 이전 때 옛 TMS 작업도 모두 그렇다). neotms_project_sales_vat 가 NULL 을 0 으로 더해
--   청구 요청 창·메일에 '부가세 0원 / 부가세포함가 = 공급가액' 으로 나왔다 (견적서는 따로 10% 라 서로 달랐다).
--
-- 고침: 새 함수 neotms_job_vat_effective(vat, krw_sum, coin) — 작업 한 줄의 '쓸 세액'.
--   * 세액이 적혀 있으면 그대로 (0 포함 — 외화를 원화로 환산한 영세율 작업은 0 으로 저장돼 있다).
--   * 세액이 NULL 이고 원화(KRW) 작업이면 원화 공급가 × 10%, 원 미만 반올림 (홈택스 방식, 이어가기 안내 8장).
--   * 세액이 NULL 인 외화 작업은 영세율 → 0.
--   neotms_project_sales_vat 가 이 함수를 쓴다 → 청구 요청 창·메일·결제>청구요청 목록의 부가세가 맞게 나온다.
--
-- 바뀌는 것: 함수 하나 추가, 함수 하나 다시 정의. 표 구조·저장된 값은 바뀌지 않는다 (job_price_vat 는 NULL 그대로).
-- 다시 실행해도 안전하다.
-- 그대로 둔 곳 (COALESCE(job_price_vat, 0)): 선결제 소진(db/018 prepay_allocation)·청구·정산 선결제 몫(db/026)·
--   IMC 시트 매출액 합계 — 저장된 선결제 배분을 바꾸지 않으려고 이번에는 건드리지 않았다.
-- =====================================================================

BEGIN;

CREATE OR REPLACE FUNCTION neotms_job_vat_effective(p_vat numeric, p_krw_sum numeric, p_coin text) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
           WHEN p_vat IS NOT NULL THEN p_vat
           WHEN upper(coalesce(p_coin, 'KRW')) = 'KRW' THEN round(coalesce(p_krw_sum, 0) * 0.1)
           ELSE 0
         END
$$;
COMMENT ON FUNCTION neotms_job_vat_effective(numeric, numeric, text) IS
  'VAT to use for one job: the stored job_price_vat when set (0 = zero-rated); when NULL (jobs made before db/017 or migrated from the old TMS) 10% of the KRW supply amount rounded to the won for KRW jobs, 0 for foreign-currency jobs.';

-- 작업 세액 합 (취소·지운 작업 제외) — 청구 요청의 부가세 어림 (청구액 × 세액/공급가).
CREATE OR REPLACE FUNCTION neotms_project_sales_vat(pid bigint) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(neotms_job_vat_effective(j.job_price_vat, j.job_price_ksum, j.coin_code)), 0)
    FROM job j
   WHERE j.project_id = pid AND j.deleted = false AND j.job_state IS DISTINCT FROM '취소'
$$;

COMMIT;
