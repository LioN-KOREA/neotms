-- =====================================================================
-- 032_corp_project_codes.sql — 법인별 프로젝트 코드 (2026-12-08, 팀장님 요청)
--
-- 프로젝트 등록창에서 법인을 반드시 고르고, 프로젝트 코드 앞 세 글자가 법인마다 다르다.
-- 번호는 법인마다 따로 1번부터 센다(팀장님 결정 '나'). 코드는 처음 정해지면 바뀌지 않는다 —
-- 수정창에서 법인을 바꿔도 코드는 그대로(팀장님 결정).
--
--   (주)라이온코리아        PRJ   seq_project_code (기존 — 지금까지의 PRJ_ 번호를 이어 씀)
--   LioNKOREA               LPJ   seq_project_code_lpj
--   LION                    BPJ   seq_project_code_bpj
--   (주)워드캣              WPJ   seq_project_code_wpj
--   제이제이커뮤니케이션즈  JPJ   seq_project_code_jpj
--   여행업                  TRJ   seq_project_code_trj
--
-- 바뀌는 것:
--   1. corp 에 열 둘 — prj_prefix(코드 앞 글자, 법인마다 하나), prj_order(목록 순서).
--   2. 법인 여섯 줄을 맞춘다(이름이 같은 줄이 있으면 그 줄에 앞 글자를 적고, 없으면 새로 넣는다).
--   3. 새 시퀀스 다섯 개, 함수 next_project_code(앞 글자) — 'WPJ_000001' 모양.
--   4. 법인이 비어 있는 기존 프로젝트는 (주)라이온코리아로 채운다(코드는 그대로).
-- 다시 실행해도 안전하다.
-- =====================================================================

BEGIN;

ALTER TABLE corp ADD COLUMN IF NOT EXISTS prj_prefix text;
ALTER TABLE corp ADD COLUMN IF NOT EXISTS prj_order  integer;
CREATE UNIQUE INDEX IF NOT EXISTS ux_corp_prj_prefix ON corp (prj_prefix) WHERE prj_prefix IS NOT NULL;

COMMENT ON COLUMN corp.prj_prefix IS
  '프로젝트 코드 앞 세 글자 (db/032). 법인을 고르면 next_project_code(prj_prefix) 로 코드를 만든다. NULL = 프로젝트 등록창에 나오지 않는 법인.';
COMMENT ON COLUMN corp.prj_order IS '프로젝트 등록창 법인 목록 순서 (db/032).';

DO $$
DECLARE
  r record;
  v_id bigint;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('PRJ', '(주)라이온코리아',       1),
      ('LPJ', 'LioNKOREA',              2),
      ('BPJ', 'LION',                   3),
      ('WPJ', '(주)워드캣',             4),
      ('JPJ', '제이제이커뮤니케이션즈', 5),
      ('TRJ', '여행업',                 6)
    ) AS t(prefix, name, ord)
  LOOP
    SELECT id INTO v_id FROM corp WHERE prj_prefix = r.prefix;
    IF v_id IS NULL THEN
      SELECT id INTO v_id FROM corp WHERE corp_name = r.name AND prj_prefix IS NULL ORDER BY id LIMIT 1;
    END IF;
    IF v_id IS NULL THEN
      INSERT INTO corp (corp_code, corp_name, created_by)
      VALUES ('CORP_' || r.prefix, r.name, 'db/032')
      ON CONFLICT (corp_code) DO NOTHING;
      SELECT id INTO v_id FROM corp WHERE corp_code = 'CORP_' || r.prefix;
    END IF;
    UPDATE corp
       SET prj_prefix = r.prefix, prj_order = r.ord, corp_name = r.name,
           active = true, deleted = false, updated_at = now()
     WHERE id = v_id;
  END LOOP;
END $$;

CREATE SEQUENCE IF NOT EXISTS seq_project_code_lpj AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_project_code_bpj AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_project_code_wpj AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_project_code_jpj AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_project_code_trj AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;

-- 앞 글자 → 다음 코드. 알 수 없는 앞 글자(NULL 포함)는 오류 — 코드 없는 프로젝트가 생기지 않게.
CREATE OR REPLACE FUNCTION next_project_code(p_prefix text) RETURNS text
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  v_seq text;
BEGIN
  v_seq := CASE p_prefix
    WHEN 'PRJ' THEN 'seq_project_code'
    WHEN 'LPJ' THEN 'seq_project_code_lpj'
    WHEN 'BPJ' THEN 'seq_project_code_bpj'
    WHEN 'WPJ' THEN 'seq_project_code_wpj'
    WHEN 'JPJ' THEN 'seq_project_code_jpj'
    WHEN 'TRJ' THEN 'seq_project_code_trj'
  END;
  IF v_seq IS NULL THEN
    RAISE EXCEPTION 'next_project_code: unknown project code prefix %', coalesce(p_prefix, 'NULL');
  END IF;
  RETURN p_prefix || '_' || lpad(nextval(v_seq)::text, 6, '0');
END $$;

COMMENT ON FUNCTION next_project_code(text) IS
  '법인별 프로젝트 코드 (db/032): PRJ/LPJ/BPJ/WPJ/JPJ/TRJ + _ + 여섯 자리. PRJ 는 기존 seq_project_code 를 이어 쓴다.';

-- 기존 프로젝트: 법인이 비어 있으면 (주)라이온코리아 (팀장님 결정, 코드는 그대로).
UPDATE project
   SET corp_id = (SELECT id FROM corp WHERE prj_prefix = 'PRJ')
 WHERE corp_id IS NULL;

COMMIT;
