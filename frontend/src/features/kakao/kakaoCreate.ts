/**
 * 카카오 시트 '업무 생성' (팀장님 2026-12-23) — 빈 줄 판정·언어 칸 글·비고 말머리·저장 값.
 * 화면을 가져오지 않는다 (jest 가 그대로 시험).
 */
import { fixKakaoEdits, KAKAO_LANGS, START_STATUS } from './kakaoModel'

export const SOURCE_LANGS = ['한국어', '영어'] as const
export const AGIT_CHOICES = ['번역', '톡'] as const
export const TIME_CHOICES = ['오전', '오후', 'ASAP'] as const
/** 비고 한 칸 한도 (서버 저장·인계 한도와 같다). */
export const REMARK_MAX = 2000

export interface KakaoForm {
  day: string
  agit: string
  manager: string
  content: string
  source: string
  /** 도착어 — 언어 열 문자(H~W). */
  targets: string[]
  prjCode: string
  due: string
  time: string
  remark: string
  path: string
  agitText: string
  gdocs: string
  words: string
  chars: string
}

/** 경로 기본값 — 연·월은 오늘, 폴더 날짜는 '날짜' 칸(비었으면 오늘). */
export function defaultPath(today: string, day: string): string {
  const folder = (day || today).replace(/-/g, '')
  return `Z:\\PM\\★ 프로젝트\\ㅋ\\카카오\\이재원\\${today.slice(0, 4)}년\\${today.slice(5, 7)}월\\${folder}\\order`
}

/** 그 줄에 적힌 값이 하나도 없는가 (서식만 있는 칸은 빈 칸). */
export function isBlankRow(values: Readonly<Record<string, string | undefined>>, rowId: string): boolean {
  const head = `${rowId}:`
  return !Object.entries(values).some(([k, v]) => k.startsWith(head) && !!v?.trim())
}

/** 도착어로 고를 수 있는 열 — 출발어와 같은 언어는 뺀다. */
export const targetChoices = (source: string) => KAKAO_LANGS.filter((l) => l.lang !== source)

/** 언어 칸 글: 출발어 첫 글자 + 도착어가 하나면 그 첫 글자, 둘 이상이면 '다'. */
export function langCode(source: string, targets: readonly string[]): string {
  const picked = KAKAO_LANGS.filter((l) => targets.includes(l.col))
  if (!source || picked.length === 0) return ''
  return source.charAt(0) + (picked.length === 1 ? picked[0]!.lang.charAt(0) : '다')
}

/* --- 비고 말머리 ('*' → '-') --- */

const MARK = /^\s*([*\-•])\s*/

/** 줄을 '말머리 + 빈칸 + 글' 로. 말머리가 없으면 `fallback`. */
const withMark = (line: string, fallback: string) => {
  const m = MARK.exec(line)
  const mark = m ? (m[1] === '-' ? '-' : '*') : fallback
  return `${mark} ${m ? line.slice(m[0].length) : line.trimStart()}`
}

