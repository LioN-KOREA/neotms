# 사용자 관리 — 시스템관리자 정보 수정·수정 기록 (db/038) (2026-12-09)

팀장님 요청으로 사용자 관리 화면을 바꿨습니다.

## DB (dev 적용 완료, 다시 실행해도 안전)

`db/038_staff_change_history.sql` — 새 표 `staff_change_history` (`staff_id` → staff, `field`, `old_value`, `new_value`, `changed_by`=mgr_id, `changed_at`), 인덱스 `(staff_id, changed_at DESC)`. 사용자 관리 [수정]·[권한 변경]으로 바뀐 칸(이름·영문 이름·이메일·전화·팀·직위·역할·사용 여부)을 한 칸 한 줄로 남깁니다. 다음 DB 번호는 **039**.

## 서버

- `PATCH /api/v0/admin/staff/:id` (STAFF_UPDATE) — 받는 칸에 `name`·`nameEng`·`email`·`phone` 추가 (`STAFF_ADMIN_FIELDS` 에 mgr_name·mgr_name_eng·mgr_email·mgr_phone). **이 넷은 시스템관리자(역할 시스템관리자·슈퍼유저 속성)만** — 아니면 403. 신원 칸(mgr_id·lpx_sub·corp_code)은 그대로 막혀 있습니다. 저장 전 줄을 읽고 저장 뒤 바뀐 칸을 기록합니다.
- 새 `GET /api/v0/admin/staff/:id/history` (STAFF_READ) — 최근 200건. 직원 줄을 만들거나 지우는 경로는 여전히 없습니다.
- `GET /api/v0/me` 에 `nameEng`·`phone`·`team`·`position` 추가 (내 정보 화면, staff 한 줄 읽기 1회 추가).
- 대시보드(IMC): 팀 없는 사람의 읽기는 409 대신 빈 화면(200), 고치기는 400 (화면이 409 를 '이미 사용 중인 값' 으로 바꿔 보였음).

CDK·비용 변경은 없습니다.
