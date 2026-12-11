/**
 * 인계 메일을 스레드 답장으로 — 본문 조립 (팀장님 2026-12-11).
 *
 * 인계정보 입력 창은 다른 메일 창들과 다르다. **본문을 서버가 만들고**, 미리보기를 열 때 비로소
 * 도착한다. 그래서 사람이 메일을 고르는 순간에는 인용문을 붙일 본문이 없다 — 고른 스레드를
 * 따로 들고 있다가, 미리보기를 만들 때 합친다. 그 합치는 규칙이 여기 있다.
 *
 * 화면(JobHandoverFlow)이 아니라 이 파일에 둔 이유는 하나다: 규칙을 **실행해서** 확인할 수 있게.
 * 세 가지 입력이 겹칠 때 어느 것이 이기는지가 규칙의 전부이고, 그건 눈으로 읽어 맞추는 것보다
 * 테스트로 묻는 쪽이 확실하다.
 */

/** 서버 `JobHandoverSchema.mailHtml` 의 상한과 같은 값. */
export const MAIL_HTML_MAX = 500_000

export interface MailBody {
  subject: string
  html: string
}

/**
 * 보낼 제목·본문 — 서버 양식, 고른 스레드, 미리보기에서 고친 본문을 겹쳐서.
 *
 * 이기는 순서는 **고친 본문 > 스레드 > 양식** 이다.
 *
 * - 고친 본문이 이기는 이유: 그것은 사람이 미리보기에서 눈으로 보고 손으로 고친 것이다. 화면은
 *   스레드를 고르거나 풀 때 고친 본문을 버리므로(`setMailEdit(null)`), 여기서 이기는 '고친 본문'
 *   은 항상 인용문까지 포함해 확인된 본문이다.
 * - 인용문이 **맨 아래**인 이유: 답장이 읽히는 순서다. 서버가 준 본문은 서명까지 품고 있으므로
 *   양식 → 서명 → 인용문 순서가 되고, 프로젝트 인계메일(서버 쪽)의 순서와 같다.
 * - 제목은 **바꿔 치운다**. Hiworks API 에 `In-Reply-To` 가 없어서, 받는 사람의 메일 프로그램이
 *   같은 대화로 묶는 단서는 제목뿐이다.
 */
export function threadedMailBody(
  composed: MailBody,
  thread: { subject: string; quotedHtml: string } | null,
  edited: MailBody | null,
): MailBody {
  if (edited) return edited
  if (!thread) return composed
  return { subject: thread.subject, html: composed.html + thread.quotedHtml }
}

/**
 * 서버가 받아 줄 수 있는 길이인가.
 *
 * 인용문은 400,000 자까지, 서명은 100,000 자까지 올 수 있는데 `mailHtml` 의 상한은 500,000 자다.
 * 그대로 보내면 서버가 400 으로 거절하고, 그 메시지는 valibot 의 것이라 "무엇을 하라" 가 없다.
 */
export function mailBodyTooLong(body: MailBody): boolean {
  return body.html.length > MAIL_HTML_MAX
}
