/**
 * 별도 관리 프로젝트 라벨 (팀장님 2026-11-30) — 시트 자리에서 묶음 찾기, 합계·자동 상태, 취합·배치 규칙.
 *
 * 라벨은 개인 설정(`prefs.view.labels`)이고, 묶음의 범위는 자리로 정해진다:
 *   시작 행(작업 행이면 `label.jobId`, 빈 줄이면 그 줄의 `label.role = 'start'`) … 끝 행(빈 줄 `role = 'end'`).
 * 그 사이 행이 모두 라벨의 행이다. 추가 행(`role = 'item'`)은 +로 만든 빈 줄이다.
 *
 * 이 파일은 화면 코드를 가져오지 않는다 — 서버 테스트(jest)가 그대로 시험한다.
 */
import type { PmFreeRow, PmLabel, PmLabelRule, PmLabelState } from '../../apis/pmsheet.types'
import { applySlots, freeRowId, isFreeRowId, freePosOf, liveFreeRows } from './freeRows'

/** 취합·배치 규칙 — 메뉴 순서대로. */
export const LABEL_RULES: readonly PmLabelRule[] = ['customer', 'contact', 'project', 'group']
export const LABEL_RULE_NAMES: Record<PmLabelRule, string> = { customer: '동일 고객사', contact: '동일 담당자', project: '동일 프로젝트', group: '동일 그룹' }

/** 시작 행의 진행 상태 — 간략화한 네 가지. */
export const LABEL_STATES: readonly PmLabelState[] = ['대기', '진행', '완료', '취소']
/** 이 상태가 되면 라벨 안의 행은 끝난 것으로 본다. */
export const LABEL_DONE_STATE = '납품 완료'
/** 라벨의 '완료 행 숨기기' 에 들어가는 진행 상태. */
export const LABEL_HIDDEN_STATES: ReadonlySet<string> = new Set([LABEL_DONE_STATE, '홀딩/캔슬'])
/** 시작 행의 '통합 열' — 번역본 도착일부터 감수자까지. */
export const LABEL_MERGE_FROM = 'trEday'
export const LABEL_MERGE_TO = 'reviewer'
/** 시작 행에서 라벨 안 행들의 합계를 보이는 열. */
export const LABEL_SUM_KEYS = ['trVolume', 'rvVolume'] as const

export interface LabelSpan {
  id: string
  label: PmLabel
  /** 시작·끝 자리 id (작업 id 또는 'f:자리'). */
  start: string
  end: string
  startIdx: number
  endIdx: number
  /** 시작과 끝 사이의 자리들 (추가 행 포함). */
  members: string[]
}

export type LabelRole = 'start' | 'item' | 'member' | 'end'

/** 빈 줄 자리 → 라벨 표시. */
function marksOf(freeRows: readonly PmFreeRow[]): Map<string, NonNullable<PmFreeRow['label']>> {
  const out = new Map<string, NonNullable<PmFreeRow['label']>>()
  for (const r of liveFreeRows(freeRows)) if (r.label) out.set(freeRowId(r.pos), r.label)
  return out
}

/** 자리 목록에서 라벨 묶음을 찾는다 — 시작과 끝이 다 있고 순서가 맞는 것만. */
export function labelSpans(slots: readonly string[], freeRows: readonly PmFreeRow[], labels: readonly PmLabel[] | undefined): LabelSpan[] {
  const marks = marksOf(freeRows)
  const out: LabelSpan[] = []
  for (const label of labels ?? []) {
    const startIdx = label.jobId
      ? slots.indexOf(label.jobId)
      : slots.findIndex((s) => marks.get(s)?.id === label.id && marks.get(s)?.role === 'start')
    const endIdx = slots.findIndex((s) => marks.get(s)?.id === label.id && marks.get(s)?.role === 'end')
    if (startIdx < 0 || endIdx <= startIdx) continue
    out.push({ id: label.id, label, start: slots[startIdx]!, end: slots[endIdx]!, startIdx, endIdx, members: slots.slice(startIdx + 1, endIdx) })
  }
  return out.sort((a, b) => a.startIdx - b.startIdx)
}

/** 자리 → 그 자리가 속한 라벨과 역할. */
export function labelRoles(spans: readonly LabelSpan[], freeRows: readonly PmFreeRow[]): Map<string, { id: string; role: LabelRole }> {
  const marks = marksOf(freeRows)
  const out = new Map<string, { id: string; role: LabelRole }>()
  for (const s of spans) {
    out.set(s.start, { id: s.id, role: 'start' })
    for (const m of s.members) {
      if (out.has(m)) continue
      const mark = marks.get(m)
      out.set(m, { id: s.id, role: mark?.id === s.id && mark.role === 'item' ? 'item' : 'member' })
    }
    out.set(s.end, { id: s.id, role: 'end' })
  }
  return out
}

/** 라벨의 행을 하나라도 옮기면 그 라벨 전체가 같이 움직인다 — 옮길 자리들을 라벨 단위로 넓힌다. */
export function expandToLabels(slots: readonly string[], ids: readonly string[], spans: readonly LabelSpan[]): string[] {
  const pick = new Set(ids)
  for (const s of spans) {
    const all = [s.start, ...s.members, s.end]
    if (all.some((id) => pick.has(id))) all.forEach((id) => pick.add(id))
  }
  return slots.filter((s) => pick.has(s))
}

