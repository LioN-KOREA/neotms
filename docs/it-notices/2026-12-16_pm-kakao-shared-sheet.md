# PM 공용시트 "카카오" 추가 (서버 API 추가, DB 구조 변경 없음)

- 날짜: 2026-12-16
- DB 표·열·제약 변경 없음. 마이그레이션 없음.

## 추가된 API (Lambda `imcsheet/NeotmsPmKakao.ts`)
- `GET /api/v0/pm-kakao`, `PATCH /format`, `GET|POST /history`
- `GET|POST /api/v0/pm-kakao/handovers`, `POST /handovers/answer`
- 권한: `WORKSPACE_READ` 라우트 + 매니저에서 PM·시스템관리자만.

## 저장 위치
- `imc_dash_sheet` 에 문서 두 개: team `@KAKAO`(시트), `@KAKAO-HO`(인계 상태).
- 알림은 `staff_notice` 에 작업 없이(kind handover/accept/reject) 넣습니다.
- `/api/v0/me/badges` 의 인계 수에 카카오 대기 건을 더합니다.

## 그 밖
- `readJson` 을 `NeotmsPmSheet.dbops.ts` 에서 export 했습니다.

## 나중에 살펴볼 것
- `@KAKAO-HO` 문서는 계속 늘어납니다(받은 건은 남고, 거절 건은 내용까지 남음). 512KB 에 닿으면 인계 보내기가 모두 실패하므로 정리 방법이 필요합니다.
- `imc_dash_sheet.data` 는 한 문서 512KB 제한입니다. 카카오 시트는 대략 1,000행 안팎에서 가득 찰 수 있어, 그 전에 연도별 문서 분리 등을 검토해야 합니다.
