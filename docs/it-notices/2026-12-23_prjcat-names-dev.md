# dev DB: PRJCAT 분야 이름 10개 변경 (cfcbe8d 시드대로)

- 2026-12-23, dev DB(`lntfojvhdxggwmapxtln`)의 `sys_code` `PRJCAT_000001`~`000010` 의 `code_name`·`code_eng_name` 만 바꿨습니다 (스키마·프로젝트 행 변경 없음).
- `FIELD2` 는 `project.prj_field2` 가 참조 중이라 지우지 않았습니다.
- `PRJCAT_000001` 을 쓰던 시험 프로젝트 2건(PRJ_055556·055557)은 이제 '광고' 로 보입니다.
- '번역' 분야가 생겨 새 번역 프로젝트의 분야 기본값이 '번역' 이 됩니다.
