# 메뉴별 역할 권한 (db/039) — 역할 관리 권한 편집 개편

- 날짜: 2026-12-10 · 브랜치 dev/jaeyoon · dev DB 적용 완료 (`lntfojvhdxggwmapxtln`)
- 요청: 팀장님 — 운영관리 > 역할 관리 > 권한 편집을 사이드바 모양(탭=메뉴 묶음, 왼쪽=메뉴, 오른쪽=세부 권한)으로, 모든 메뉴를 시스템관리자가 켜고 끌 수 있게.

## DB 변경 (`db/039_menu_permissions.sql`, 재실행 가능)
- `sys_role_permission.ck_sys_role_permission` CHECK 에 권한 이름 8개 추가 (지우고 전체 목록으로 다시, NOT VALID → VALIDATE):
  `DASHBOARD_IMC_READ`, `INVOICE_SUBMISSION_READ`, `PAYMENT_PO_READ`, `PREPAYMENT_READ`, `BILLING_REQUEST_READ`, `SETTLEMENT_READ`, `ROLE_ADMIN`, `MY_INFO_READ` (모두 `NEOTMS_PERMISSION_` 접두어).
- 바꾼 날 메뉴가 사라지는 사람이 없게 지금 그 메뉴를 보는 사람들의 역할에 미리 넣음 (`created_by = 'db/039'`). 시스템관리자 역할은 `sys_role_grant_all_permissions`.
- 001/002/003 설치 파일은 그대로 (운영 준비 때 합칠 것). jest 는 039 이전 목록과 039 의 전체 목록을 따로 본다.

## 백엔드 변경
- 대시보드(IMC) 길 4개: `WORKSPACE_READ` + IMC 속성(`canUseImcSheet`) → `DASHBOARD_IMC_READ` 만.
- 인보이스 확인·제출 길 3개: `PO_READ` → `INVOICE_SUBMISSION_READ`. (안의 경영지원부 칸·지급 처리는 그대로 `mayProcessBilling`.)
- 청구 요청 목록·처리, 정산 확인 목록·일괄 등록: 경영지원부 속성 → `BILLING_REQUEST_READ` / `SETTLEMENT_READ` (`mayHandleBillingRequests`·`mayHandleSettlements`, 시스템관리자는 항상).
- 역할 관리 길 4개: `superuser: true, permission: NEOTMS_PERMISSION_ROLE_ADMIN` — `routeAllows` 가 superuser 길에 permission 이 적혀 있으면 그 권한도 통과시킨다. 사용자 속성 바꾸기 등 나머지 superuser 길은 그대로 시스템관리자만.
- 선결제·내 정보 서버 길은 그대로 anyStaff (메뉴만 권한으로).
- 결정: 속성 판단 대신 역할 권한만으로 (팀장님 "가"). PO 승인 권한 설명도 "등록자가 승인까지 하는 흐름" 으로 고침.
