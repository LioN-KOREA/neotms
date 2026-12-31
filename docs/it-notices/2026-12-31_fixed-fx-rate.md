# 환율 지정 기능 — db/006_fixed_arbitrary_fx_rate.sql 추가, 새 Supabase 프로젝트로 배포 (2026-12-31)

경영지원부가 결제 > 환율 설정에서 환율을 지정하고 해제할 수 있습니다.

## DB (새 dev 프로젝트 `ygaiuvxcaoorhkcryjby` 에 적용 완료)
요청하신 대로 `001_schemas.sql` 은 고치지 않고 `db/006_fixed_arbitrary_fx_rate.sql` 로 추가했습니다 (재실행 가능).

| 구분 | 내용 |
|---|---|
| 새 테이블 | `fx_manual_rate` (지정·해제 이력, 통화당 유효한 줄 하나) |
| 뷰 변경 | `fx_rate_latest` — 지정 환율이 있으면 우선, 열 이름·형식은 그대로 |
| 제약 변경 | `ck_sys_role_permission` 에 `NEOTMS_PERMISSION_FX_RATE_ADMIN` 추가 (시스템관리자·경영지원부에 부여) |
| 안 바뀜 | 기존 테이블의 칼럼·데이터, `fx_rate` 자동 수집 |

- `etl/` 스크립트는 위 객체를 쓰지 않습니다.
- **DB 를 새로 만들 때는 001~005 다음에 006 을 실행해야 합니다.** 001 을 다시 실행하면 뷰가 옛 정의로 돌아가니 006 도 다시 실행해 주세요.
- 초기 지정값(2027년 적용, 경영지원부 안내): USD 1334.80 · EUR 1414.55 · GBP 1695.33 · JPY 8.2187. 006 에는 넣지 않고 dev 에만 한 번 입력했습니다.

## 서버
- `GET/PATCH/DELETE /api/v0/fx-manual` 추가 (권한 `FX_RATE_ADMIN`). 인프라(infra/) 변경은 없습니다.
- 정산 확인의 해외 업체 예비 환율도 `fx_rate_latest` 를 봅니다.

## 배포
- `supabaseProjectRef=ygaiuvxcaoorhkcryjby` 로 **dev 배포 완료** (2026-12-31 18:15 경). api·mailsend·fxrate 세 함수 모두 새 프로젝트를 봅니다. 시크릿 비밀번호(17:44 갱신)는 배포 뒤에도 그대로입니다.
- 참고: `test/neotms.droppedtables.test.ts` 는 `db/repair_drop_obsolete_tables.sql` 이 저장소에 없어 계속 실패합니다. 파일 확인 부탁드립니다.
