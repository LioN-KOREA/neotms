/**
 * '완료 업무' 시트의 [내 업무 이동]·[추가 업무] (팀장님 2026-12-02).
 *
 *   * 내 업무 이동: 보관 행을 지우고 내 업무로 되돌린다. 작업 행은 숨김을 풀고, 빈 줄(직접 만든 줄)은 보관된
 *     글자·서식으로 빈 줄을 다시 만든다. 진행 상태는 그대로('납품 완료').
 *   * 추가 업무: 보관 행은 두고, 그 내용을 내 업무에 **빈 줄**로 복사한다(작업과 연결하지 않음 — 팀장님 (가)).
 *     인계일 = 오늘, 업무·번역가 ~ E·시간 = 빈칸, 진행 상태 = '인계 수령'. 서식도 복사.
 *     PRCODE 가 있으면 빈 줄에서도 프로젝트 링크·[발행](작업은 PO 창에서 고름)이 그대로 된다.
 *   * 둘 다 내 업무의 **비어 있는 첫 자리부터** 놓는다 — 새 인계 작업과 같은 규칙.
 *
 * 보관 행의 칸은 '보이던 글자'(날짜 `12/05(금)`, 시간 `18`)라 빈 줄의 값(`2026-12-05`, `18:00`)으로 되돌린다.
 *
 * 이 파일은 화면 코드를 가져오지 않는다 — 서버 테스트가 그대로 시험한다.
 */
import type { PmFreeRow, PmStyle } from '../../apis/pmsheet.types'
import { applySlots, freePosOf, freeRowId, isBlankFreeRow, isFreeRowId, layoutPositions, liveFreeRows, placeInBlanks, slotsOf } from './freeRows'
import { ARCHIVE_LABEL_KEY } from './archiveLabel'

/** 열의 종류만 — sheetColumns 를 가져오지 않으려고. */
export interface ColumnKind {
  key: string
  kind: string
  source: string
}

export interface ArchiveRowLike {
  id: string
  jobId: string | null
  archivedAt: string
  cells: Record<string, { t: string; s?: PmStyle }>
  rowStyle: PmStyle
}

/** 추가 업무에서 비우는 열 — 업무, 번역가 ~ D·시간 (팀장님 2026-12-15). */
export const COPY_BLANK_KEYS = ['task', 'translator', 'trVolume', 'trPo', 'trEday', 'trTime', 'reviewer', 'rvVolume', 'rvPo', 'rvEday', 'rvTime', 'jobEday', 'jobTime'] as const
export const COPY_STATE = '인계 수령'
/** 추가 업무의 비고 (팀장님 2026-12-15) — 업무 시트는 비고(remark), 영업 시트는 비고(salesRemark). */
export const COPY_REMARK = '* 추가 업무'

/** KST 연도. */
function kstYear(iso: string): number {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? new Date().getFullYear() : new Date(t + 9 * 3600_000).getUTCFullYear()
}

/** 보이던 글자 → 빈 줄 값. 날짜(`12/05(금)`·`25/12/05(금)`)는 `YYYY-MM-DD`, 시간(`18`·`9:30`·`24`)은 `HH:MM`. */
export function rawOfShown(col: ColumnKind | undefined, text: string, archivedAt: string): string {
  const t = text.trim()
  if (!t || !col) return t
  const dateLike = col.kind === 'date' || col.source === 'custom'
  if (dateLike) {
    const m = /^(?:(\d{2})\/)?(\d{2})\/(\d{2})\([^)]*\)$/.exec(t)
    if (m) return `${m[1] ? `20${m[1]}` : String(kstYear(archivedAt))}-${m[2]}-${m[3]}`
  }
  if (col.kind === 'hour') {
    if (t === '24') return '23:59'
    const h = /^(\d{1,2})(?::(\d{2}))?$/.exec(t)
    if (h) return `${h[1]!.padStart(2, '0')}:${h[2] ?? '00'}`
  }
  return t
}

const isEmptyStyle = (s: PmStyle | undefined) => !s || Object.values(s).every((v) => v === null || v === undefined)

/**
 * 보관 행 → 빈 줄. 행 서식은 칸마다 깔고(빈 줄에는 행 서식이 없다) 칸 서식을 그 위에.
 * `copy` 면 추가 업무 — 인계일 오늘, 업무·번역가 ~ E·시간 빈칸, 진행 상태 '인계 수령'.
 */
export function freeRowOfArchive(row: ArchiveRowLike, columns: readonly ColumnKind[], pos: number, copy: { today: string } | null): PmFreeRow {
  const values: Record<string, string> = {}
  const styles: Record<string, PmStyle> = {}
  const byKey = new Map(columns.map((c) => [c.key, c]))
  const rowStyle = isEmptyStyle(row.rowStyle) ? null : row.rowStyle
  const keys = new Set([...columns.map((c) => c.key), ...Object.keys(row.cells)])
  keys.delete('rowNo')
  keys.delete(ARCHIVE_LABEL_KEY)
  for (const key of keys) {
    const cell = row.cells[key]
    const v = cell ? rawOfShown(byKey.get(key), cell.t, row.archivedAt) : ''
    if (v) values[key] = v
    const st = { ...(rowStyle ?? {}), ...(cell?.s ?? {}) }
    if (!isEmptyStyle(st)) styles[key] = st
  }
  if (copy) {
    for (const k of COPY_BLANK_KEYS) delete values[k]
    values.handoverAt = copy.today
    values.pmState = COPY_STATE
    const remarkKey = byKey.has('salesRemark') && !byKey.has('remark') ? 'salesRemark' : 'remark'
    values[remarkKey] = COPY_REMARK
  }
  return { pos, values, ...(Object.keys(styles).length > 0 ? { styles } : {}) }
}