/** `slot` 이 어느 라벨의 안(시작·끝 제외)에 있으면 그 라벨. */
export function spanContaining(spans: readonly LabelSpan[], slot: string): LabelSpan | null {
  return spans.find((s) => s.members.includes(slot)) ?? null
}

/** 추가 행 번호: 01, 02 … (시작 행 ID 뒤에 붙는다 — '12-01'). */
export const itemNo = (index: number) => String(index + 1).padStart(2, '0')

/** 숫자로 읽기 (쉼표 무시). 숫자가 아니면 null. */
export function asVolume(text: string | null | undefined): number | null {
  const t = (text ?? '').replace(/,/g, '').trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** 합계 글자 — 숫자가 하나도 없으면 ''. */
export function sumText(values: readonly (string | null | undefined)[]): string {
  const nums = values.map(asVolume).filter((n): n is number => n !== null)
  if (nums.length === 0) return ''
  const total = nums.reduce((a, b) => a + b, 0)
  return total.toLocaleString('ko-KR', { maximumFractionDigits: 2 })
}

/** 자동 상태 — 라벨 안 행이 하나 이상이고 모두 '납품 완료' 면 완료, 아니면 진행. */
export function autoLabelState(memberStates: readonly (string | null | undefined)[]): PmLabelState {
  return memberStates.length > 0 && memberStates.every((s) => s === LABEL_DONE_STATE) ? '완료' : '진행'
}

/** 보이는 시작 행 상태 — 손으로 고른 값은 그때의 자동 상태가 그대로일 때만. */
export function shownLabelState(label: PmLabel, auto: PmLabelState): PmLabelState {
  return label.state && label.stateAuto === auto ? label.state : auto
}

/** 행 정보 (취합·배치 판단용). 빈 줄은 PRCODE 글자만 있다. */
export interface SlotInfo {
  /** 업체명·업체 담당 (팀장님 2026-12-16 — 동일 고객사·동일 담당자). */
  cusName?: string
  cusMgr?: string
  prjCode: string
  projectId: string | null
  jobGroup: string | null
}

/** 두 행이 라벨 규칙상 같은지 — 동일 프로젝트: PRCODE, 동일 그룹: 같은 프로젝트의 같은 작업 그룹. */
export function sameFor(kind: PmLabelRule, a: SlotInfo, b: SlotInfo): boolean {
  const code = (x: SlotInfo) => x.prjCode.trim().toLowerCase()
  const name = (v: string | undefined) => (v ?? '').trim().toLowerCase()
  const sameCus = name(a.cusName) !== '' && name(a.cusName) === name(b.cusName)
  if (kind === 'customer') return sameCus
  // 담당자는 같은 고객사의 같은 담당자.
  if (kind === 'contact') return sameCus && name(a.cusMgr) !== '' && name(a.cusMgr) === name(b.cusMgr)
  if (kind === 'project') return code(a) !== '' && code(a) === code(b)
  return !!a.projectId && a.projectId === b.projectId && !!a.jobGroup && a.jobGroup === b.jobGroup
}

/**
 * 기존 행 취합 — 라벨 밖에서 규칙이 같은 행들. 다른 라벨에 속한 행은 건드리지 않는다(그 라벨이 깨지므로).
 */
export function gatherCandidates(
  slots: readonly string[],
  spans: readonly LabelSpan[],
  target: LabelSpan,
  kind: PmLabelRule,
  infoOf: (slot: string) => SlotInfo | null,
): string[] {
  const start = infoOf(target.start)
  if (!start) return []
  const inLabels = new Set(spans.flatMap((s) => [s.start, ...s.members, s.end]))
  return slots.filter((slot) => {
    if (inLabels.has(slot)) return false
    const info = infoOf(slot)
    return !!info && sameFor(kind, start, info)
  })
}

/** 자리 목록에서 `ids` 를 빼고 `span` 의 끝 행 바로 위(라벨 맨 아래)에 넣는다. */
export function moveIntoSpan(slots: readonly string[], ids: readonly string[], span: LabelSpan): string[] {
  const gone = new Set(ids)
  const rest = slots.filter((s) => !gone.has(s))
  const at = rest.indexOf(span.end)
  const moving = slots.filter((s) => gone.has(s))
  return at < 0 ? [...rest, ...moving] : [...rest.slice(0, at), ...moving, ...rest.slice(at)]
}

/** 새로 인계 받은 작업을 넣을 라벨 — 배치 규칙이 맞는 첫 라벨. */
export function placeLabelFor(spans: readonly LabelSpan[], job: SlotInfo, infoOf: (slot: string) => SlotInfo | null): LabelSpan | null {
  for (const s of spans) {
    const kind = s.label.place
    if (!kind) continue
    const start = infoOf(s.start)
    if (start && sameFor(kind, start, job)) return s
  }
  return null
}

/** 옵션 칸 글자 — '배치: 동일 프로젝트 · 취합: 동일 그룹 11. 30(월) 14:20'. 날짜 모양은 `when` 이 만든다. */
export function labelOptionText(label: PmLabel, when: (iso: string) => string): string {
  const place = label.place ? `배치: ${LABEL_RULE_NAMES[label.place]}` : '배치 없음'
  // 취합 노트는 칸에 보이지 않는다 — 배치 노트만 (팀장님 2026-11-30).
  void when
  return place
}

/**
 * 자리 목록대로 새 자리를 정하되, `added` 의 임시 id('n:…') 자리에는 새 빈 줄(라벨 표시 등)을 만든다.
 * `marks` 로 기존 빈 줄의 라벨 표시를 바꿀 수 있다 (null 이면 표시를 지운다).
 */
export function layoutWith(
  order: readonly string[],
  freeRows: readonly PmFreeRow[],
  added: Readonly<Record<string, Omit<PmFreeRow, 'pos'>>> = {},
  marks: ReadonlyMap<string, PmFreeRow['label'] | null> = new Map(),
): { jobPos: Map<string, number>; freeRows: PmFreeRow[] } {
  // 표시를 바꿀 빈 줄 — 없던 줄이면(아무것도 없는 자리) 새로 만든다.
  let base: PmFreeRow[] = freeRows.map((r) => ({ ...r }))
  for (const [slot, mark] of marks) {
    if (!isFreeRowId(slot)) continue
    const pos = freePosOf(slot)
    let row = base.find((r) => r.pos === pos)
    if (!row) {
      row = { pos, values: {} }
      base.push(row)
    }
    if (mark) row.label = mark
    else delete row.label
  }
  base = liveFreeRows(base)
  const plain = order.map((id) => (added[id] ? 'f:-1' : id))
  const r = applySlots(plain, base)
  order.forEach((id, i) => {
    const a = added[id]
    if (a) r.freeRows.push({ ...a, pos: i })
  })
  r.freeRows.sort((a, b) => a.pos - b.pos)
  return r
}

/**
 * 라벨의 '완전히 빈 행' (팀장님 2026-12-17) — 추가 행(`item`)인데 적힌 값이 하나도 없는 줄.
 * 라벨을 처음 만들 때 PRCODE·작업명이 미리 채워진 줄은 빈 행으로 치지 않는다.
 */
export function isBlankItem(row: PmFreeRow | undefined): boolean {
  return !!row && row.label?.role === 'item' && !Object.values(row.values ?? {}).some((v) => String(v ?? '').trim() !== '')
}

/** 빈 행이 하나도 없는 라벨들 — 그 라벨 맨 아래(끝 띠 바로 위)에 빈 행을 하나 넣어야 한다. */
export function spansNeedingBlank(spans: readonly LabelSpan[], freeRows: readonly PmFreeRow[]): LabelSpan[] {
  const byId = new Map(liveFreeRows(freeRows).map((r) => [freeRowId(r.pos), r]))
  return spans.filter((sp) => !sp.members.some((m) => isBlankItem(byId.get(m))))
}

/** `spans` 마다 끝 띠 바로 위에 빈 행을 하나씩 끼운 자리 목록과, 그 새 행(임시 id 'n:blank…') 정의. */
export function withBlankItems(
  order: readonly string[],
  spans: readonly LabelSpan[],
): { order: string[]; added: Record<string, Omit<PmFreeRow, 'pos'>> } {
  const added: Record<string, Omit<PmFreeRow, 'pos'>> = {}
  const ends = new Map(spans.map((sp, i) => [sp.end, { id: `n:blank${String(i)}`, label: sp.id }]))
  const out: string[] = []
  for (const slot of order) {
    const hit = ends.get(slot)
    if (hit) {
      out.push(hit.id)
      added[hit.id] = { values: {}, label: { id: hit.label, role: 'item' } }
    }
    out.push(slot)
  }
  return { order: out, added }
}

/**
 * 붙여넣기가 라벨의 끝을 넘는지 (팀장님 2026-12-17). `anchor`·`end` 는 화면 행 번호(위에서 0부터),
 * `lines` 는 붙여넣을 줄 수. 반환: 끝 띠 자리부터 넘치는 줄 수(= 새로 만들 행 수). 넘치지 않으면 0.
 * 붙여넣기는 고른 칸에서 아래로 줄마다 한 행씩 써 내려가므로, 끝 띠 행에 닿는 줄부터가 넘치는 줄이다.
 */
export function pasteOverflow(anchor: number, end: number, lines: number): number {
  if (anchor < 0 || end <= anchor || lines < 1) return 0
  return Math.max(0, anchor + lines - end)
}

/** 클립보드 글자 → 줄·칸 (탭·줄바꿈 표). 끝의 빈 줄 하나와 줄 끝의 \r 은 버린다. */
export function parseClipboardTable(text: string): string[][] {
  const t = text.replace(/\r?\n$/, '')
  if (t === '') return []
  return t.split('\n').map((line) => line.replace(/\r$/, '').split('\t'))
}

/** 새 라벨 id. */
export const newLabelId = () => `L${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
