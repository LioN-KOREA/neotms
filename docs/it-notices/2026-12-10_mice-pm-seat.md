# MICE 매니저도 프로젝트 PM 칸에 지정 가능 (DB 변경 없음)

팀장님 요청 (2026-12-10). MICE 역할 사용자(김재윤-M1 등)를 MICE 프로젝트 총괄PM 으로 고를 수 없던 문제.

## 원인
PM 칸에 둘 수 있는 사람이 'PM' 또는 'IMC 매니저' 속성 보유자뿐이었다. MICE 역할 사용자는 'MICE 매니저'(NEOTMS_USER_ATTRIBUTE_MICE) 속성만 있어
- 총괄PM·담당PM 고르기 목록(GET /api/v0/staff/assignable?attribute=NEOTMS_USER_ATTRIBUTE_PM)에 나오지 않았고
- 저장 때 서버 검사(총괄PM = prj_pm_id, 담당PM = prj_pm_extra)도 거절했다.

## 바꾼 것
- `lambdas/neotms/nodejs/neotms/staff/NeotmsAssignable.dbops.ts` — AssignableStaffOps(목록)·ProjectAssigneeCheckOps(총괄PM 검사)·ExtraPmEligibleCountOps(담당PM 검사) 세 곳에 MICE 매니저 속성 추가 (IMC 매니저를 넣었던 db/031 때와 같은 방식).
- 오류 문구: '고른 담당PM 중 PM·IMC 매니저·MICE 매니저 속성이 없는 사람이 있습니다.'
- 시험 `test/neotms.mice-pm.test.ts`.

## 같이 바꾼 것 — MICE 프로젝트 창 (DB 변경 없음)
- GET /api/v0/staff/assignable 응답 줄에 `roleName`·`team`·`position` 추가 (역할 이름·staff.mgr_team·mgr_position). MICE 창이 역할 'MICE' 인 사람만 보여 주고, 총괄PM 기본값을 등록하는 사람 팀의 '팀장' 으로 잡는 데 쓴다. 연락처·이메일은 여전히 보내지 않는다.
- MICE 창은 총괄PM(prj_pm_id)과 담당PM(prj_pm_extra)을 따로 고른다 — 총괄PM 을 담당PM 에 자동으로 넣지 않고, 같은 사람이 두 칸에 다 있어도 된다(서버는 원래 막지 않음). IMC 창은 그대로.
