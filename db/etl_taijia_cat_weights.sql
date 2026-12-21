-- =====================================================================
-- db/056_taijia_cat_weights.sql  (팀장님 2026-12-20)
-- =====================================================================
-- 번역가 '[거래처] Taijia' 의 CAT 가중치를 코드에서 DB 로 옮긴다.
--
-- 지금까지 이 한 곳의 가중치는 `catMath.ts` 에 이름으로 박혀 있었다:
--
--     catWeightsFor(name) -> name 이 '[거래처] Taijia' 이면 [10, 0, 30, 60, 60, 100, 100]
--
-- 담을 곳이 생겼으므로(db/054, translator_cat_tool) 그 값을 여기서 넣고 코드의 예외를 지운다.
--
-- ## 순서가 중요하다
--
-- **이 파일을 프런트엔드 배포보다 먼저 돌려야 한다.** 코드의 예외가 사라진 뒤에는 저장된 값이
-- 없는 번역가의 가중치가 전부 0 이고, 0 이면 CAT 물량이 0 이 된다. 이 파일을 돌리지 않고 새 화면을
-- 올리면 그날부터 이 거래처의 PO 물량이 0 으로 나온다.
--
-- ## 왜 이름으로 찾는가
--
-- 코드가 오늘 고르고 있는 바로 그 행에 넣어야 "하는 일이 달라지지 않는다" 고 말할 수 있다. 그래서
-- 번역가 id 를 적어 두지 않고, 코드와 **같은 방법으로** 찾는다 — 공백을 모두 지우고 소문자로 바꾼
-- 이름이 '[거래처]taijia' 인 행. JS 쪽은 `.replace(/\s+/g, '').toLowerCase()` 다.
--
-- 맞는 행이 없거나 여러 개여도 멈추지 않는다 — 새로 만든 DB 에는 이 거래처가 아예 없고, 그때
-- 실패하면 배포가 막힌다. 대신 NOTICE 로 몇 행에 넣었는지 알린다. **돌린 뒤 그 줄을 꼭 확인할 것.**
-- 0 행이라고 나왔는데 운영 DB 라면 이름이 다른 것이므로, 번역가 등록 창에서 손으로 넣어야 한다.
--
-- 이미 가중치 행이 있으면 **건드리지 않는다**(ON CONFLICT DO NOTHING). 화면에서 정한 값이 코드에
-- 박혀 있던 값보다 우선이다 — 그게 애초에 이 표를 만든 이유다.
--
-- 재실행해도 된다. 다음 DB 파일 번호: 057.

BEGIN;

DO $$
DECLARE
  matched bigint;
  seeded  bigint;
  codes   text;
BEGIN
  -- 코드와 같은 정규화로 고른다. '[거래처]' 에는 대소문자가 없으므로 lower() 는 'Taijia' 쪽에만 듣는다.
  CREATE TEMP TABLE taijia_target ON COMMIT DROP AS
    SELECT t.id, t.tran_code
      FROM translator t
     WHERE regexp_replace(lower(t.tran_name), '[[:space:]]+', '', 'g') = '[거래처]taijia';

  SELECT count(*), string_agg(tran_code, ', ' ORDER BY tran_code) INTO matched, codes FROM taijia_target;

  INSERT INTO translator_cat_tool
    (translator_id, cat_rep, cat_100, cat_95, cat_85, cat_75, cat_50, cat_no_match, updated_at)
  SELECT g.id, 10, 0, 30, 60, 60, 100, 100, now() FROM taijia_target g
  ON CONFLICT (translator_id) DO NOTHING;
  GET DIAGNOSTICS seeded = ROW_COUNT;

  RAISE NOTICE 'db/056: [거래처] Taijia - % translator row(s) matched (%), % given the hard-coded weights 10/0/30/60/60/100/100, % already had weights and were left alone.',
    matched, coalesce(codes, 'none'), seeded, matched - seeded;

  IF matched = 0 THEN
    RAISE NOTICE 'db/056: nothing matched. On a fresh database that is expected. On the live database it means the name is spelled differently - set the weights by hand in the translator form, or the account''s PO volumes will come out 0 once the console drops the name match.';
  END IF;
END $$;

COMMIT;
