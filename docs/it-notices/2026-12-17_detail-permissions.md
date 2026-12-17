# DB 변경: 코드에 박혀 있던 권한 규칙 7개를 세부 권한으로 (db/050)

날짜: 2026-12-17 · 작성: 김재윤 팀장님 요청 (`dev/jaeyoon`)

## 무엇이 바뀌나

역할 이름·직원 속성(경영지원부 등)으로 코드에 직접 박혀 있어 "역할 관리"에서 못 바꾸던 규칙 7개를, 역할 관리의 세부 권한으로 옮겼습니다.

| 새 권한 | 위치(역할 관리) | 예전 규칙 | db/050 이 처음 부여하는 곳 |
|---|---|---|---|
| `PROJECT_BILLING_REQUEST` | 업무 > 프로젝트 세부 | 영업담당·L10N 역할 | SALES_MGR, L10N |
| `PROJECT_BILLING_SECTION` | 업무 > 프로젝트 세부 | PM 역할만 숨김 | PRJ_MGR 를 뺀 모든 역할 |
| `WORKSPACE_PM_SHEET` | 나의 업무 세부 | PM 역할 | PRJ_MGR |
| `WORKSPACE_SALES_SHEET` | 나의 업무 세부 | 영업담당 역할 | SALES_MGR |
| `INVOICE_SUBMISSION_PROCESS` | 인보이스 확인·제출 세부 | 경영지원부 속성 | 경영지원부 속성 직원이 있는 역할 |
| `SETTLEMENT_DELETE` | 정산 확인 세부 | 역할 이름이 경지부·경영지원부 | 이름이 그 둘인 역할 |
| `PREPAYMENT_WRITE` | 선결제 세부 | 영업·경영지원부·MICE·IMC·관리자 속성 | 그 속성 직원이 있는 역할 |

시스템관리자 역할은 늘 전부 가집니다 (`sys_role_grant_all_permissions`).

## DB 구조 변경

- `sys_role_permission` 의 `ck_sys_role_permission` CHECK 목록에 위 7개 이름 추가 (구조 변경은 이것 하나).
- 나머지는 `sys_role_permission` 행 추가(데이터)입니다. 재실행해도 안전합니다.
- 파일: `db/050_detail_permissions.sql` — dev DB(`lntfojvhdxggwmapxtln`)에 적용 예정(적용 시점은 배포 직전). 다음 DB 번호 051.

## 코드(Lambda) 변경

`mayRequestBilling`·`mayProcessBilling`(NeotmsBillingRequest), `mayDeleteSettlements`(NeotmsSettlements), `mayWritePrepayment`(NeotmsPrepayment), 워크시트 `canUsePmSheet`·`canUseSalesSheet`(NeotmsSheetAccess), 메뉴 배지(NeotmsBadges)가 역할 이름·속성 대신 `caller.permissions` 를 봅니다. CDK/인프라 변경은 없습니다.

## 알아 두실 점

1. 속성 → 권한 전환은 "그 속성을 가진 직원이 있는 역할 전체"에 부여합니다. 한 역할 안에 속성 있는 사람과 없는 사람이 섞여 있으면 없는 사람도 갑니다. dev 에서는 **영업담당자(SALES_MGR) 역할 4명 중 1명**이 해당(선결제 쓰기)합니다. 역할 관리에서 조정할 수 있습니다.
2. 시스템관리자는 모든 권한을 가지므로 결제 메뉴의 숫자 배지(청구 요청·인보이스)도 이제 보입니다 (예전: 경지부 역할만).
3. 새로 만드는 역할은 `PROJECT_BILLING_SECTION` 이 기본 꺼짐입니다 (예전: PM 역할 말고는 항상 보임). 필요하면 역할 관리에서 켭니다.
4. PM 시트의 "같은 PM 끼리 서로의 시트 보기"와 카카오 대기 목록은 아직 PM 역할 기준입니다(권한이 아니라 묶음 기준). PM 시트 권한만 받은 다른 역할은 자기 시트는 쓰되 PM 묶음에는 안 나옵니다.
