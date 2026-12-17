# DB 변경: 직원 속성으로 정하던 규칙 4개를 세부 권한으로 (db/051)

날짜: 2026-12-17 · 작성: 김재윤 팀장님 요청 (`dev/jaeyoon`) · db/050 에 이은 두 번째 묶음

## 무엇이 바뀌나

직원 속성(IMC·MICE·경영지원부·담당PM)으로 코드에 박혀 있던 규칙 4개를 역할 관리의 세부 권한으로 옮겼습니다. 시스템관리자 속성(관리자 우회)은 그대로 둡니다.

| 새 권한 | 위치(역할 관리) | 예전 규칙 | db/051 이 처음 부여하는 곳 |
|---|---|---|---|
| `WORKSPACE_IMC_SHEET` | 나의 업무 세부 | IMC 속성 | IMC 속성 직원이 있는 역할 |
| `WORKSPACE_MICE_SHEET` | 나의 업무 세부 | MICE 속성, 역할 이름 MICE | MICE 속성 직원이 있는 역할, 이름이 MICE 인 역할 |
| `PO_FINANCE_VIEW` | 업무 > PO 세부 | 경영지원부·시스템관리자 속성 | 그 속성 직원이 있는 역할 |
| `PM_OWN_VIEW` | 업무 > PO 세부 | 담당PM 속성 | 활동 직원 전원이 담당PM 속성이고 경영지원부·관리자 속성이 없는 역할 |

시스템관리자 역할은 늘 전부 가집니다.

## DB 구조 변경

- `ck_sys_role_permission` CHECK 목록에 위 4개 이름 추가(구조 변경은 이것 하나). 나머지는 `sys_role_permission` 행 추가(데이터). 재실행 안전.
- 파일: `db/051_attribute_permissions.sql` — dev DB 적용. 다음 DB 번호 052.

## 코드(Lambda) 변경

`canUseImcSheet`·`canUseMiceSheet`(NeotmsSheetAccess), IMC·MICE 시트의 주인 목록·고칠 자격(NeotmsImcSheet — 속성 대신 역할의 권한으로), `mayEditMiceDash`(NeotmsMiceDashboard)가 `caller.permissions` 를 봅니다. PO·작업 화면의 경영지원부·PM 화면 판정은 화면 코드만 바뀝니다. CDK/인프라 변경은 없습니다.

## 알아 두실 점

1. **PM 화면(`PM_OWN_VIEW`)은 역할 전원이 PM 일 때만 처음 부여**했습니다. dev 의 영업담당자(SALES_MGR) 역할 4명 중 1명만 PM 속성이라 이 역할에는 부여하지 않았고, 그 1명은 이제 전체 화면을 봅니다(역할 관리에서 정할 수 있음).
2. 시스템관리자 역할은 모든 권한을 가지므로 '경영지원부 화면' 도 켜져 PO 목록 기본이 '승인된 것'이 됩니다(예전: 관리자 속성이 있는 사람만).
3. IMC·MICE 속성 자체는 남습니다 — 담당자 지정 목록, 등록창 모양(IMC·MICE 모양) 등은 속성 그대로.
