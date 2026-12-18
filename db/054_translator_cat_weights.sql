-- =====================================================================
-- db/054_translator_cat_weights.sql  (팀장님 2026-12-18)
-- =====================================================================
-- 번역가별 CAT 가중치 — 레거시 TRAN_CAT_0 ~ TRAN_CAT_6.
--
-- translator_cat_tool 을 **원래 담았어야 할 것**으로 바꾼다.
--
-- 이 표는 "이 번역가가 쓸 수 있는 CAT 툴 목록" 이라는 전제로 만들어졌고(001), 그 전제가 틀렸다.
-- TRAN_CAT_0..6 은 툴 목록이 아니라 **일치율 구간 일곱 개의 할인 가중치(%)** 다:
--
--     TRAN_CAT_0  Repetitions   TRAN_CAT_4  75%~84%
--     TRAN_CAT_1  100%          TRAN_CAT_5  50%~74%
--     TRAN_CAT_2  95%~99%       TRAN_CAT_6  No Match
--     TRAN_CAT_3  85%~94%
--
-- 실제로 쓰이고 있다. 운영 데이터에 10/0/30/30/30/30/100 같은 행이 있고(팀장님 2026-12-18 조회),
-- 레거시 화면의 'CAT TOOL 설정' 표가 바로 이 일곱 칸이다. 쓰는 CAT 툴 자체는 TRAN_UPRO 다.
--
-- 바꾸는 쪽을 고른 이유: 이 표는 **한 번도 쓰인 적이 없다.** 코드 어디에서도 참조하지 않고,
-- cat_tool_id 가 NOT NULL 인데 cat_tool 에 시드가 없어서 행을 넣는 것 자체가 불가능했다. 빈 표의
-- 모양을 고치는 것이 맞는 표를 새로 만들고 틀린 표를 남겨 두는 것보다 낫다.
--
-- 그래도 비어 있는지 확인하고 시작한다 — 아니면 멈춘다. 자세한 이유는 아래 DO 블록.
--
-- 칼럼 이름을 번호가 아니라 구간으로 짓는다. 애초에 이 오해가 생긴 이유가 TRAN_CAT_0..6 이라는
-- **뜻이 없는 번호** 였다. cat_95 를 CAT 툴 목록으로 읽을 수 있는 사람은 없다.
--
-- 재실행해도 된다. 다음 DB 파일 번호: 055.

BEGIN;

-- 비어 있지 않으면 멈춘다. 이 파일은 "아무도 쓰지 않았다" 를 전제로 칼럼을 지우므로, 전제가
-- 틀렸다면 데이터를 지우기 전에 사람이 봐야 한다.
DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM translator_cat_tool;
  IF n > 0 THEN
    RAISE EXCEPTION
      'translator_cat_tool has % row(s). db/054 rewrites this table on the assumption that it was '
      'never used (nothing in the application reads or writes it, and cat_tool has no seed rows so '
      'an insert was impossible). Those rows must be looked at before this runs.', n;
  END IF;
END $$;

-- cat_tool_id 는 없앤다. 이 표가 툴 목록이 아니므로 가리킬 것이 없다.
ALTER TABLE translator_cat_tool DROP CONSTRAINT IF EXISTS uq_translator_cat_tool;
ALTER TABLE translator_cat_tool DROP COLUMN IF EXISTS cat_tool_id;

-- 번역가 한 명에 한 행. 레거시도 번역가마다 가중치 한 벌이다.
ALTER TABLE translator_cat_tool
  ADD CONSTRAINT uq_translator_cat_weights UNIQUE (translator_id);

ALTER TABLE translator_cat_tool
  ADD COLUMN IF NOT EXISTS cat_rep      numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cat_100      numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cat_95       numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cat_85       numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cat_75       numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cat_50       numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cat_no_match numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at   timestamptz;

-- 0~100 퍼센트. 100 을 넘는 가중치는 일치한 문장에 정가보다 더 준다는 뜻이라 받지 않는다.
ALTER TABLE translator_cat_tool
  DROP CONSTRAINT IF EXISTS ck_translator_cat_weight_range;
ALTER TABLE translator_cat_tool
  ADD CONSTRAINT ck_translator_cat_weight_range CHECK (
    cat_rep BETWEEN 0 AND 100 AND cat_100 BETWEEN 0 AND 100 AND cat_95 BETWEEN 0 AND 100 AND
    cat_85 BETWEEN 0 AND 100 AND cat_75 BETWEEN 0 AND 100 AND cat_50 BETWEEN 0 AND 100 AND
    cat_no_match BETWEEN 0 AND 100
  );

COMMENT ON TABLE translator_cat_tool IS
  'Per-translator CAT discount weights, one row per translator. Legacy TRANTB_MAIN.TRAN_CAT_0..TRAN_CAT_6, which this table was always meant to hold -- its original comment described it as a list of CAT tools, which was a misreading corrected in db/053 and acted on here (db/054). The seven columns are the seven fuzzy-match bands of the legacy CAT TOOL 설정 table, as percentages of the unit price: a 100% match weighted 0 is paid nothing, a No Match weighted 100 is paid in full. Which CAT tool the translator uses is translator.tran_upro, not this table. The console reads these as the default weights for a new PO (purchase_order.po_cat_detail, db/013); a translator with no row here gets the console default.';
COMMENT ON COLUMN translator_cat_tool.cat_rep      IS 'Legacy TRAN_CAT_0. Repetitions.';
COMMENT ON COLUMN translator_cat_tool.cat_100      IS 'Legacy TRAN_CAT_1. 100% match.';
COMMENT ON COLUMN translator_cat_tool.cat_95       IS 'Legacy TRAN_CAT_2. 95%~99%.';
COMMENT ON COLUMN translator_cat_tool.cat_85       IS 'Legacy TRAN_CAT_3. 85%~94%.';
COMMENT ON COLUMN translator_cat_tool.cat_75       IS 'Legacy TRAN_CAT_4. 75%~84%.';
COMMENT ON COLUMN translator_cat_tool.cat_50       IS 'Legacy TRAN_CAT_5. 50%~74%.';
COMMENT ON COLUMN translator_cat_tool.cat_no_match IS 'Legacy TRAN_CAT_6. No Match -- normally 100.';

-- 계산방법은 'A' / 'B' 로 저장된다. 레거시 라디오의 value 가 그렇고, 운영 데이터도 그렇다.
COMMENT ON COLUMN translator.tran_calc IS
  'Legacy TRAN_CALC = 계산방법, stored as the legacy radio values: A = 절삭계산 (truncate), B = 반올림계산 (round). A is the legacy form default. Still free text rather than a two-value domain so an unrecognised legacy value loads rather than being refused; the console shows the Korean label and writes A or B.';

COMMIT;
