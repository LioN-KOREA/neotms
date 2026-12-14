# 언어 및 통번역 PO 품의서(하이웍스 양식 1431) 올리기

팀장님 요청(2026-12-14)으로 **언어 및 통번역 PO** 도 품의를 올릴 수 있게 했습니다. DB 스키마·CDK 변경은 없습니다.

## 바뀐 것 (백엔드)
- `hiworks/NeotmsApprovalDocument.ts` — 기존 품의 기안 두 주소(`/api/v0/purchase-orders/approval-document/preview`, `/api/v0/purchase-orders/approval-document`)가 PO 구분이 비었거나 `LINGUISTICS` 인 PO 도 받습니다.
  - 언어 PO 는 **한 건씩만** 받습니다(여러 건이면 400).
  - 양식 번호 **1431**(기안하기 목록의 '품의서')로 올립니다. IMC·MICE 는 그대로 16540.
  - 요청 본문에 선택 칸 `subject`(제목의 품의 항목, 기본 '공증')와 `background`(요청 배경 글)가 생겼습니다.
  - 제목은 서버가 `{고객사명} {품의 항목} 비용 지급 요청 건 ({작업자명})` 으로 다시 만듭니다.
  - 미리보기 응답에 `ling`(고객사·작업자·납기일·프로젝트 코드·지급 비용)이 붙습니다.
- 새 파일 `purchase-orders/NeotmsLingApprovalDocument.ts` — 문서 HTML.
  - 지급 비용 = `po_price_ksum`(없으면 `po_price_sum`) + 부가세 10%(원 미만 반올림).
- 언어 PO 는 시트 '품의 완료' 표시를 하지 않습니다(`markApprovalDone` 은 IMC·MICE 만).

## 화면
- 언어 PO 품의 단추를 세 곳에 두었습니다.
  - 프로젝트 상세 PO 목록 [품의]·[품의 기안]
  - PO 목록 줄마다 [품의]
  - PM 업무 시트의 번역가·감수자 칸 우클릭 '품의 기안'
- 모든 PO 등록 창에 PO 구분 토글(번역/IMC/MICE)을 두었습니다. 기본값은 사용자 역할을 따릅니다. 서버 변경은 없습니다.
