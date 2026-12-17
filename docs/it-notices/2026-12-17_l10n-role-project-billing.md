# L10N 역할·프로젝트 청구 메뉴·영세율·청구요청 메일 첨부·PO 승인 시 상태 전환 (db/049)

팀장님 요청(2026-12-17). dev 에 적용 완료, 배포 전.

## DB (db/049_l10n_role_project_billing.sql — dev 적용됨)
- `ck_sys_role_permission` 에 `NEOTMS_PERMISSION_PROJECT_BILLING_READ` 추가 (새 메뉴 업무 > 프로젝트 청구).
- `sys_role` 에 `L10N` 역할 추가 (처음 만들 때만 PRJ_MGR 권한 복사 + 프로젝트 청구). 시스템관리자 전체 권한 재부여.
- `sys_code` WORK 에 `PE`(Post-editing) 추가, 편집 이하 순서 +1.
- `billing_request.vat_zero boolean NOT NULL DEFAULT false` (영세율 — 세액 0).

## 백엔드(Lambda) 변경
- 청구 요청 API: L10N 역할 허용, `vatZero`·`files`(S3 키 `billing/…`, 최대 10) 입력, 메일에 첨부 전송.
- PO 승인(`PoApprovalOps`): 승인하면 `po_state` 가 '미승인'이면 '진행'으로(상태 시각 갱신), 승인 해제하면 '진행'이면 '미승인'으로. 그 밖 상태는 그대로. (이전에는 승인해도 상태 칸이 '미승인'으로 남았음)

## 프런트 (참고)
- 프로젝트 청구 메뉴·일괄 청구 요청/청구, L10N 청구 요청 메일 양식, 시간 단추 우클릭 저장(화면별), PO 복사·다운로드(PDF/zip)·일괄등록, 번역가 지급 방법·원천징수 필수, 고객사 통화 자동 전환.
- 다음 DB 번호: 050.
