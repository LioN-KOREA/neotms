# 메일은 반드시 미리보기를 거쳐 발송 — 작업 인계 메일 수정본 받기

- 날짜: 2026-12-10 · 브랜치 dev/jaeyoon · DB 변경 없음
- 요청: 팀장님 — 어떤 버튼도 메일을 바로 보내지 않고, 미리보기 창에서 확인·수정한 뒤에만 발송.

## 백엔드 변경 (하나)
- `JobHandoverSchema` 에 `mailSubject`(≤500)·`mailHtml`(≤500,000) 선택 칸 추가. 있으면 `NeotmsJobHandover` 가 그 제목·본문(서명 포함 완성본)을 그대로 하이웍스로 보낸다. 없으면 예전처럼 서버 양식(`composeHandoverMail` + `signatureHtml`).
- 청구 요청·인보이스 제출·PO 의뢰메일은 이미 화면에서 만든 제목·본문을 받고 있어 서버 변경 없음.

## 화면
- 공용 `frontend/src/shared/ui/MailPreviewModal.tsx` — 청구 요청, 인보이스 제출·메일송부, 작업 인계·발송, PO 의뢰메일 네 곳의 발송이 모두 이 창의 발송 버튼을 거친다.
