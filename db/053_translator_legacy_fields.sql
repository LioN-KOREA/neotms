-- =====================================================================
-- db/053_translator_legacy_fields.sql  (팀장님 2026-12-18)
-- =====================================================================
-- 번역가 등록 화면을 레거시(LKTMS m4/tran/tranForm.asp)와 맞춘다.
--
-- 레거시 폼을 직접 읽어 보니 translator 의 칼럼 몇 개가 **뜻이 어긋난 채** 쓰이고 있었다.
-- 칼럼은 전부 있다 — 새로 만들 칼럼은 없고, 이 파일이 하는 일은 코드값을 넣고 주석을 고치는 것뿐이다.
--
--   1. tran_work_con — 레거시 '근무형태'(프리랜서/인하우스/번역업체). 화면은 '작업 조건' 이라 적고
--      작업 종류 도메인(WORK: 번역/감수/편집/DTP/감리/기타)을 물어 왔다. 레거시에는 실제로
--      프리랜서·번역업체 값이 들어 있으므로, 그 값을 담을 코드 도메인(WORKC)을 여기서 만든다.
--   2. tran_calc  — 레거시 '계산방법'. 절삭계산 / 반올림계산 **둘 중 하나**인 라디오였다.
--      화면은 자유 입력('출발어 기준 / 도착어 기준 등')이었다. 칼럼은 text 그대로 두고 화면만 고른다.
--   3. tran_msg   — 레거시 '메신저'. 화면은 '배정 시 참고사항'(PM 내부 메모)으로 쓰고 있었다.
--   4. tran_ictax — 레거시 '사업소득세'. 0 / 3.3 / 8.8 / 10 / -10 다섯 중 하나인 드롭다운이다.
--      001 의 주석은 "세율인지 구분 코드인지 알 수 없다" 고 적어 두었는데, **세율이 맞다.**
--
-- tran_give 는 건드리지 않는다. 레거시에서는 '지급방법'이 지급 **주기**(2주(국내)/1달(해외거주))
-- 였지만, 지금 화면의 계좌이체·Paypal·직접입력은 39f7b7f(2026-12-17)에서 일부러 넣은 것이고
-- Paypal 을 고르면 원천징수가 0 이 되는 동작이 함께 붙어 있다. 레거시로 되돌리면 그 기능이 없어진다.
--
-- 데이터는 바꾸지 않는다. 코드값을 넣고 주석을 고칠 뿐이다. 재실행해도 된다. 다음 DB 파일 번호: 054.

BEGIN;

-- ---------------------------------------------------------------------
-- 1. 근무형태 코드 도메인 (WORKC)
-- ---------------------------------------------------------------------
-- 002 의 다섯 도메인(FIELD/WORK/UNIT/LANG/UPRO) 옆에 여섯 번째를 더한다. 002 와 같은 규칙:
-- 접두사를 붙이지 않고, 이미 같은 code 가 있으면 레거시 행을 그대로 둔다.
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('WORKC', '근무형태', 'Work arrangement', NULL, 6, true)
ON CONFLICT (code) DO NOTHING;

-- 레거시 WORKC_000001~3 의 이름을 그대로 쓴다. 코드값을 한글로 두는 것은 002 가 WORK·UNIT 에서
-- 한 것과 같다 — 코드와 이름이 같으면 ETL 이 이름으로 맞출 수 있고, 화면에 코드가 새어 나와도 읽힌다.
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('WORKC_000001',  '프리랜서',  'Freelance',         'WORKC', 1, true),
  ('WORKC_000002',  '인하우스',  'In-house',          'WORKC', 2, true),
  ('WORKC_000003',  '번역업체',  'Translation agency', 'WORKC', 3, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- 2. 어긋나 있던 주석들
-- ---------------------------------------------------------------------
COMMENT ON COLUMN translator.tran_work_con IS
  'Legacy TRAN_WORK_CON = 근무형태: the ARRANGEMENT under which this translator works -- 프리랜서 / 인하우스 / 번역업체 (legacy WORKC_000001..3). References sys_code, domain WORKC, seeded in db/053. NOT the kind of work they take on: the console labelled this 작업 조건 and pointed it at the WORK domain (번역/감수/편집/DTP), which is a different question and left the legacy values with nowhere to land.';

COMMENT ON COLUMN translator.tran_calc IS
  'Legacy TRAN_CALC = 계산방법: how a computed amount is rounded for this translator -- 절삭계산 (truncate) or 반올림계산 (round). A two-way radio in the legacy form, and 절삭 on every row sampled. Free text here so an unrecognised legacy value is never lost; the console offers the two.';

COMMENT ON COLUMN translator.tran_msg IS
  'Legacy TRAN_MSG = 메신저: the translator''s messenger id (KakaoTalk / Skype / WeChat and the like). Barely populated in legacy -- 1 row in 14 sampled. NOT an internal note about the translator: the console used to label this 배정 시 참고사항 and present it as a PM-facing memo, which is a field the legacy system does not have.';

COMMENT ON COLUMN translator.tran_ictax IS
  'Legacy TRAN_ICTAX = 사업소득세: the withholding RATE as a percentage, one of 0 / 3.3 / 8.8 / 10 / -10 (legacy ICTAX_000001..5). 3.3 on nearly every legacy row. 001''s comment said it was unknown whether this was a rate or a classification code -- it is a rate, confirmed against the legacy form 2026-12-18. Kept as text, not numeric: -10 exists, and a legacy row carrying something else must still load.';

-- translator_cat_tool: 이 표의 전제가 틀렸다. 고쳐 두지 않으면 ETL 이 숫자 일곱 개를 CAT 툴
-- 목록으로 바꾸려 든다.
COMMENT ON TABLE translator_cat_tool IS
  'Which CAT tools a translator can work in. NEW table, and its stated origin was WRONG -- corrected 2026-12-18 after reading the legacy form. TRANTB_MAIN.TRAN_CAT_0..TRAN_CAT_6 are NOT a list of CAT tools: they are the seven CAT fuzzy-match bands (Repetitions / 100% / 95~99% / 85~94% / 75~84% / 50~74% / No Match) holding per-translator discount WEIGHTS as percentages. DO NOT pivot them into rows here and resolve them against cat_tool -- that turns seven percentages into nonsense. The legacy CAT tool is TRAN_UPRO (사용프로그램: Trados / memoQ / Wordfast ...), a single-select, which is what should feed this table if anything does. On the weights themselves: 14 translator rows sampled across the whole code range carry 0 or empty in all seven, including rows with CAT 사용 = Y, so the legacy feature appears never to have been used; NEOTMS carries the weights per PO instead (purchase_order.po_cat_detail, db/013) with defaults in the console (catMath.ts). Confirm with a count over the legacy table before deciding to migrate anything.';

COMMIT;
