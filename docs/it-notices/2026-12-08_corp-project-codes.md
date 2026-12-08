# [DB] db/032 법인별 프로젝트 코드 — corp.prj_prefix·시퀀스 5개·next_project_code (2026-12-08)

팀장님 요청으로 프로젝트 등록창에서 법인을 반드시 고르고, 프로젝트 코드 앞 세 글자를 법인마다 다르게 만듭니다. 번호는 법인마다 따로 1번부터 셉니다. dev Supabase 에 적용했습니다.

| 법인 | 앞 글자 | 시퀀스 |
|---|---|---|
| (주)라이온코리아 | PRJ | `seq_project_code` (기존, 이어 씀) |
| LioNKOREA | LPJ | `seq_project_code_lpj` |
| LION | BPJ | `seq_project_code_bpj` |
| (주)워드캣 | WPJ | `seq_project_code_wpj` |
| 제이제이커뮤니케이션즈 | JPJ | `seq_project_code_jpj` |
| 여행업 | TRJ | `seq_project_code_trj` |

## DB 변경 (`db/032_corp_project_codes.sql`, 다시 실행해도 안전)
- `corp.prj_prefix text` (부분 UNIQUE 인덱스 `ux_corp_prj_prefix`)·`corp.prj_order integer`.
- 법인 여섯 줄을 맞춤: 같은 이름이 있으면 그 줄에 앞 글자를 적고, 없으면 `corp_code = 'CORP_<앞 글자>'` 로 새로 넣음.
- 시퀀스 5개 추가, 함수 `next_project_code(prefix text)` → `'WPJ_000001'` 모양 (모르는 앞 글자는 예외).
- 법인이 비어 있던 기존 프로젝트는 (주)라이온코리아로 채움 (코드는 그대로 — dev 데이터는 시험용).

## 백엔드
- 프로젝트 생성: `prj_code` = `next_project_code((SELECT prj_prefix FROM corp WHERE id = :corp_id))` (기존 `PROJECT_CODE` 상수 대신).
- `ProjectCreateSchema.corpPrefix` (PRJ·LPJ·BPJ·WPJ·JPJ·TRJ) — 서버가 `corp.id` 로 바꿔 `corp_id` 에 저장. 생성 때 필수(없으면 400), 수정 때 바꿔도 코드는 그대로, `corpId: null` 은 거절.
- 프로젝트 행에 `corpName`·`corpPrefix` (corp 서브쿼리) 추가.

## 인프라·비용
- CDK 변경 없음, 비용 변화 없음. 새 API 경로 없음.
- 운영 DB 에 적용할 때는 이 파일을 서버 배포 **전에** 실행해야 합니다 (함수가 없으면 프로젝트 생성이 실패).
