# 템플릿 프로젝트 생성 — project_template 표·새 권한 PROJECT_TEMPLATE (db/055)

팀장님 요청(2026-12-18)으로 옛 TMS '주간 프로젝트 생성' 을 업무 > 프로젝트 [템플릿 프로젝트 생성] 단추로 옮겼습니다. DB 구조 변경과 백엔드 API 추가가 있어 알려 드립니다.

## DB (db/055_project_template.sql — 재실행 가능, dev 적용 완료)
- **새 표 `project_template`**: 프로젝트 이름 형식·고객사·담당자·분야·세부작업 단가·PO 줄(`po_lines` jsonb). 고객사·번역가·직원은 id 가 아니라 **이름 글자**로 보관하고 실행할 때 이름으로 찾습니다(운영에만 있는 직원이 dev 에 없어도 템플릿이 같게 동작).
- **새 권한 `NEOTMS_PERMISSION_PROJECT_TEMPLATE`**: `ck_sys_role_permission` CHECK 목록에 1개 추가(목록은 051 의 것에 이 하나만 더함). L10N 역할·시스템관리자에게 부여. L10N 에 `PO_APPROVE` 도 확실히 있게 함(자동 승인에 필요).
- 처음 템플릿 14개 시드(주간 6 + 선택 전용 8). 같은 `tpl_key` 가 있으면 건드리지 않음.
- **번호 주의**: `048_*`·`053_*` 가 각각 두 개 있습니다(제 `048_payment_po_approve`/진우 님 `048_translator_rrn`, 제 `053_remove_po_state`/진우 님 `053_translator_legacy_fields`). 다음 번호는 **056**.

## 백엔드
- `/api/v0/project-templates` GET·POST, `/:id` PATCH·DELETE — 모두 `PROJECT_TEMPLATE` 권한. 템플릿 보관만 합니다.
- 프로젝트·작업·PO 를 만들고 PO 를 승인하는 일은 화면이 **기존 API** 를 차례로 부릅니다(권한·검사 그대로). 새 Lambda·CDK 변경 없음.

## 화면
- 템플릿 프로젝트 생성 4단계 창(날짜 → 템플릿 → 확인 → 결과·엑셀), 템플릿 편집 창.
- (같은 배포) 프로젝트 청구 페이지: 법인 드롭다운(L10N 은 LioNKOREA 기본), 청구요청액/매출액·청구액/매출액 열, 검색분류 토글 폭, 일괄 청구 창 금액 칸 안내 글 쉼표.
