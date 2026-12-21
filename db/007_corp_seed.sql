-- =====================================================================
-- db/007_corp_seed.sql  (팀장님 2026-12-21)
-- =====================================================================
-- 법인(corp) 여섯 줄을 넣는다 — 프로젝트 등록창의 법인 목록과 프로젝트 코드 앞 글자(PRJ/LPJ/...).
--
-- 증상: 프로젝트 등록 저장 때 "법인 'PRJ' 을 찾을 수 없습니다. 관리자에게 알려 주세요."
-- 원인: db/032 가 이 여섯 줄을 넣었는데, SQL 파일을 합칠 때(001~003) 열(prj_prefix·prj_order)과
--       next_project_code() 는 옮겨졌지만 법인 데이터 줄은 빠졌다. 합친 파일로 새로 만든 DB 는
--       corp 가 비어 있다. (corp 가 비어 있으면 어떤 프로젝트도 등록할 수 없다.)
--
-- 이름·앞 글자·순서는 db/032 와 같다. 다시 실행해도 안전하다 (앞 글자가 이미 있으면 건드리지 않음).
-- =====================================================================
INSERT INTO corp (corp_code, corp_name, active, deleted, prj_prefix, prj_order, created_by)
SELECT 'CORP_' || t.prefix, t.name, true, false, t.prefix, t.ord, 'db/007'
  FROM (VALUES
    ('PRJ', '(주)라이온코리아',       1),
    ('LPJ', 'LioNKOREA',              2),
    ('BPJ', 'LION',                   3),
    ('WPJ', '(주)워드캣',             4),
    ('JPJ', '제이제이커뮤니케이션즈', 5),
    ('TRJ', '여행업',                 6)
  ) AS t(prefix, name, ord)
 WHERE NOT EXISTS (SELECT 1 FROM corp c WHERE c.prj_prefix = t.prefix)
ON CONFLICT (corp_code) DO NOTHING;
