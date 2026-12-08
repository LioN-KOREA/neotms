/**
 * IMC 세부작업 엑셀 표의 계산 (팀장님 2026-12-08) — 붙여넣기·끌어서 복사.
 *
 * 칸 번호: 0 대분류 · 1 소분류 · 2 액면 예산 · 3 실 예산 (차액은 계산 칸이라 쓰지 않는다).
 * - 붙여넣기: 다른 엑셀에서 복사한 칸들을 고른 칸부터 그 모양 그대로. 줄이 모자라면 늘린다,
 *   넘치는 열은 버린다. 금액 칸은 쉼표·₩·원을 지우고 숫자만(못 읽으면 비움).
 * - 끌어서 복사: 한 칸의 값을 같은 열(아래·위) 또는 같은 줄(왼쪽·오른쪽)로 **그대로** 복사한다
 *   (늘어나는 번호 없음, 팀장님 결정). 금액 칸에 숫자가 아닌 글은 들어가지 않는다.
 *
 * 테스트가 이 파일을 불러오므로 상대 경로 import 만 쓴다.
 */
import type { JobSubtask } from '../../apis/neotms.types'
import { normalizeAmount, parseClipboard } from '../payment/settlePaste'

export const SUBTASK_COLS = 4
const KEYS = ['major', 'minor', 'face', 'real'] as const
const isMoneyCol = (c: number) => c === 2 || c === 3

export function blankSubtask(faceVatIncl: boolean, realVatIncl: boolean): JobSubtask {
  return { major: '', minor: '', face: '', faceVatIncl, real: '', realVatIncl }
}

export function cellText(row: JobSubtask, c: number): string {
  return (row[KEYS[c]!] ?? '') as string
}

/** 칸에 넣을 값 — 금액 칸은 숫자만(못 읽으면 null = 넣지 않음). */
function valueFor(c: number, raw: string): string | null {
  const text = raw.trim()
  if (!isMoneyCol(c)) return text
  if (text === '') return ''
  return normalizeAmount(text)
}

function withCell(row: JobSubtask, c: number, value: string): JobSubtask {
  return { ...row, [KEYS[c]!]: value }
}

/** 여러 칸짜리 붙여넣기인가 — 한 칸짜리 글은 입력란의 보통 붙여넣기로 둔다. */
export function isMultiCellPaste(text: string): boolean {
  return /[\t\n]/.test(text.replace(/\r?\n+$/, ''))
}

export function pasteSubtasks(
  rows: readonly JobSubtask[],
  r: number,
  c: number,
  text: string,
  defaults: { face: boolean; real: boolean },
): JobSubtask[] {
  const data = parseClipboard(text)
  const next = rows.map((x) => ({ ...x }))
  data.forEach((line, i) => {
    const at = r + i
    while (next.length <= at) next.push(blankSubtask(defaults.face, defaults.real))
    line.forEach((raw, j) => {
      const col = c + j
      if (col >= SUBTASK_COLS) return
      const v = valueFor(col, raw)
      if (v !== null) next[at] = withCell(next[at]!, col, v)
    })
  })
  return next
}

/** (from) 칸의 값을 (to) 까지 같은 열이나 같은 줄로 그대로 복사한다. from 과 to 가 같은 줄·열이 아니면 그대로. */
export function fillSubtasks(
  rows: readonly JobSubtask[],
  from: { r: number; c: number },
  to: { r: number; c: number },
): JobSubtask[] {
  const src = rows[from.r]
  if (!src) return [...rows]
  const value = cellText(src, from.c)
  const next = rows.map((x) => ({ ...x }))
  if (to.c === from.c) {
    const [a, b] = from.r <= to.r ? [from.r, to.r] : [to.r, from.r]
    for (let i = a; i <= b; i++) if (next[i] && i !== from.r) next[i] = withCell(next[i]!, from.c, value)
  } else if (to.r === from.r) {
    const [a, b] = from.c <= to.c ? [from.c, to.c] : [to.c, from.c]
    for (let c = a; c <= b; c++) {
      if (c === from.c || c >= SUBTASK_COLS) continue
      const v = valueFor(c, value)
      if (v !== null) next[from.r] = withCell(next[from.r]!, c, v)
    }
  }
  return next
}

/** 끌기 중인 범위 — 더 많이 움직인 방향(세로/가로) 하나로 맞춘다. */
export function fillTarget(from: { r: number; c: number }, over: { r: number; c: number }): { r: number; c: number } {
  return Math.abs(over.r - from.r) >= Math.abs(over.c - from.c) ? { r: over.r, c: from.c } : { r: from.r, c: over.c }
}

/** (at) 자리에 빈 줄 n 개를 끼운다 — 우클릭 '위/아래에 행 삽입' (팀장님 2026-12-08). */
export function insertSubtaskRows(
  rows: readonly JobSubtask[],
  at: number,
  n: number,
  defaults: { face: boolean; real: boolean },
): JobSubtask[] {
  const pos = Math.max(0, Math.min(rows.length, at))
  const add = Array.from({ length: Math.max(0, n) }, () => blankSubtask(defaults.face, defaults.real))
  return [...rows.slice(0, pos), ...add, ...rows.slice(pos)]
}

/** 고른 줄들을 뺀다 — 우클릭 '행 삭제'. */
export function deleteSubtaskRows(rows: readonly JobSubtask[], picked: ReadonlySet<number>): JobSubtask[] {
  return rows.filter((_, i) => !picked.has(i))
}