export interface TextState {
  text: string
  start: number
  end: number
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1
const markOfLine = (text: string, at: number) => {
  const from = lineStart(text, at)
  const to = text.indexOf('\n', from)
  return MARK.exec(text.slice(from, to < 0 ? undefined : to))?.[1] === '-' ? '-' : '*'
}

/** Enter — 같은 단계의 말머리를 달고 새 줄. */
export function bulletEnter(s: TextState): TextState {
  const insert = `\n${markOfLine(s.text, s.start)} `
  const at = s.start + insert.length
  return { text: s.text.slice(0, s.start) + insert + s.text.slice(s.end), start: at, end: at }
}

/**
 * 브라우저가 이미 줄을 바꾼 뒤 — 한글 조합 중 Enter 는 keydown 에서 가로챌 수 없어, 새 줄에 윗줄의 말머리를 단다.
 */
export function bulletAfterBreak(s: TextState): TextState {
  if (s.text.charAt(s.start - 1) !== '\n') return s
  const insert = `${markOfLine(s.text, s.start - 1)} `
  const at = s.start + insert.length
  return { text: s.text.slice(0, s.start) + insert + s.text.slice(s.start), start: at, end: at }
}

/** Ctrl+] (아래 단계 '-') · Ctrl+[ (위 단계 '*') — 고른 줄 모두. */
export function bulletLevel(s: TextState, mark: '*' | '-'): TextState {
  const from = lineStart(s.text, s.start)
  const next = s.text.indexOf('\n', s.end)
  const to = next < 0 ? s.text.length : next
  const before = s.text.slice(from, to).split('\n')
  const after = before.map((line) => `${mark} ${line.replace(MARK, '').trimStart()}`)
  const block = after.join('\n')
  const firstShift = after[0]!.length - before[0]!.length
  const text = s.text.slice(0, from) + block + s.text.slice(to)
  const start = Math.max(from + 2, s.start + firstShift)
  const end = s.start === s.end ? start : Math.max(start, s.end + block.length - (to - from))
  return { text, start, end }
}

/** 붙여넣기 — 줄마다 말머리가 있으면 그대로(모양만 맞춤), 없으면 지금 줄의 단계를 단다. */
export function bulletPaste(s: TextState, pasted: string): TextState {
  const current = markOfLine(s.text, s.start)
  const head = s.text.slice(0, s.start)
  const from = lineStart(s.text, s.start)
  const typed = head.slice(from)
  // 지금 줄에 말머리만 있으면 첫 줄이 그 자리를 그대로 쓴다.
  const atBlank = typed.replace(MARK, '').trim() === ''
  const lines = pasted.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n')
  const out = lines.map((line, i) => (i === 0 && !atBlank ? line : withMark(line, current))).join('\n')
  const kept = atBlank ? s.text.slice(0, from) : head
  const at = kept.length + out.length
  return { text: kept + out + s.text.slice(s.end), start: at, end: at }
}

/** 저장 모양 — 말머리만 남은 줄·빈 줄은 빼고, 말머리 없는 줄에는 '*'. */
export function cleanRemark(text: string): string {
  return text
    .split('\n')
    .filter((line) => line.replace(MARK, '').trim() !== '')
    .map((line) => withMark(line, '*').trimEnd())
    .join('\n')
}

/* --- 저장 --- */

export function formProblem(form: KakaoForm): string {
  if (form.targets.length > 0 && !form.source) return '출발어를 골라 주세요.'
  if (form.source && form.targets.length === 0) return '도착어를 골라 주세요.'
  if (cleanRemark(form.remark).length > REMARK_MAX) return `비고는 ${String(REMARK_MAX)}자까지 적을 수 있습니다.`
  return ''
}

/** 그 줄에 쓸 칸 값(열쇠 → 값, 날짜의 숨은 열쇠 포함). 빈 칸은 넣지 않는다. */
export function createValues(form: KakaoForm, rowId: string, year: number): Record<string, string> {
  const cols: Record<string, string> = {
    B: form.day,
    C: form.agit,
    D: form.manager.trim(),
    E: form.content.trim(),
    F: langCode(form.source, form.targets),
    G: form.prjCode.trim(),
    X: form.words.trim(),
    Y: form.chars.trim(),
    Z: form.due,
    AA: form.time.trim(),
    AB: cleanRemark(form.remark),
    AC: form.path.trim(),
    AD: form.agitText.trim(),
    AE: form.gdocs.trim(),
  }
  for (const l of targetChoices(form.source)) if (form.targets.includes(l.col)) cols[l.col] = START_STATUS
  const fixed = fixKakaoEdits(
    Object.entries(cols)
      .filter(([, text]) => text !== '')
      .map(([col, text]) => ({ rowId, col, text })),
    [],
    year,
  )
  const out: Record<string, string> = Object.fromEntries(fixed.edits.map((e) => [`${e.rowId}:${e.col}`, e.text]))
  for (const [k, v] of Object.entries(fixed.keys)) if (v) out[k] = v
  return out
}