/** 내 업무에서 비어 있는 자리 `n` 개 — 앞에서부터 (작업 행·글/꾸밈이 있는 빈 줄이 없는 자리). */
export function firstEmptySlots(
  jobs: readonly { jobId: string; ordNo: number | null; mergedInto?: string | null }[],
  freeRows: readonly PmFreeRow[] | undefined,
  n: number,
): number[] {
  const ids = new Set(jobs.map((j) => j.jobId))
  const top = jobs.filter((j) => !(j.mergedInto && ids.has(j.mergedInto)))
  const live = liveFreeRows(freeRows)
  const { posOf } = layoutPositions(top.map((j) => ({ jobId: j.jobId, ordNo: j.ordNo })), live)
  const taken = new Set([...posOf.values(), ...live.map((r) => r.pos)])
  const out: number[] = []
  for (let p = 0; out.length < n; p += 1) if (!taken.has(p)) out.push(p)
  return out
}

/**
 * 완료 업무 → 내 업무 (이동·추가 업무) 자리 (팀장님 2026-12-15) — 인계 받기와 같은 규칙(freeRows.placeInBlanks):
 * 위에서부터 구분선 위의 첫 전체 공란 행, 없으면 구분선 바로 위에 끼운다.
 * 돌려주는 `slots` 는 들어올 행들의 새 자리, `jobPos`·`freeRows` 는 끼워 넣느라 밀린 기존 행까지 반영한 새 배치.
 */
export function planLanding(
  jobs: readonly { jobId: string; ordNo: number | null; mergedInto?: string | null }[],
  freeRows: readonly PmFreeRow[] | undefined,
  n: number,
): { slots: number[]; jobPos: Map<string, number>; freeRows: PmFreeRow[] } {
  const ids = new Set(jobs.map((j) => j.jobId))
  const top = jobs.filter((j) => !(j.mergedInto && ids.has(j.mergedInto)))
  const live = liveFreeRows(freeRows)
  const { posOf } = layoutPositions(top.map((j) => ({ jobId: j.jobId, ordNo: j.ordNo })), live)
  const marks = Array.from({ length: n }, (_v, i) => `n:${String(i)}`)
  const order = placeInBlanks(slotsOf(posOf, live), marks, live)
  const slots = marks.map((m) => order.indexOf(m))
  const r = applySlots(order.map((s) => (s.startsWith('n:') ? 'f:-1' : s)), live)
  return { slots, jobPos: r.jobPos, freeRows: r.freeRows }
}

/**
 * 라벨 묶음이 있는 [내 업무 이동] 자리 (팀장님 2026-12-16). `units` = 차례대로 옮길 덩어리의 행 수
 * (라벨 묶음은 시작~끝 전부, 낱개 행은 1). 묶음은 **이어진** 빈 줄이 있어야 한다(사이에 다른 행이 끼면 라벨에
 * 섞이므로) — 구분선 위에서 첫 자리, 없으면 구분선 바로 위에 끼운다. 낱개 행은 `planLanding` 과 같은 규칙.
 * `blocked` = 이미 있는 라벨 안의 자리.
 */
export function planRestore(
  jobs: readonly { jobId: string; ordNo: number | null; mergedInto?: string | null }[],
  freeRows: readonly PmFreeRow[] | undefined,
  units: readonly number[],
  blocked: (slot: string) => boolean = () => false,
): { slots: number[]; jobPos: Map<string, number>; freeRows: PmFreeRow[] } {
  const ids = new Set(jobs.map((j) => j.jobId))
  const top = jobs.filter((j) => !(j.mergedInto && ids.has(j.mergedInto)))
  const live = liveFreeRows(freeRows)
  const { posOf } = layoutPositions(top.map((j) => ({ jobId: j.jobId, ordNo: j.ordNo })), live)
  let order = slotsOf(posOf, live)
  const byPos = new Map(live.map((r) => [r.pos, r]))
  const div = live.filter((r) => r.divider).sort((a, b) => a.pos - b.pos)[0]
  const divId = div ? freeRowId(div.pos) : null
  const blank = (s: string | undefined) => s === undefined || s === 'f:-1' || (isFreeRowId(s) && s !== divId && !blocked(s) && isBlankFreeRow(byPos.get(freePosOf(s))))
  const marks = units.map((n, u) => Array.from({ length: n }, (_v, i) => `n:${String(u)}:${String(i)}`))
  // 묶음 먼저 — 낱개가 묶음 자리를 쪼개지 않게.
  for (const block of marks.filter((m) => m.length > 1)) {
    const d = divId ? order.indexOf(divId) : -1
    const last = d >= 0 ? d - block.length : order.length
    let at = -1
    for (let i = 0; i <= last && at < 0; i += 1) if (block.every((_m, k) => blank(order[i + k]))) at = i
    if (at >= 0) order.splice(at, block.length, ...block)
    else order.splice(d >= 0 ? d : order.length, 0, ...block)
  }
  order = placeInBlanks(
    order,
    marks.filter((m) => m.length === 1).map((m) => m[0]!),
    live,
    blocked,
  )
  const slots = marks.flat().map((m) => order.indexOf(m))
  const r = applySlots(order.map((s) => (s.startsWith('n:') ? 'f:-1' : s)), live)
  return { slots, jobPos: r.jobPos, freeRows: r.freeRows }
}
