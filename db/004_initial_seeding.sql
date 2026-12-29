-- =====================================================================
-- NEOTMS :: 004_initial_seeding.sql
-- The rows a new database needs before anybody can sign in.
-- Run after 001_schemas.sql, 002_extensions_* and 003_index_*.
-- =====================================================================
--
-- WHAT IS SEEDED HERE, AND WHY EACH OF IT HAS TO BE
--
--   1. sys_code  -- the code tables. Twenty-eight columns in 001 are
--      foreign keys onto sys_code (code); until the rows exist, the
--      registration screens cannot save anything at all.
--   2. currency  -- every monetary row carries a coin_code FK, and all
--      five registration forms default to 'KRW'.
--   3. sys_menu  -- the permission system gates per menu, so a menu with
--      no row cannot be granted to anybody.
--   4. sys_role  -- 시스템관리자 is the role the first sign-in is handed.
--   5. project_template -- 템플릿 프로젝트 생성's own starting set.
--   6. corp  -- the 법인 list. project.corp_id is NOT NULL on every
--      project, and next_project_code() reads corp.prj_prefix for the
--      first three letters of the code, so an empty corp table means NO
--      PROJECT CAN BE REGISTERED AT ALL. See the section at the foot of
--      this file; it was dropped by an earlier squash and had to be put
--      back as db/004_initial_seeding.sql (section 6).
--
--   The permission GRANTS are in 005_access_control.sql, which must run
--   after this file: it grants to the roles seeded here.
--
-- ---------------------------------------------------------------------
-- THE CODES COME FROM sy_code.csv, WHICH IS THE BUSINESS'S OWN LIST
-- ---------------------------------------------------------------------
--   Everything in section 1 except the last block is a transcription of
--   sy_code.csv in the repository root -- the list 팀장님 keeps, exported
--   from the system this one replaces. So `code` holds the legacy
--   identifier (WORK_000002, LANG_000001, ...) and `code_name` holds the
--   Korean the console shows.
--
--   THAT SPLIT IS THE POINT. The earlier seeding put the Korean label in
--   `code` as well, which read nicely in a WHERE clause and cost two
--   things: `code` is UNIQUE across the WHOLE table, so '기타' could only
--   exist once in the whole database and the field list had to invent
--   '일반·기타' to get out of the way; and renaming a label in 유지보수
--   would have had to rewrite every row that referenced it. An opaque
--   key has neither problem -- 번역 can be renamed to 번역(일반) in one
--   UPDATE, and every domain may have its own 기타.
--
--   WHAT READS A CODE AND WHAT READS A NAME: the console sends the CODE
--   (the FK value) and displays the NAME. templateRun.ts is the exception
--   worth knowing -- project_template stores NAMES and resolves them with
--   codeByName() when a template is run, so the template rows below read
--   as Korean on purpose.
--
--   CORRECTIONS MADE TO THE CSV ON THE WAY IN are listed at the foot of
--   section 1. Nothing else was changed: the sort order, the Y/N state
--   and the Korean are the CSV's.
--
--   THE ONE STRUCTURAL CHANGE is that the twenty-two domain rows are
--   seeded with code_parent = NULL instead of hanging off SYCD_000001,
--   and SYCD_000001 is not seeded at all. Section 1 says why.
--
-- ---------------------------------------------------------------------
-- RE-RUNNABLE
-- ---------------------------------------------------------------------
--   Every statement is ON CONFLICT DO NOTHING on a natural key, so this
--   file can be applied twice, and applying it to a database somebody has
--   already edited in 유지보수 will not undo their edits. The one
--   exception is sys_role, which DO UPDATEs 시스템관리자's label -- that
--   row is the superuser and is not meant to be editable.
--
--   created_by = 'neotms-seed' marks every row this file inserts. A NULL
--   there means the ETL or a user put the row in.
-- =====================================================================


-- =====================================================================
-- 1. sys_code -- the code tables
-- =====================================================================

-- The twenty-two domains first, then one block per domain.
--
-- A DOMAIN ROW HAS code_parent = NULL. That is not a convention, it is
-- the definition the application uses: 각종 코드 및 변수 관리 builds its
-- tabs from `items.filter((row) => row.codeParent === null)` and files
-- every code whose parent is not one of those under a 분류 없음 tab, and
-- 001's own COMMENT on the column says "NULL for a top-level domain row".
--
-- THE CSV DOES NOT STORE THEM THAT WAY. In the live system the domains
-- hang off a row called SYCD_000001 ('코드'), so loading the export
-- verbatim leaves only SYCD_000001 with a NULL parent -- and then every
-- 작업 종류, 단위, 사용 프로그램, 분야 and 근무형태 code lands in 분류
-- 없음, because WORK and UNIT and the rest are no longer domains as far
-- as the screen is concerned. The 2026-12-21 squash did exactly that.
--
-- SYCD_000001 is therefore NOT seeded. It exists to be the parent of the
-- twenty-two, and with the twenty-two at the top level it would be an
-- empty '코드' tab next to them. Nothing in lambdas/ or frontend/src
-- reads it.
--
-- ---------------------------------------------------------------------
-- the twenty-two domains
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('COIN'      , '화폐단위'        , NULL, NULL,   2, true),
  ('FIELD'     , '프로젝트분야'    , NULL, NULL,   8, true),
  ('GIVE'      , '지급기준'        , NULL, NULL,  31, true),
  ('ICTAX'     , '소득세율(Tax)'   , NULL, NULL,  34, true),
  ('INVMO'     , '견적서미수여부'  , NULL, NULL,  40, true),
  ('INVRE'     , '견적서발행여부'  , NULL, NULL,  43, true),
  ('INVSEL'    , '견적서발행내용'  , NULL, NULL,  47, true),
  ('PINMO'     , 'PO지급여부'      , NULL, NULL,  53, true),
  ('PINVO'     , 'PO발행여부'      , NULL, NULL,  56, true),
  ('PRJSTATE'  , '프로젝트상태'    , NULL, NULL,  59, true),
  ('PSTAT'     , 'PO승인여부'      , NULL, NULL,  67, true),
  ('TAX'       , '부가세'          , NULL, NULL,  71, true),
  ('UNIT'      , '단위'            , NULL, NULL,  74, true),
  ('UPRO'      , '사용프로그램'    , NULL, NULL,  82, true),
  ('WORK'      , '작업구분'        , NULL, NULL,  93, true),
  ('WORKC'     , '근무형태'        , NULL, NULL, 102, true),
  ('NATION'    , '국가'            , NULL, NULL, 106, true),
  ('LANG'      , '언어'            , NULL, NULL, 128, true),
  ('INVMOSEL'  , '견적서입금방법'  , NULL, NULL, 220, true),
  ('INVTRANSEL', '번역가지급방법'  , NULL, NULL, 224, true),
  ('POSI'      , '직책'            , NULL, NULL, 228, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- what each domain is for, and what reads it
-- ---------------------------------------------------------------------
--
--   COIN
--     Currency. The `currency` table below is what the FKs point at;
--     this domain is the 코드관리 copy.
--   FIELD
--     프로젝트 분야. Four columns read it: customer.cus_field,
--     translator.tran_field, translator.tran_unfield and
--     project.prj_field2.
--   GIVE
--     지급기준. Reference only.
--   ICTAX
--     소득세율. Reference only -- translator.tran_ictax is free text, not a
--     code.
--   INVMO
--     견적서 미수 여부. Reference only -- the invoice screens hold their own
--     state values as text.
--   INVRE
--     견적서 발행 여부. Reference only.
--   INVSEL
--     견적서 발행내용. Reference only.
--   PINMO
--     PO 지급 여부. Reference only -- purchase_order.po_money_state is free
--     text.
--   PINVO
--     PO 발행 여부. Reference only -- purchase_order.po_invoice_state is
--     free text.
--   PRJSTATE
--     프로젝트 상태. REFERENCE ONLY, and it does NOT match what the console
--     offers: project.prj_state is free text and its list lives in
--     NeotmsProjectStates.ts / neotms.codes.ts (견적·진행·납품·보류·취소). This
--     row is the legacy list, kept because the 코드관리 screen shows it.
--   PSTAT
--     PO 승인 여부. Reference only -- purchase_order.po_approved is a
--     boolean, not a code.
--   TAX
--     부가세. Reference only -- the VAT columns hold numbers.
--   UNIT
--     단위. Three columns read it: job_detail_linguistic.unit_code,
--     po_detail_linguistic.po_unit_code and
--     translator_rate.tran_la_unit.
--   UPRO
--     사용 프로그램. Two columns read it: customer.cus_upro and
--     translator.tran_upro.
--   WORK
--     작업 구분. Four columns read it: job.work_code,
--     purchase_order.po_work_code, customer_rate.work_code and
--     translator_rate.work_code.
--   WORKC
--     근무형태. One column reads it: translator.tran_work_con.
--   NATION
--     국가. Reference only -- the address columns are free text.
--   LANG
--     언어. Six columns read it -- the 출발어/도착어 pair on job, purchase_order
--     and the two rate tables.
--   INVMOSEL
--     견적서 입금방법. Reference only.
--   INVTRANSEL
--     번역가 지급방법. Reference only.
--   POSI
--     직책. Reference only -- staff.mgr_position and
--     customer_contact.cus_mgr_posi are free text.
--

-- ---------------------------------------------------------------------
-- COIN -- 화폐단위   (5 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('COIN_000001', 'KRW', NULL, 'COIN',    3, true),
  ('COIN_000002', 'USD', NULL, 'COIN',    4, true),
  ('COIN_000003', 'EUR', NULL, 'COIN',    5, true),
  ('COIN_000004', 'JPY', NULL, 'COIN',    6, true),
  ('COIN_000005', 'GBP', NULL, 'COIN',    7, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- FIELD -- 프로젝트분야   (12 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('FIELD_000001', 'IT/기술'    , NULL, 'FIELD',    9, true),
  ('FIELD_000002', '법률/계약'  , NULL, 'FIELD',   10, true),
  ('FIELD_000003', '의학/의료'  , NULL, 'FIELD',   11, true),
  ('FIELD_000004', '관광/역사'  , NULL, 'FIELD',   12, true),
  ('FIELD_000005', '인문/사회'  , NULL, 'FIELD',   13, true),
  ('FIELD_000006', '자동차/기계', NULL, 'FIELD',   14, true),
  ('FIELD_000007', '게임/영상'  , NULL, 'FIELD',   15, true),
  ('FIELD_000008', '화장품/미용', NULL, 'FIELD',   16, true),
  ('FIELD_000009', '교육'       , NULL, 'FIELD',   17, true),
  ('FIELD_000010', '원자력/화학', NULL, 'FIELD',   18, true),
  ('FIELD_000011', '문화/예술'  , NULL, 'FIELD',   19, true),
  ('j1_14'       , '여행업'     , NULL, 'FIELD',   20, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- GIVE -- 지급기준   (2 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('GIVE_000001', '2주(국내)'    , NULL, 'GIVE',   32, true),
  ('GIVE_000002', '1달(해외거주)', NULL, 'GIVE',   33, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- ICTAX -- 소득세율(Tax)   (5 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('ICTAX_000001', '0'  , NULL, 'ICTAX',   35, true),
  ('ICTAX_000002', '3.3', NULL, 'ICTAX',   36, true),
  ('ICTAX_000003', '8.8', NULL, 'ICTAX',   37, true),
  ('ICTAX_000004', '10' , NULL, 'ICTAX',   38, true),
  ('ICTAX_000005', '-10', NULL, 'ICTAX',   39, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- INVMO -- 견적서미수여부   (2 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('INVMO_000001', '완수', NULL, 'INVMO',   41, true),
  ('INVMO_000002', '미수', NULL, 'INVMO',   42, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- INVRE -- 견적서발행여부   (3 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('INVRE_000001', '미발행', NULL, 'INVRE',   44, true),
  ('INVRE_000002', '요청'  , NULL, 'INVRE',   45, true),
  ('INVRE_000003', '발행'  , NULL, 'INVRE',   46, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- INVSEL -- 견적서발행내용   (5 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('INVSEL_000001', '일반발행'  , NULL, 'INVSEL',   48, true),
  ('INVSEL_000002', 'MAS발행'   , NULL, 'INVSEL',   49, true),
  ('INVSEL_000003', '카드결제'  , NULL, 'INVSEL',   50, true),
  ('INVSEL_000004', '현금영수증', NULL, 'INVSEL',   51, true),
  ('INVSEL_000005', '계산서없음', NULL, 'INVSEL',   52, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- PINMO -- PO지급여부   (2 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('PINMO_000001', '미지급', NULL, 'PINMO',   54, true),
  ('PINMO_000002', '지급'  , NULL, 'PINMO',   55, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- PINVO -- PO발행여부   (2 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('PINVO_000001', '미발행', NULL, 'PINVO',   57, true),
  ('PINVO_000002', '발행'  , NULL, 'PINVO',   58, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- PRJSTATE -- 프로젝트상태   (7 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('PRJSTATE_000001', '보류'  , NULL, 'PRJSTATE',   60, true),
  ('PRJSTATE_000002', '샘플'  , NULL, 'PRJSTATE',   61, true),
  ('PRJSTATE_000003', '진행'  , NULL, 'PRJSTATE',   62, true),
  ('PRJSTATE_000004', '취소'  , NULL, 'PRJSTATE',   63, true),
  ('PRJSTATE_000005', '클레임', NULL, 'PRJSTATE',   64, true),
  ('PRJSTATE_000006', '지연'  , NULL, 'PRJSTATE',   65, true),
  ('PRJSTATE_000007', '완료'  , NULL, 'PRJSTATE',   66, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- PSTAT -- PO승인여부   (3 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('PSTAT_000001', '미승인', NULL, 'PSTAT',   68, true),
  ('PSTAT_000002', '승인'  , NULL, 'PSTAT',   69, true),
  ('PSTAT_000003', '취소'  , NULL, 'PSTAT',   70, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- TAX -- 부가세   (2 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('TAX_000001', '10'  , NULL, 'TAX',   72, true),
  ('TAX_000002', '면세', NULL, 'TAX',   73, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- UNIT -- 단위   (7 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('UNIT_000001', '단어수'  , 'WORD'      , 'UNIT',   75, true),
  ('UNIT_000002', '줄수'    , 'LINE'      , 'UNIT',   76, true),
  ('UNIT_000003', '페이지수', 'PAGE'      , 'UNIT',   77, true),
  ('UNIT_000004', '글자수'  , 'CHARACTERS', 'UNIT',   78, true),
  ('UNIT_000005', '시간'    , 'TIME'      , 'UNIT',   79, true),
  ('UNIT_000006', '기타'    , 'ETC'       , 'UNIT',   80, true),
  ('UNIT_000007', '일'      , 'DAY'       , 'UNIT',   81, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- UPRO -- 사용프로그램   (10 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('UPRO_000001', 'Trados2014' , NULL, 'UPRO',   83, true),
  ('UPRO_000002', 'Trados2007' , NULL, 'UPRO',   84, true),
  ('UPRO_000003', 'Wordfast'   , NULL, 'UPRO',   85, true),
  ('UPRO_000004', 'Passolo'    , NULL, 'UPRO',   86, true),
  ('UPRO_000005', 'Memsource'  , NULL, 'UPRO',   87, true),
  ('UPRO_000006', 'memoQ'      , NULL, 'UPRO',   88, true),
  ('UPRO_000007', 'Photoshop'  , NULL, 'UPRO',   89, true),
  ('UPRO_000008', 'Illustrator', NULL, 'UPRO',   90, true),
  ('UPRO_000009', 'Indesign'   , NULL, 'UPRO',   91, true),
  ('UPRO_000010', 'Idiom'      , NULL, 'UPRO',   92, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- WORK -- 작업구분   (8 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('WORK_000001', '감수'    , NULL, 'WORK',   94, true),
  ('WORK_000002', '번역'    , NULL, 'WORK',   95, true),
  ('WORK_000003', '영상'    , NULL, 'WORK',   96, true),
  ('WORK_000004', '통역'    , NULL, 'WORK',   97, true),
  ('WORK_000005', '편집'    , NULL, 'WORK',   98, true),
  ('WORK_000006', '딕테이션', NULL, 'WORK',   99, true),
  ('WORK_000007', '기타'    , NULL, 'WORK',  100, true),
  ('WORK_000008', 'PE'      , NULL, 'WORK',  101, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- WORKC -- 근무형태   (3 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('WORKC_000001', '프리랜서', NULL, 'WORKC',  103, true),
  ('WORKC_000002', '인하우스', NULL, 'WORKC',  104, true),
  ('WORKC_000003', '번역업체', NULL, 'WORKC',  105, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- NATION -- 국가   (21 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('NATION_000001', '대한민국'      , NULL, 'NATION',  107, true),
  ('NATION_000002', '미국'          , NULL, 'NATION',  108, true),
  ('NATION_000003', '중국'          , NULL, 'NATION',  109, true),
  ('NATION_000004', '일본'          , NULL, 'NATION',  110, true),
  ('NATION_000005', '싱가포르'      , NULL, 'NATION',  111, true),
  ('NATION_000006', '대만'          , NULL, 'NATION',  112, true),
  ('NATION_000007', '러시아'        , NULL, 'NATION',  113, true),
  ('NATION_000008', '프랑스'        , NULL, 'NATION',  114, true),
  ('NATION_000009', '독일'          , NULL, 'NATION',  115, true),
  ('NATION_000010', '영국'          , NULL, 'NATION',  116, true),
  ('NATION_000011', '스페인'        , NULL, 'NATION',  117, true),
  ('NATION_000012', '이탈리아'      , NULL, 'NATION',  118, true),
  ('NATION_000013', '인도'          , NULL, 'NATION',  119, true),
  ('NATION_000014', '인도네시아'    , NULL, 'NATION',  120, true),
  ('NATION_000015', '베트남'        , NULL, 'NATION',  121, true),
  ('NATION_000016', '터키'          , NULL, 'NATION',  122, true),
  ('NATION_000017', '사우디아라비아', NULL, 'NATION',  123, true),
  ('NATION_000018', '필리핀'        , NULL, 'NATION',  124, true),
  ('NATION_000019', '태국'          , NULL, 'NATION',  125, true),
  ('NATION_000020', '벨라루스'      , NULL, 'NATION',  126, true),
  ('NATION_000021', '우크라이나'    , NULL, 'NATION',  127, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- LANG -- 언어   (90 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('LANG_000001', '한국어'        , 'KOR'    , 'LANG',  129, true),
  ('LANG_000002', '영어'          , 'ENG'    , 'LANG',  130, true),
  ('LANG_000003', '중국어'        , 'CHI'    , 'LANG',  131, true),
  ('LANG_000004', '일본어'        , 'JPN'    , 'LANG',  132, true),
  ('LANG_000005', '러시아어'      , 'RUS'    , 'LANG',  133, true),
  ('LANG_000006', '스페인어'      , 'SPA'    , 'LANG',  134, true),
  ('LANG_000007', '베트남어'      , 'VIE'    , 'LANG',  135, true),
  ('LANG_000008', '프랑스어'      , 'FRE'    , 'LANG',  136, true),
  ('LANG_000009', '독일어'        , 'GER'    , 'LANG',  137, true),
  ('LANG_000010', '아랍어'        , 'ARA'    , 'LANG',  138, true),
  ('LANG_000011', '포르투갈어'    , 'POR'    , 'LANG',  139, true),
  ('LANG_000012', '인도네시아어'  , 'IND'    , 'LANG',  140, true),
  ('LANG_000013', '몽골어'        , 'MON'    , 'LANG',  141, true),
  ('LANG_000014', '네팔어'        , 'NEP'    , 'LANG',  142, true),
  ('LANG_000015', '스리랑카어'    , 'SIN'    , 'LANG',  143, true),
  ('LANG_000016', '필리핀어'      , 'TGL'    , 'LANG',  144, true),
  ('LANG_000017', '태국어'        , 'THA'    , 'LANG',  145, true),
  ('LANG_000018', '미얀마어'      , 'BUR'    , 'LANG',  146, true),
  ('LANG_000019', '캄보디아어'    , 'KHM'    , 'LANG',  147, true),
  ('LANG_000020', '이탈리아어'    , 'ITA'    , 'LANG',  148, true),
  ('LANG_000021', '중국어(번체)'  , 'CHI-TC' , 'LANG',  149, true),
  ('LANG_000022', '그리스어'      , 'GRE'    , 'LANG',  150, true),
  ('LANG_000023', '네덜란드어'    , 'DUT'    , 'LANG',  151, true),
  ('LANG_000024', '노르웨이어'    , 'NOR'    , 'LANG',  152, true),
  ('LANG_000025', '덴마크어'      , 'DAN'    , 'LANG',  153, true),
  ('LANG_000026', '라트비아어'    , 'LAV'    , 'LANG',  154, true),
  ('LANG_000027', '라틴어'        , 'LAT'    , 'LANG',  155, true),
  ('LANG_000028', '룩셈부르크어'  , 'LTZ'    , 'LANG',  156, true),
  ('LANG_000029', '리투아니아어'  , 'LIT'    , 'LANG',  157, true),
  ('LANG_000030', '마케도니아어'  , 'MKD'    , 'LANG',  158, true),
  ('LANG_000031', '말레이시아어'  , 'MAY'    , 'LANG',  159, true),
  ('LANG_000032', '방글라데시어'  , 'BEN'    , 'LANG',  160, true),
  ('LANG_000033', '보스니아어'    , 'BOS'    , 'LANG',  161, true),
  ('LANG_000034', '불가리아어'    , 'BUL'    , 'LANG',  162, true),
  ('LANG_000035', '스와힐리어'    , 'SWA'    , 'LANG',  163, true),
  ('LANG_000036', '스웨덴어'      , 'SWE'    , 'LANG',  164, true),
  ('LANG_000037', '슬로바키아어'  , 'SLO'    , 'LANG',  165, true),
  ('LANG_000038', '슬로베니아어'  , 'SLV'    , 'LANG',  166, true),
  ('LANG_000039', '아르메니아어'  , 'ARM'    , 'LANG',  167, true),
  ('LANG_000040', '아이슬란드어'  , 'ICE/ISL', 'LANG',  168, true),
  ('LANG_000041', '아제르바이잔어', 'AZE'    , 'LANG',  169, true),
  ('LANG_000042', '에스토니아어'  , 'EST'    , 'LANG',  170, true),
  ('LANG_000043', '우즈베키스탄어', 'UZB'    , 'LANG',  171, true),
  ('LANG_000044', '우크라이나어'  , 'UKR'    , 'LANG',  172, true),
  ('LANG_000045', '조지아어'      , 'GEO'    , 'LANG',  173, true),
  ('LANG_000046', '체코어'        , 'CZE'    , 'LANG',  174, true),
  ('LANG_000047', '카자흐스탄어'  , 'KAZ'    , 'LANG',  175, true),
  ('LANG_000048', '쿠르드어'      , 'KUR'    , 'LANG',  176, true),
  ('LANG_000049', '크로아티아어'  , 'SCR'    , 'LANG',  177, true),
  ('LANG_000050', '타밀어'        , 'TAM'    , 'LANG',  178, true),
  ('LANG_000051', '터키어'        , 'TUR'    , 'LANG',  179, true),
  ('LANG_000052', '텔루구어'      , 'TEL'    , 'LANG',  180, true),
  ('LANG_000053', '파키스탄어'    , 'URD'    , 'LANG',  181, true),
  ('LANG_000054', '페르시아어'    , 'PER'    , 'LANG',  182, true),
  ('LANG_000055', '폴란드어'      , 'POL'    , 'LANG',  183, true),
  ('LANG_000056', '핀란드어'      , 'FIN'    , 'LANG',  184, true),
  ('LANG_000057', '헝가리어'      , 'HUN'    , 'LANG',  185, true),
  ('LANG_000058', '히브리어'      , 'HEB'    , 'LANG',  186, true),
  ('LANG_000059', '힌디어'        , 'HIN'    , 'LANG',  187, true),
  ('LANG_000060', '루마니아어'    , 'RUM'    , 'LANG',  188, true),
  ('LANG_000061', '라오스어'      , 'LAO'    , 'LANG',  189, true),
  ('LANG_000062', '중국어(간번)'  , 'CHI-GC' , 'LANG',  190, true),
  ('LANG_000063', '우르두어'      , 'URD'    , 'LANG',  191, true),
  ('j1_1'       , '요르단어'      , 'JOR'    , 'LANG',  192, true),
  ('LANG_000064', '싱할라어'      , 'SIN'    , 'LANG',  193, true),
  ('j1_2'       , '데리자어'      , 'MAR'    , 'LANG',  194, true),
  ('j1_3'       , '이집트어'      , 'EGY'    , 'LANG',  195, true),
  ('LANG_000065', '바스크어'      , 'BAQ'    , 'LANG',  196, true),
  ('LANG_000066', '파슈토어'      , 'PUS'    , 'LANG',  197, true),
  ('j1_4'       , '벵골어'        , 'BEN'    , 'LANG',  198, true),
  ('j1_5'       , '암하라어'      , 'AMH'    , 'LANG',  199, true),
  ('LANG_000067', '다리어'        , 'PRS'    , 'LANG',  200, true),
  ('LANG_000068', '몰타어'        , 'MLT'    , 'LANG',  201, true),
  ('j1_6'       , '키르기즈어'    , 'KIR'    , 'LANG',  202, true),
  ('j1_7'       , '테툼어'        , 'TET'    , 'LANG',  203, true),
  ('LANG_000069', '아일랜드어'    , 'GLE'    , 'LANG',  205, true),
  ('LANG_000070', '실헤티어'      , 'SYL'    , 'LANG',  206, true),
  ('j1_9'       , '갈리시아어'    , 'GAL'    , 'LANG',  207, true),
  ('LANG_000071', '미낭카바우어'  , 'MIN'    , 'LANG',  208, true),
  ('LANG_000072', '돌루어'        , 'DHO'    , 'LANG',  209, true),
  ('j1_10'      , '카탈루냐어'    , 'CAT'    , 'LANG',  210, true),
  ('j1_11'      , '타지크어'      , 'TAJ'    , 'LANG',  211, true),
  ('LANG_000073', '캄바어'        , 'KAM'    , 'LANG',  212, true),
  ('LANG_000074', '키큐유어'      , 'KIK'    , 'LANG',  213, true),
  ('j1_12'      , '투르크멘어'    , 'TUK'    , 'LANG',  214, true),
  ('j1_13'      , '세르비아어'    , 'SRP'    , 'LANG',  215, true),
  ('LANG_000079', '하우사어'      , 'HAU'    , 'LANG',  216, true),
  ('LANG_000076', '몽어'          , 'HMO'    , 'LANG',  217, true),
  ('LANG_000077', '벨라루스어'    , 'BEL'    , 'LANG',  218, true),
  ('LANG_000078', '아프리칸스어'  , 'AFR'    , 'LANG',  219, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- INVMOSEL -- 견적서입금방법   (3 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('INVMOSEL_000001', '은행'    , NULL, 'INVMOSEL',  221, true),
  ('INVMOSEL_000002', '카드입금', NULL, 'INVMOSEL',  222, true),
  ('INVMOSEL_000003', 'Paypal'  , NULL, 'INVMOSEL',  223, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- INVTRANSEL -- 번역가지급방법   (3 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('INVTRANSEL_000001', '은행'    , NULL, 'INVTRANSEL',  225, true),
  ('INVTRANSEL_000002', '카드입금', NULL, 'INVTRANSEL',  226, true),
  ('INVTRANSEL_000003', 'Paypal'  , NULL, 'INVTRANSEL',  227, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- POSI -- 직책   (5 rows)
-- ---------------------------------------------------------------------
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('POSI_000001', '관리자'  , NULL, 'POSI',  229, true),
  ('POSI_000002', 'PM'      , NULL, 'POSI',  230, true),
  ('POSI_000003', '영업'    , NULL, 'POSI',  231, true),
  ('POSI_000004', '영업/PM' , NULL, 'POSI',  232, true),
  ('POSI_000005', '링귀스트', NULL, 'POSI',  233, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- the three domains the CSV has no counterpart for
-- ---------------------------------------------------------------------
-- 업무 구분, 업무 분류 and 프로젝트 분야 are NEOTMS's own: legacy had no column for
-- any of them, so sy_code.csv has nothing to transcribe. Their codes
-- stay as the application already writes them -- LINGUISTICS / MICE /
-- IMC in particular are pinned by four CHECK constraints in 001 and by
-- the detail tables' composite foreign keys, so they are not free to
-- change.
--
-- 프로젝트 분야 (PRJCAT) is the COARSE list that project.prj_field reads and
-- the reports' 분야별 dimension groups on. The CSV's FIELD is the
-- detailed list, which project.prj_field2 reads. Keeping both means
-- the reports' breakdown keeps its seven buckets; if the business
-- would rather have one field list, delete PRJCAT here and point
-- prj_field at FIELD.

INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('JOBTYPE'                  , '업무 구분'     , 'Service line'                 , NULL,    6, true),
  ('JOBCAT'                   , '업무 분류'     , 'Service category'             , NULL,    7, true),
  ('PRJCAT'                   , '프로젝트 분야' , 'Project field'                , NULL,    8, true),
  ('JOBCAT_000001', '온라인홍보'    , 'Online marketing'             , 'JOBCAT',     1, true),
  ('JOBCAT_000002', '오프라인홍보'  , 'Offline marketing'            , 'JOBCAT',     2, true),
  ('JOBCAT_000003', '온오프라인홍보', 'Online and offline marketing' , 'JOBCAT',     3, true),
  ('JOBCAT_000004', '행사운영'      , 'Event and ceremony management', 'JOBCAT',     4, true),
  ('JOBCAT_000005', '수출'          , 'Export'                       , 'JOBCAT',    11, true),
  ('JOBCAT_000006', '연수'          , 'Training'                     , 'JOBCAT',    12, true),
  ('JOBCAT_000007', '행사'          , 'Event'                        , 'JOBCAT',    13, true),
  ('JOBCAT_000008', '홍보'          , 'Promotion'                    , 'JOBCAT',    14, true),
  ('JOBCAT_000009', '회의'          , 'Meeting'                      , 'JOBCAT',    15, true),
  ('LINGUISTICS'  , '언어 및 통번역', 'Linguistics'                  , 'JOBTYPE',    1, true),
  ('MICE'         , 'MICE'          , 'MICE'                         , 'JOBTYPE',    2, true),
  ('IMC'          , 'IMC'           , 'IMC'                          , 'JOBTYPE',    3, true),
  ('PRJCAT_000001', '광고', 'Advertisement', 'PRJCAT', 1, true),
  ('PRJCAT_000002', '입찰', 'Bidding', 'PRJCAT', 2, true),
  ('PRJCAT_000003', '번역', 'Translation', 'PRJCAT', 3, true),
  ('PRJCAT_000004', '통역', 'Interpretation', 'PRJCAT', 4, true),
  ('PRJCAT_000005', 'L10N', 'Localization <L10N>', 'PRJCAT', 5, true),
  ('PRJCAT_000006', 'IMC' , 'IMC', 'PRJCAT', 6, true),
  ('PRJCAT_000007', 'MICE', 'MICE', 'PRJCAT', 7, true),
  ('PRJCAT_000008', '여행', 'Travel', 'PRJCAT', 8, true),
  ('PRJCAT_000009', '파견', 'Outsourcing', 'PRJCAT', 9, true),
  ('PRJCAT_000010', '일반', 'General', 'PRJCAT', 10, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- why PRJCAT carries an IMC row and a MICE row
-- ---------------------------------------------------------------------
-- These two are NEW here, and they are a fix rather than an addition.
-- The IMC and MICE sheets find their projects with
--
--     p.prj_field IN (SELECT c.code FROM sys_code c
--                      WHERE c.code_parent = 'PRJCAT' AND c.code_name = 'IMC')
--
-- NeotmsImcSheet.ts, NeotmsImcDashboard.ts, NeotmsMiceDashboard.ts
-- and NeotmsBadges.ts all do -- so without a PRJCAT row NAMED 'IMC'
-- those screens match no projects at all, and match nothing quietly:
-- an empty sheet reads as "no IMC work" rather than as a missing row.
--
-- The old chain never seeded them. db/031_imc_forms.sql says so in as
-- many words -- '프로젝트 분야 IMC 는 이미 PRJCAT 에 있다(dev 는 F4)' -- which is
-- to say somebody typed the row into the development database by hand
-- and gave it the code F4. A database built from the files alone would
-- not have it, which is the kind of gap a squash is for.
--
-- The codes cannot be 'IMC' and 'MICE': sys_code.code is UNIQUE across
-- the whole table and 업무 구분 already holds both. The screens match on
-- code_name, so the opaque codes above are what they need.
--
-- '번역' is deliberately NOT added, though kindFieldCode() would look it
-- up the same way. A PRJCAT row named 번역 becomes the DEFAULT 분야 of
-- every new translation project, and quietly filling in a field the
-- business has not chosen is worse than leaving it empty -- which is
-- what the console already does when the lookup returns null. Add it
-- here if the business decides it wants that default.

-- ---------------------------------------------------------------------
-- corrections made to sy_code.csv on the way in
-- ---------------------------------------------------------------------
--
--   * dropped row j1_8
--     no 코드명 at all, and parented to j1_7 (테툼어) rather than to a domain
--     -- a child of a language, which the table has no meaning for
--   * LANG_000067 (다리어): 약어 DAN -> PRS
--     다리어 is 'prs'; 'DAN' is Danish, which 덴마크어 already holds
--   * LANG_000042 (에스토니아어): 약어 BST -> EST
--     에스토니아어 is ISO 639-2 'est'; 'BST' is not a language code
--   * j1_4 (벵골어): 약어 벵골 -> BEN
--     the column holds a Latin abbreviation everywhere else; 벵골어 is
--     'ben'
--   * j1_12 (투르크멘어): 약어 TUR -> TUK
--     투르크멘어 is 'tuk'; 'TUR' is Turkish, which 터키어 already holds
--   * the 22 domain rows are coded by their domain name, not <NAME>_000000
--     the console filters the code list on code_parent, and
--     NeotmsCodeDomain / CODE_DOMAIN name the domains WORKC / LANG /
--     FIELD / UNIT / UPRO / WORK -- seeded as WORKC_000000 those
--     dropdowns come up empty with nothing logged. Children keep their
--     CSV codes; no foreign key from a business table points at a domain
--     row
--
-- NOT corrected, because they are the business's own distinctions
-- rather than slips: 파키스탄어 and 우르두어 both carry URD, 스리랑카어 and 싱할라어
-- both carry SIN, and 방글라데시어 and 벵골어 both carry BEN. In each pair one
-- entry is the country and the other the language; `code_eng_name` is
-- a label, not a key, so nothing breaks and the two entries stay
-- tellable apart by their codes.


-- =====================================================================
-- 2. currency
-- =====================================================================

-- `coin_code` is the natural key every FK points at, NOT `id`, so these
-- strings are the load-bearing part of the row. ISO-4217 three-letter
-- codes, which is what the console's COIN_CODES list offers and what the
-- legacy COIN_CODE column held for the original five.
--
-- The column is varchar(20) with no length CHECK, deliberately -- see the
-- comment on currency.coin_code in 001. Legacy COINTB_MAIN is nvarchar(20)
-- and may hold non-ISO house codes the ETL has not profiled yet. Keeping
-- the width means the ETL can load those without a schema change; it does
-- not mean this file should invent any.
--
-- `coin_name` is the Korean display name. It is not rendered anywhere
-- today -- the console shows the code and its own label -- but it is what
-- a report or an outgoing document would join to, and leaving it NULL
-- makes the row look like ETL wreckage rather than a deliberate seed.
--
-- ON CONFLICT DO NOTHING and not DO UPDATE: if a row for 'USD' already
-- exists it came from the ETL and carries the company's own wording.
-- Overwriting coin_name with the literal below would quietly relabel
-- migrated data to match a guess made here, which is the one thing a
-- re-runnable seed must never do.
INSERT INTO currency (coin_code, coin_name, created_by)
VALUES
  ('KRW', '원'             , 'neotms-seed'),
  ('USD', '미국 달러'      , 'neotms-seed'),
  ('EUR', '유로'           , 'neotms-seed'),
  ('JPY', '일본 엔'        , 'neotms-seed'),
  ('CNH', '중국 위안(역외)', 'neotms-seed'),
  ('GBP', '영국 파운드'    , 'neotms-seed'),
  ('HKD', '홍콩 달러'      , 'neotms-seed'),
  -- Retired, and seeded anyway: not offered by the console and never quoted
  -- by the bank, but possibly the parent row of a migrated legacy amount.
  ('CNY', '중국 위안'      , 'neotms-seed')
ON CONFLICT (coin_code) DO NOTHING;


-- =====================================================================
-- 3. sys_menu -- the screens the permission system gates on
-- =====================================================================

-- One row per screen the console can hide. `menu_id` is the natural key
-- the role grants in 003 point at, and it is also the string the frontend
-- route guard matches, so these are not free-form labels -- see
-- NeotmsMenus.ts, which must list exactly these.
--
-- menu_parent and menu_depth are left NULL / default on all of them: the
-- console's navigation is flat. The columns exist because the legacy menu
-- tree was not, and because a sub-screen that needs its own grant can be
-- added under one of these without a schema change.
--
-- sys_menu has no created_by column, so these rows carry no seed marker --
-- the menu list is not something the ETL or a user ever inserts into.
INSERT INTO sys_menu (menu_id, menu_name, menu_url, ord_no)
VALUES
  ('PROJECT'         , '프로젝트'     , '/projects'         ,  1),
  ('JOB'             , '작업'         , '/jobs'             ,  2),
  ('PURCHASE_ORDER'  , '발주'         , '/purchase-orders'  ,  3),
  ('CUSTOMER'        , '고객사'       , '/customers'        ,  4),
  ('TRANSLATOR'      , '번역가'       , '/translators'      ,  5),
  ('REPORT'          , '보고서'       , '/reports'          ,  6),
  ('MAINTENANCE'     , '유지보수'     , '/maintenance'      ,  7),
  ('STAFF'           , '사용자 관리'  , '/staff'            ,  8),
  ('DASHBOARD_SALES' , '대시보드-영업', '/dashboard/sales'  ,  9),
  ('DASHBOARD_PM'    , '대시보드-PM'  , '/dashboard/pm'     , 10),
  ('PAYMENT'         , '결제'         , '/payment'          , 11),
  ('WORKSPACE'       , '나의 업무'    , '/workspace'        , 12),
  ('MY_INFO'         , '내 정보'      , '/me'               , 13)
ON CONFLICT (menu_id) DO NOTHING;


-- =====================================================================
-- 4. sys_role -- the eight roles a new database starts with
-- =====================================================================

-- 시스템관리자 is the superuser: 003 grants it every permission there is,
-- and staff_bootstrap_superuser() hands it to the first holder of LPX's
-- lpx.admin.access authority who signs in. Do not delete that row.
--
-- L10N and 대표자 are narrow roles, each added for one job: L10N runs
-- 템플릿 프로젝트 생성 and the 청구 flow, 대표자 reads the reports and
-- nothing else. Their grants are in 003 as well; what they may do is one
-- short list each, which is the whole point of them.
--
-- SALES_MGR and PRJ_MGR are BARE, and must stay bare. Unlike every other
-- role here their codes are READ BY THE APPLICATION, in five places and on
-- both sides of the wire:
--
--   lambdas/.../pmsheet/NeotmsSheetAccess.ts      PM_ROLE, SALES_ROLE
--   lambdas/.../pmsheet/NeotmsPmSheet.dbops.ts    the sheet's PM list
--   lambdas/.../staff/NeotmsAssignable.dbops.ts   담당영업 eligibility
--   frontend/src/shared/sheetKinds.ts             which worksheets appear
--   frontend/src/apis/billing.api.ts              who may raise 청구 요청
--
-- A prefixed NEOTMS_PRJ_MGR would be a role that EXISTS and matches none
-- of them: the PM worksheet, the 영업 worksheet, 담당영업 eligibility and
-- 청구 요청 would each find nobody, with nothing logged anywhere. That is
-- why these two do not follow 시스템관리자's namespacing -- and why the
-- three that follow DO, since nothing reads them by code.
--
-- 경영지원부 / IMC / MICE have NEOTMS_ codes because nothing reads them by
-- code -- but note that dev does not hold them under these codes at all.
-- They were created by hand in 사용자 관리, so dev has them as ROLE_ plus 32
-- hex digits, which is what newRoleCode() mints: random per database, and
-- meaningless in a fresh install. These three names are the seed's, and
-- 003 grants against them.
--
-- The three also have same-named staff ATTRIBUTES
-- (NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT / _IMC / _MICE). That is not a
-- duplicate: a person holds ONE role and ANY NUMBER of attributes, and the
-- two axes answer different questions -- the role says what screens they
-- may open (003), the attribute says which work is theirs (담당영업, 담당PM,
-- and the 선결제·인보이스 rules). staff_attribute is seeded empty.
--
-- 경영지원부 is spelled 경지부 in dev. The seed ships the long form because
-- it is the one the screens and the IT notices use; the label is editable
-- in 유지보수 either way, and no grant depends on it now that 003 grants by
-- code. (db/050 used to match on the NAME, accepting both spellings.)
--
-- DO UPDATE on 시스템관리자's label alone, because that row is not meant to
-- be renamed in 유지보수 -- a superuser row nobody recognises is worse
-- than one whose label is restored on every deploy. The rest are
-- DO NOTHING: those labels are the business's to change.
INSERT INTO sys_role (role_code, role_name, active, created_by)
VALUES ('NEOTMS_SYSADMIN', '시스템관리자', true, 'neotms-seed')
ON CONFLICT (role_code) DO UPDATE
   SET role_name = EXCLUDED.role_name, active = true;

INSERT INTO sys_role (role_code, role_name, active, created_by)
VALUES
  ('L10N'          , 'L10N'               , true, 'neotms-seed'),
  ('CEO'           , '대표자'             , true, 'neotms-seed'),
  ('SALES_MGR'     , '영업담당자'         , true, 'neotms-seed'),
  ('PRJ_MGR'       , '프로젝트 매니저(PM)', true, 'neotms-seed'),
  ('NEOTMS_HRMGMT' , '경영지원부'         , true, 'neotms-seed'),
  ('NEOTMS_IMC'    , 'IMC'                , true, 'neotms-seed'),
  ('NEOTMS_MICE'   , 'MICE'               , true, 'neotms-seed')
ON CONFLICT (role_code) DO NOTHING;


-- =====================================================================
-- 5. project_template -- 템플릿 프로젝트 생성의 시작 목록
-- =====================================================================

-- 팀장님 2026-12-18: the 14 templates the old program had -- 6 weekly
-- (Spotify, FedEx, Reddit, LEGO, Booking.com, Facebook) and 8 that are run
-- on demand (Toppan 한영 1-2, Verkada, DoorDash, Toppan 영한 1-4).
--
-- THESE ROWS HOLD NAMES, NOT CODES, and that is deliberate rather than an
-- oversight: customer_name, cus_mgr_name, lead_pm_name, sales_name and the
-- translator in each PO line are matched BY NAME when the template is run,
-- and field_name / task_type / src_lang / tgt_lang are resolved to codes by
-- codeByName() in templateRun.ts. The reason is that the people and
-- customers named here exist in production and not in a development
-- database; storing ids would make the rows unloadable anywhere else, and
-- the old program matched by name too. A name that cannot be found is
-- reported on that line rather than silently dropped.
--
-- So the Korean below is NOT a code value and must stay spelled exactly as
-- the matching sys_code.code_name above -- '단어수', not '단어'.
--
-- ON CONFLICT DO NOTHING: a template edited in the console is the user's,
-- and re-running this file must not restore it to the shipped version. The
-- WHERE clause is not optional -- tpl_key is unique through a PARTIAL index
-- (ux_project_template_key, WHERE deleted = false, so a deleted template
-- does not block its key from being used again), and ON CONFLICT has to
-- name that same predicate to match the index.
INSERT INTO project_template
  (tpl_key, tpl_label, tpl_group, ord_no,
   name_fmt,
   customer_name, coin_code, cus_mgr_name, field_name,
   task_type, src_lang, tgt_lang, job_unit_price, lead_pm_name, sales_name,
   po_lines, created_by)
VALUES
  ('Spotify', 'Spotify', 'weekly', 1,
   '{ymd}_Spotify 개',
   'Welocalize', 'EUR', 'Cecile Leducq', 'IT/기술',
   '번역', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "번역", "price": null, "translator": "라이온-박우진"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-박우진"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-박우진"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-박우진"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-박우진"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-박우진"}, {"unit": "시간", "work": "감수", "price": "14000", "translator": "라이온-박우진"}]'::jsonb, 'neotms-seed'),
  ('FedEx', 'FedEx', 'weekly', 2,
   '{ymd}_FEDINT_{ym}_P0000_EN2KO',
   'Welocalize', 'USD', 'Sara Bosa', 'IT/기술',
   'PE', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "PE", "price": null, "translator": "라이온-김지영"}]'::jsonb, 'neotms-seed'),
  ('Reddit', 'Reddit', 'weekly', 3,
   '{ymd}__Reddit_EN2KO',
   'Moravia', 'USD', 'Marek Strahal', 'IT/기술',
   '번역', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "번역", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-김지영"}]'::jsonb, 'neotms-seed'),
  ('LEGO', 'LEGO', 'weekly', 4,
   '{ymd}__LEGO_EN2KO',
   'Moravia', 'USD', 'Simon Patra', 'IT/기술',
   '번역', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "번역", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "번역", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "번역", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "번역", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-김지영"}]'::jsonb, 'neotms-seed'),
  ('Booking.com', 'Booking.com', 'weekly', 5,
   '{ymd}_개 작업_Booking.com_EN2KO',
   'Moravia', 'USD', 'Iveta Krejcirova', '관광/역사',
   '번역', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "번역", "price": null, "translator": "라이온-김경아"}, {"unit": null, "work": "번역", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "번역", "price": null, "translator": "라이온-김창석"}, {"unit": null, "work": "번역", "price": null, "translator": "라이온-박우진"}, {"unit": null, "work": "번역", "price": null, "translator": "라이온-이정민"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-김지영"}]'::jsonb, 'neotms-seed'),
  ('Facebook', 'Facebook', 'weekly', 6,
   '{ymd}_Facebook 개',
   'Facebook', 'USD', 'Julie Lee', 'IT/기술',
   'PE', '영어', '한국어', 0.055000, '유재연', '김준희',
   '[{"unit": null, "work": "PE", "price": null, "translator": "라이온-김경아"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-김지영"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-김창석"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-박우진"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-이정민"}, {"unit": null, "work": "PE", "price": null, "translator": "양혜원"}]'::jsonb, 'neotms-seed'),
  ('Toppan_KO2EN_1', 'Toppan 한영 1', 'extra', 7,
   '{ymd}_2026 XXXX KO_EN-US 1 1_MTPE_KO2EN',
   'Toppan', 'USD', 'Chris Wong', '의학/의료',
   'PE', '한국어', '영어', NULL, '유재연', '김준희',
   '[{"unit": "시간", "work": "PE", "price": "14000", "translator": "라이온-김수연"}]'::jsonb, 'neotms-seed'),
  ('Toppan_KO2EN_2', 'Toppan 한영 2', 'extra', 8,
   '{ymd}_2026 XXXXX KO_EN-US 1 1_MTPE_KO2EN',
   'Toppan', 'USD', 'Chris Wong', '의학/의료',
   'PE', '한국어', '영어', NULL, '유재연', '김준희',
   '[{"unit": "시간", "work": "PE", "price": "14000", "translator": "라이온-김수연"}]'::jsonb, 'neotms-seed'),
  ('Verkada', 'Verkada (중단)', 'extra', 9,
   '{ymd}_Verkada 개',
   'Welocalize', 'USD', 'Sophie Han', 'IT/기술',
   'PE', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "번역", "price": null, "translator": "라이온-이정민"}, {"unit": null, "work": "감수", "price": null, "translator": "라이온-이정민"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-이정민"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-이정민"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-이정민"}, {"unit": null, "work": "PE", "price": null, "translator": "라이온-이정민"}, {"unit": "시간", "work": "감수", "price": "14000", "translator": "라이온-이정민"}]'::jsonb, 'neotms-seed'),
  ('DoorDash', 'DoorDash (중단)', 'extra', 10,
   '{ymd}_DD_{ym}_P0000_EN2KO',
   'Welocalize', 'USD', 'Leandro Caselli', 'IT/기술',
   'PE', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "PE", "price": null, "translator": "라이온-김지영"}]'::jsonb, 'neotms-seed'),
  ('Toppan_EN2KO_1', 'Toppan 영한 1 (중단)', 'extra', 11,
   '{ymd}_2026 XX EN-US_KO 1 1_MTPE_EN2KO',
   'Toppan', 'USD', 'Shiyun Liu', '의학/의료',
   'PE', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "PE", "price": null, "translator": "라이온-김지영"}]'::jsonb, 'neotms-seed'),
  ('Toppan_EN2KO_2', 'Toppan 영한 2 (중단)', 'extra', 12,
   '{ymd}_2026 XXX EN-US_KO 1 1_MTPE_EN2KO',
   'Toppan', 'USD', 'Shiyun Liu', '의학/의료',
   'PE', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "PE", "price": null, "translator": "라이온-김지영"}]'::jsonb, 'neotms-seed'),
  ('Toppan_EN2KO_3', 'Toppan 영한 3 (중단)', 'extra', 13,
   '{ymd}_2026 XXXX EN-US_KO 1 1_MTPE_EN2KO',
   'Toppan', 'USD', 'Shiyun Liu', '의학/의료',
   'PE', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "PE", "price": null, "translator": "라이온-김지영"}]'::jsonb, 'neotms-seed'),
  ('Toppan_EN2KO_4', 'Toppan 영한 4 (중단)', 'extra', 14,
   '{ymd}_2026 XXXXX EN-US_KO 1 1_MTPE_EN2KO',
   'Toppan', 'USD', 'Shiyun Liu', '의학/의료',
   'PE', '영어', '한국어', NULL, '유재연', '김준희',
   '[{"unit": null, "work": "PE", "price": null, "translator": "라이온-김지영"}]'::jsonb, 'neotms-seed')
ON CONFLICT (tpl_key) WHERE deleted = false DO NOTHING;


-- =====================================================================
-- 6. what this file should have left behind
-- =====================================================================
--
--   SELECT coalesce(code_parent, '(root)') AS domain, count(*)
--     FROM sys_code GROUP BY 1 ORDER BY 1;
--   SELECT count(*) FROM currency;          -- 8
--   SELECT count(*) FROM sys_menu;          -- 13
--   SELECT count(*) FROM sys_role;          -- 3
--   SELECT count(*) FROM project_template;  -- 14
--
-- Then run 003, which grants the permissions. Until it has, every role has
-- an empty permission list and the console shows a signed-in user no
-- screens at all -- which is the correct failure, not a bug to work around.

-- =====================================================================
-- 6. corp -- the 법인 list
-- =====================================================================
--
-- WHY THIS IS NOT OPTIONAL
--   project.corp_id is NOT NULL, and next_project_code() reads
--   corp.prj_prefix to build the first three letters of a project code
--   (PRJ/LPJ/WPJ/OPJ/BPJ/JPJ/TRJ). With corp empty, project registration
--   fails at save with
--
--     법인 'PRJ' 을 찾을 수 없습니다. 관리자에게 알려 주세요.
--
--   and nothing can be registered. This is not hypothetical: the columns
--   (prj_prefix, prj_order) and next_project_code() survived the squash
--   that produced 001-003, and these DATA rows did not. db/004_initial_seeding.sql (section 6)
--   existed only to put them back. They are here so that does not recur.
--
-- WHY NO EXPLICIT id
--   corp.id is `GENERATED BY DEFAULT AS IDENTITY`. db/007 supplied ids
--   1..7 literally, which `BY DEFAULT` permits -- and which leaves the
--   identity sequence still sitting at 1, so the next insert without an
--   explicit id collides on the primary key. Inserting in this order with
--   no id assigns exactly the same 1..7 AND advances the sequence. Do not
--   reintroduce the id column to "keep the ids stable"; the order below
--   already does that.
--
--   The order is id order, not prj_order, so the ids match the database
--   db/007 produced. prj_order is what the registration dropdown sorts by
--   and is deliberately not the same sequence.
--
-- ON CONFLICT so a re-run is genuinely a no-op. db/007 claimed to be
-- safe to re-run and was not: a plain INSERT of explicit ids fails on the
-- second pass with a duplicate key.
-- =====================================================================
INSERT INTO corp (corp_code, corp_name, active, deleted, created_by, prj_prefix, prj_order)
VALUES
  ('CORP_000001', '(주)라이온코리아',        true, false, 'neotms-seed', 'PRJ', 1),
  ('CORP_000002', 'LioNKOREA',               true, false, 'neotms-seed', 'LPJ', 2),
  ('CORP_000005', 'LION',                    true, false, 'neotms-seed', 'BPJ', 5),
  ('CORP_000004', '기타',                    true, false, 'neotms-seed', 'OPJ', 4),
  ('CORP_000003', '(주)워드캣',              true, false, 'neotms-seed', 'WPJ', 3),
  ('CORP_000006', '제이제이커뮤니케이션즈',  true, false, 'neotms-seed', 'JPJ', 6),
  ('CORP_000013', '여행업',                  true, false, 'neotms-seed', 'TRJ', 7)
ON CONFLICT (corp_code) DO NOTHING;
