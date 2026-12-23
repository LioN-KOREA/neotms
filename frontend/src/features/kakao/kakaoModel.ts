/**
 * PM 공용시트 "카카오" (팀장님 2026-12-16) — 칸 배치·값 다듬기·인계 행 만들기. 화면을 가져오지 않는다 (jest 가 그대로 시험).
 *
 * 열: A 인계 | B 날짜 | C 아지트 | D 담당자 | E 내용 | F 언어 | G PRCODE | H~W 16개 언어 |
 *     X 분량(단어수) | Y 분량(자수) | Z 납기일 | AA 시간 | AB 비고 | AC 경로 | AD 아지트 | AE 구글닥스
 * - 1행: A1 [월별 라벨링] 단추, B1(C1 까지) [완료 업무 숨김/표시] 단추(숨은 열쇠 'h1:_hidedone'), H~W 는 그 언어 담당 PM (고르면 이름 + 숨은 열쇠 'h1:_pm_<열>' 에 사람 id).
 * - 2행: 머리글. 아래는 적는 줄 'd1'…
 * - 날짜·납기일: 어떤 날짜 모양이든 'mm/dd' 로 보이고, 전체 날짜는 숨은 열쇠 '<줄>:_dB'·'<줄>:_dZ'.
 * - 월별 라벨링(숨은 열쇠 'h1:_month'): 적은 줄을 날짜 순으로 놓고 달마다 라벨 줄(완료 업무 모양, 지난해는 상·하반기로 한 번 더).
 *   지난 달은 접어 둔다. 접고 편 상태는 사람마다(브라우저). 값은 옮기지 않는다(보이는 순서만).
 */
import type { PmStyle } from '../../apis/pmsheet.types'
import { applyFreeValuesAndFormulas, formatThousands, makeEmpty, type GridRowModel } from '../imcsheet/imcGridModel'
import type { DashCellModel, DashRowModel, DashSheetSpec } from '../imcdash/imcDashModel'
import { normalizeDay } from '../payment/settlePaste'

export const KAKAO_NAME = '카카오'
export const KAKAO_BASE = '/api/v0/pm-kakao'

/** 언어 열 — 머리글과, PM 업무 시트 '번역어' 칸에 적을 이름. */
export const KAKAO_LANGS: readonly { col: string; head: string; lang: string }[] = [
  { col: 'H', head: '영어', lang: '영어' },
  { col: 'I', head: '일본어', lang: '일본어' },
  { col: 'J', head: '중간', lang: '중국어(간체)' },
  { col: 'K', head: '중번', lang: '중국어(번체)' },
  { col: 'L', head: '인도네시아', lang: '인도네시아어' },
  { col: 'M', head: '프랑스', lang: '프랑스어' },
  { col: 'N', head: '독일', lang: '독일어' },
  { col: 'O', head: '이탈리아', lang: '이탈리아어' },
  { col: 'P', head: '터키', lang: '터키어' },
  { col: 'Q', head: '러시아', lang: '러시아어' },
  { col: 'R', head: '베트남', lang: '베트남어' },
  { col: 'S', head: '태국', lang: '태국어' },
  { col: 'T', head: '아랍어', lang: '아랍어' },
  { col: 'U', head: '스페인어(유럽)', lang: '스페인어' },
  { col: 'V', head: '포르투갈(남미)', lang: '포르투갈어' },
  { col: 'W', head: '말레이시아', lang: '말레이시아어' },
]
const LANG_COLS = new Set(KAKAO_LANGS.map((l) => l.col))

export const KAKAO_COLS = ['B', 'C', 'D', 'E', 'F', 'G', ...KAKAO_LANGS.map((l) => l.col), 'X', 'Y', 'Z', 'AA', 'AB', 'AC', 'AD', 'AE']
const TAIL: Record<string, string> = { X: '분량(단어수)', Y: '분량(자수)', Z: '납기일', AA: '시간', AB: '비고', AC: '경로', AD: '아지트', AE: '구글닥스' }
export const KAKAO_LABELS: Record<string, string> = {
  B: '날짜',
  C: '아지트',
  D: '담당자',
  E: '내용',
  F: '언어',
  G: 'PRCODE',
  ...Object.fromEntries(KAKAO_LANGS.map((l) => [l.col, l.head])),
  ...TAIL,
}
export const KAKAO_WIDTH: Record<string, number> = {
  B: 64, C: 70, D: 90, E: 240, F: 60, G: 110,
  ...Object.fromEntries(KAKAO_LANGS.map((l) => [l.col, 88])),
  X: 90, Y: 90, Z: 64, AA: 64, AB: 200, AC: 200, AD: 90, AE: 140,
}

export const AGIT_COLORS: Record<string, PmStyle> = { 톡: { bg: '#CFBAD9' }, 번역: { bg: '#D4EDBC' } }
export const STATUS_COLORS: Record<string, PmStyle> = {
  착수: { bg: '#ABCADD', fg: '#000000' },
  진행중: { bg: '#FFE5A0', fg: '#000000' },
  번역완료: { bg: '#B10202', fg: '#FFFFFF' },
  납품완료: { bg: '#9C9C9C', fg: '#FFFFFF' },
  컨펌: { bg: '#3D3D3D', fg: '#FFFFFF' },
  취소: { bg: '#E6E6E6', fg: '#000000' },
}
export const KAKAO_STATUSES = Object.keys(STATUS_COLORS)
export const START_STATUS = '착수'
export const WORKING_STATUS = '진행중'
export const TRANSLATED_STATUS = '번역완료'
export const DELIVERED_STATUS = '납품완료'
/** 1행 PM 칸 색 — 보내 주신 엑셀의 사람 색. */
const PM_COLORS: Record<string, string> = {
  이수림: '#FFFFBF',
  장은혜: '#E4F4FF',
  이예진: '#D9F3A5',
  김재윤: '#EAD1DC',
  홍현정: '#BEECEA',
  이현정: '#B4A7D6',
  지혜린: '#A4C2F4',
  서기쁨: '#B6D7A8',
}
const HEAD: PmStyle = { bg: '#FFD966', bold: true, align: 'center', wrap: 'wrap' }
/* 라벨 줄 색 — 완료 업무 시트와 같다 (올해 달 / 지난해 달 / 반기). */
const MONTH_BG = '#FF6D01'
const PAST_MONTH_BG = '#3D85C6'
const HALF_BG = '#5F6368'
const CENTER: PmStyle = { align: 'center' }
const DATE_COLS = new Set(['B', 'Z'])
const NUM_COLS = new Set(['X', 'Y'])
export const KAKAO_MIN_ROWS = 50

export const pmKey = (col: string) => `h1:_pm_${col}`
export const dayKey = (rowId: string, col: string) => `${rowId}:_d${col}`
export const MONTH_KEY = 'h1:_month'
export const HIDE_DONE_KEY = 'h1:_hidedone'
export const handoverKey = (rowId: string, col: string) => `${rowId}|${col}`

export function normalizeKakaoCols(order?: readonly string[]): string[] {
  // 옛 A 열(인계 단추)은 없앴다 (팀장님 2026-12-22) — 저장된 열 순서에 남아 있어도 뺀다.
  const list = (order ?? []).filter((c, i, a) => c !== 'A' && a.indexOf(c) === i)
  return [...list, ...KAKAO_COLS.filter((c) => !list.includes(c))]
}

export interface KakaoStaff {
  id: string
  name: string
}
export interface KakaoHandoverState {
  status: 'pending' | 'accepted' | 'rejected'
  toName: string
  sig: string
}

/** 인계한 내용이 바뀌었는지 알아보는 꼬리 — 날짜·담당자·내용. */
export function rowSig(values: Readonly<Record<string, string>>, rowId: string): string {
  return ['B', 'D', 'E'].map((c) => (values[`${rowId}:${c}`] ?? '').trim()).join('\u0001').slice(0, 300)
}

export const lineIds = (values: Readonly<Record<string, string>>): string[] => {
  const out = new Set<string>()
  for (const [k, v] of Object.entries(values)) {
    const m = /^([^:]+):([A-Z]{1,2})$/.exec(k)
    if (m && v && !m[1]!.startsWith('h')) out.add(m[1]!)
  }
  return [...out]
}

const mmdd = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}`
/** 그 줄의 전체 날짜 — 숨은 열쇠, 없으면(붙여넣기 등) 보이는 글을 올해로. */
export function fullDay(values: Readonly<Record<string, string>>, rowId: string, col: string, year: number): string {
  const shown = (values[`${rowId}:${col}`] ?? '').trim()
  if (!shown) return ''
  const kept = values[dayKey(rowId, col)]
  if (kept && mmdd(kept) === shown) return kept
  return normalizeDay(shown, year) ?? ''
}

/** 라벨 줄 id — 'mon-2026-12'(달)·'mon-2025-h1'(지난해 반기)·'mon-none'(날짜 없음). */
export const monthRowId = (ym: string) => `mon-${ym.slice(0, 7)}`
export const halfRowId = (ym: string) => `mon-${ym.slice(0, 4)}-h${Number(ym.slice(5, 7)) <= 6 ? '1' : '2'}`
/** 이번 달 'yyyy-mm' (한국). */
export const kstMonth = (now: Date = new Date()) => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 7)
/** 처음 모양 — 반기와 지난 달은 접고, 이번 달·앞으로의 달·'날짜 없음'·반기 안의 달은 편다. */
export function foldByDefault(id: string, nowYm: string): boolean {
  if (id === 'mon-none') return true
  if (/-h[12]$/.test(id)) return false
  const ym = id.slice('mon-'.length)
  return ym.slice(0, 4) < nowYm.slice(0, 4) || ym >= nowYm
}
/** 사람이 접고 편 것을 더한다 — 기본과 같아진 것은 지워, 달이 바뀌면 다시 기본대로 접힌다. */
export function mergeFolds(folds: Readonly<Record<string, boolean>>, change: Readonly<Record<string, boolean>>, nowYm: string): Record<string, boolean> {
  return Object.fromEntries(Object.entries({ ...folds, ...change }).filter(([id, open]) => open !== foldByDefault(id, nowYm)))
}

export function buildKakaoGrid(input: {
  mayEdit: boolean
  colOrder?: readonly string[]
  extraRows?: readonly { id: string; after: string }[]
  hiddenRows?: readonly string[]
  values?: Readonly<Record<string, string | undefined>>
  handovers?: Readonly<Record<string, KakaoHandoverState>>
  staff: readonly KakaoStaff[]
  year: number
  now?: Date
  /** 기본과 다르게 접고 편 라벨 (라벨 줄 id → 펼침). */
  folds?: Readonly<Record<string, boolean>>
}): DashRowModel[] {
  const cols = normalizeKakaoCols(input.colOrder)
  const { mayEdit } = input
  const values = (input.values ?? {}) as Record<string, string>
  const month = values[MONTH_KEY] === '1'
  const empty = () => makeEmpty(cols, mayEdit) as Record<string, DashCellModel>
  const rows: DashRowModel[] = []

  const top = empty()
  for (const c of cols) top[c] = { ...top[c]!, base: CENTER }
  const hideDone = values[HIDE_DONE_KEY] === '1'
  // 날짜~내용(B~E) 1행을 합쳐 왼쪽부터 단추 셋 (팀장님 2026-12-22).
  top.B = {
    text: '',
    editable: false,
    base: { align: 'left' },
    colspan: 4,
    buttons: [
      // 누르면 할 일을 적고, 전환마다 색을 달리한다 (팀장님 2026-12-23).
      month ? { action: 'month', label: '월별 라벨링 해제', tone: 'orange' } : { action: 'month', label: '월별 라벨링 표시', tone: 'blue' },
      hideDone ? { action: 'done', label: '완료 업무 표시', tone: 'purple' } : { action: 'done', label: '완료 업무 숨김', tone: 'green' },
      { action: 'take', label: '인계 받기' },
    ],
  }
  const names = input.staff.map((s) => s.name)
  for (const l of KAKAO_LANGS) top[l.col] = { ...top[l.col]!, base: CENTER, choices: names, caretEdge: true }
  rows.push({ id: 'h1', kind: 'head', fmtRow: 'h1', cells: top })
  const head = empty()
  for (const c of cols) head[c] = { text: KAKAO_LABELS[c] ?? '', editable: !KAKAO_LABELS[c] && mayEdit, free: !KAKAO_LABELS[c], base: HEAD }
  rows.push({ id: 'h2', kind: 'head', fmtRow: 'h2', cells: head })

  let last = 0
  for (const id of lineIds(values)) {
    const m = /^d(\d+)$/.exec(id)
    if (m) last = Math.max(last, Number(m[1]))
  }
  const count = Math.max(KAKAO_MIN_ROWS, last + 20)
  const lineCells = () => {
    const c = empty()
    c.B!.base = CENTER
    c.C = { ...c.C!, base: CENTER, choices: Object.keys(AGIT_COLORS), caretEdge: true, choiceColors: AGIT_COLORS }
    c.F!.base = CENTER
    for (const l of KAKAO_LANGS) c[l.col] = { ...c[l.col]!, base: CENTER, choices: KAKAO_STATUSES, caretEdge: true, choiceColors: STATUS_COLORS }
    c.X!.base = { align: 'right' }
    c.Y!.base = { align: 'right' }
    c.Z!.base = CENTER
    c.AA!.base = CENTER
    return c
  }
  const lines: DashRowModel[] = []
  for (let i = 1; i <= count; i++) lines.push({ id: `d${String(i)}`, kind: 'line', fmtRow: `d${String(i)}`, cells: lineCells() })
  for (const ex of input.extraRows ?? []) {
    const row: DashRowModel = { id: ex.id, kind: 'line', fmtRow: ex.id, cells: lineCells() }
    const at = lines.findIndex((r) => r.id === ex.after)
    if (at >= 0) lines.splice(at + 1, 0, row)
    else lines.push(row)
  }
  const hidden = new Set(input.hiddenRows ?? [])
  const all = [...rows, ...lines].filter((r) => !hidden.has(r.id))
  applyFreeValuesAndFormulas(all as unknown as GridRowModel[], cols, values, input.now ?? new Date())

  for (const r of all) {
    if (r.id === 'h1') {
      for (const l of KAKAO_LANGS) {
        const cell = r.cells[l.col]!
        const color = PM_COLORS[cell.text]
        if (color) cell.base = { ...cell.base, bg: color }
      }
    }
    if (r.kind !== 'line') continue
    const cells = r.cells
    // 경로는 마우스를 올리면 복사 단추, 아지트·구글닥스는 적힌 주소로 링크 (팀장님 2026-12-23).
    const path = cells.AC?.text
    if (path) cells.AC!.copy = path
    for (const c of ['AD', 'AE']) if (cells[c]) cells[c]!.looseLink = true
    const agit = AGIT_COLORS[cells.C?.text ?? '']
    if (agit) cells.C!.base = { ...cells.C!.base, ...agit }
    for (const c of LANG_COLS) {
      const paint = STATUS_COLORS[cells[c]?.text ?? '']
      if (paint) cells[c]!.base = { ...cells[c]!.base, ...paint }
    }
    for (const c of NUM_COLS) {
      const cell = cells[c]
      if (cell?.text && /^-?[\d,]+(\.\d+)?$/.test(cell.text)) cell.text = formatThousands(cell.text.replace(/,/g, ''))
    }
    for (const c of DATE_COLS) {
      const cell = cells[c]
      if (cell?.text && !normalizeDay(cell.text, input.year)) cell.bad = true
    }
    // 인계 상태 — 언어 칸에 마우스를 올리면 누구에게 어떻게 됐는지 (A 열을 없앴다, 팀장님 2026-12-22).
    const sig = rowSig(values, r.id)
    for (const l of KAKAO_LANGS) {
      const h = input.handovers?.[handoverKey(r.id, l.col)]
      const cell = cells[l.col]
      if (h && h.sig === sig && cell) cell.tip = `${h.toName}: ${h.status === 'pending' ? '대기' : h.status === 'accepted' ? '수락' : '거절'}`
    }
  }

  const isLine = (r: DashRowModel) => r.kind === 'line'
  // 완료 업무 숨김 — 상태를 적은 언어가 모두 '납품완료' 인 줄 (취소는 세지 않는다). 값은 그대로, 보이기만.
  const done = (r: DashRowModel) => {
    const states = KAKAO_LANGS.map((l) => r.cells[l.col]?.text ?? '').filter((s) => s && s !== '취소')
    return states.length > 0 && states.every((s) => s === '납품완료')
  }
  // 월별 라벨링 중에는 이번 달 업무만 숨긴다 — 다른 달은 라벨에 접혀 있고 행은 그대로 (팀장님 2026-12-23).
  const thisMonth = (r: DashRowModel) => fullDay(values, r.id, 'B', input.year).slice(0, 7) === kstMonth(input.now)
  const shows = (r: DashRowModel) => !(hideDone && isLine(r) && done(r) && (!month || thisMonth(r)))
  // 행 번호는 숨기거나 접기 전 순서로 매긴다 — 안 보이는 줄의 번호는 건너뛴다 (팀장님 2026-12-23).
  const numbered = (list: DashRowModel[]) => {
    list.forEach((r, i) => (r.no = i + 1))
    return list
  }
  if (!month) return numbered(all).filter(shows)

  const dayOf = (r: DashRowModel) => fullDay(values, r.id, 'B', input.year)
  const filled = all.filter(isLine).filter((r) => cols.some((c) => !!r.cells[c]?.text))
  const blank = all.filter(isLine).filter((r) => !filled.includes(r))
  // 날짜 없는 줄은 맨 끝. 같은 날짜는 원래 순서.
  const sorted = [...filled].sort((a, b) => (dayOf(a) || '9999').localeCompare(dayOf(b) || '9999'))
  const nowYm = kstMonth(input.now)

  const shownIn = new Map<string, number>()
  const groupsOf = (r: DashRowModel): string[] => {
    const day = dayOf(r)
    if (!day) return ['mon-none']
    return day.slice(0, 4) < nowYm.slice(0, 4) ? [halfRowId(day), monthRowId(day)] : [monthRowId(day)]
  }
  for (const r of sorted) if (shows(r)) for (const g of groupsOf(r)) shownIn.set(g, (shownIn.get(g) ?? 0) + 1)

  const isOpen = (id: string) => input.folds?.[id] ?? foldByDefault(id, nowYm)

  const label = (id: string, nested: boolean): DashRowModel => {
    const half = /-h[12]$/.test(id)
    const [y, part] = id.slice('mon-'.length).split('-')
    const name = id === 'mon-none' ? '날짜 없음' : half ? `${y!}년 ${part === 'h1' ? '상반기' : '하반기'}` : `${y!}년 ${part!}월`
    const base: PmStyle = { bg: half ? HALF_BG : nested ? PAST_MONTH_BG : MONTH_BG, fg: '#FFFFFF', bold: true }
    const cells = empty()
    for (const c of cols) cells[c] = { text: '', editable: false, base }
    cells[cols[0]!] = { text: `${name}  ·  ${String(shownIn.get(id) ?? 0)}건`, editable: false, base, colspan: cols.length, fold: { open: isOpen(id), action: `${isOpen(id) ? 'fold-close' : 'fold-open'}:${id}`, indent: nested && !half } }
    return { id, kind: 'head', fmtRow: id, cells }
  }

  const full = all.filter((r) => !isLine(r))
  /** 줄 id → 그 줄을 감싸는 라벨들이 모두 펼쳐졌는가. */
  const open = new Map<string, boolean>()
  const seen = new Set<string>()
  for (const r of sorted) {
    const groups = groupsOf(r)
    let visible = true
    groups.forEach((id, depth) => {
      const nested = depth > 0
      if (!seen.has(id)) {
        seen.add(id)
        const row = label(id, nested)
        // 숨긴 줄뿐인 라벨은 보이지 않는다 (번호만 지나간다).
        open.set(id, visible && (shownIn.get(id) ?? 0) > 0)
        full.push(row)
      }
      visible = visible && isOpen(id)
    })
    open.set(r.id, visible)
    full.push(r)
  }
  return numbered([...full, ...blank]).filter((r) => shows(r) && (open.get(r.id) ?? true))
}

type Edit = { rowId: string; col: string; text: string }

/** 고친 값 다듬기 — 날짜 모양(mm/dd + 전체 날짜), 숫자 쉼표 빼기, PM 이름 ↔ id. */
export function fixKakaoEdits(edits: Edit[], staff: readonly KakaoStaff[], year: number): { edits: Edit[]; keys: Record<string, string> } {
  const keys: Record<string, string> = {}
  const out = edits.map((e) => {
    let text = e.text
    if (e.rowId === 'h1') {
      if (LANG_COLS.has(e.col)) keys[pmKey(e.col)] = staff.find((s) => s.name.toLowerCase() === text.trim().toLowerCase())?.id ?? ''
    } else if (!e.rowId.startsWith('h')) {
      if (DATE_COLS.has(e.col)) {
        const iso = text.trim() ? normalizeDay(text, year) : null
        keys[dayKey(e.rowId, e.col)] = iso ?? ''
        if (iso) text = mmdd(iso)
      }
      if (NUM_COLS.has(e.col) && /^\s*-?[\d,]+(\.\d+)?\s*$/.test(text)) text = text.replace(/[,\s]/g, '')
    }
    return { ...e, text }
  })
  return { edits: out, keys }
}

/** '18' · '18시' · '1800' · '18:00' → 'HH:MM', 못 읽으면 ''. */
export function hourText(text: string): string {
  const m = /^\s*(\d{1,2})\s*(?::|시)?\s*(\d{2})?\s*(?:분)?\s*$/.exec(text)
  if (!m) return ''
  const h = Number(m[1])
  const min = Number(m[2] ?? '0')
  if (h === 24 && min === 0) return '23:59'
  return h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` : ''
}

export interface KakaoSendItem {
  key: string
  to: string
  sig: string
  /** 화면 안내용 — 언어 이름. */
  lang: string
  /** 받는 PM 시트의 빈 줄에 들어갈 값. 업체명은 '내용'. */
  values: Record<string, string>
}

/**
 * 한 줄의 인계 (팀장님 2026-12-16): 상태가 적힌 언어만(취소 제외) 그 열 1행의 PM 에게, 언어마다 한 줄.
 * 같은 PM 의 두 번째 줄부터 비고는 '상동'. 이미 보냈고 내용이 그대로인 것(거절 제외)은 빠진다.
 */
export function expandKakaoRow(input: {
  values: Readonly<Record<string, string>>
  rowId: string
  staff: readonly KakaoStaff[]
  handovers?: Readonly<Record<string, KakaoHandoverState>>
  today: string
  /**
   * '내 업무 인계'·[인계 받기] (팀장님 2026-12-22) — 1행 PM 에게 보내는 대신 `me` 가 직접 가져간다.
   * 1행에 내 이름이 적힌 언어 열만 되고, 그 밖의 열은 `notMine` 으로 돌려준다. `cols` 가 있으면 그 언어 열만 본다.
   */
  take?: { me: string; cols?: readonly string[] }
}): { items: KakaoSendItem[]; noPm: string[]; already: string[]; notMine: string[] } {
  const { values, rowId } = input
  const v = (c: string) => (values[`${rowId}:${c}`] ?? '').trim()
  const year = Number(input.today.slice(0, 4))
  const sig = rowSig(values, rowId)
  const source = v('F').startsWith('한') ? '한국어' : '영어'
  const items: KakaoSendItem[] = []
  const noPm: string[] = []
  const already: string[] = []
  const notMine: string[] = []
  const counted = new Set<string>()
  for (const l of KAKAO_LANGS) {
    if (input.take?.cols && !input.take.cols.includes(l.col)) continue
    const status = v(l.col)
    if (!status || status === '취소') continue
    // 인계 받기는 '착수' 칸만 (팀장님 2026-12-22) — 받으면 화면이 '진행중' 으로 바꾼다.
    if (input.take && status !== START_STATUS) continue
    const owner = values[pmKey(l.col)] ?? ''
    if (input.take && owner !== input.take.me) {
      notMine.push(l.head)
      continue
    }
    const to = input.take ? input.take.me : owner
    if (!to || !input.staff.some((s) => s.id === to)) {
      noPm.push(l.head)
      continue
    }
    const key = handoverKey(rowId, l.col)
    const before = input.handovers?.[key]
    if (before && before.sig === sig && before.status !== 'rejected') {
      already.push(l.head)
      continue
    }
    const out: Record<string, string> = {
      handoverAt: fullDay(values, rowId, 'B', year) || input.today,
      cusCodeName: v('E'),
      cusMgrName: v('D'),
      lang: `${source}→${l.lang}`,
      // 숫자만 적은 분량은 쉼표를 빼고, 글로 적은 것은 그대로.
      trVolume: /^[\d,]+(\.\d+)?$/.test(v('X')) ? v('X').replace(/,/g, '') : v('X'),
      jobEday: fullDay(values, rowId, 'Z', year) || v('Z'),
      jobTime: hourText(v('AA')) || v('AA'),
      remark: counted.has(to) ? '상동' : v('AB'),
      prjCode: v('G'),
      path: v('AC'),
      pmState: '인계 수령',
    }
    counted.add(to)
    items.push({ key, to, sig, lang: l.head, values: Object.fromEntries(Object.entries(out).filter(([, x]) => x !== '')) })
  }
  return { items, noPm, already, notMine }
}

export function kakaoSpec(data: { staff: readonly KakaoStaff[]; handovers: Readonly<Record<string, KakaoHandoverState>>; year: number; folds?: Readonly<Record<string, boolean>> }): DashSheetSpec {
  return {
    colNames: KAKAO_LABELS,
    id: 'kakao',
    apiBase: KAKAO_BASE,
    queryKey: ['pm-kakao'],
    xlsxTitle: KAKAO_NAME,
    teamLabel: KAKAO_NAME,
    xlsxSheetName: KAKAO_NAME,
    defaultFreezeCols: 4,
    defaultFreezeRows: 2,
    width: KAKAO_WIDTH,
    isBaseCol: (c) => KAKAO_COLS.includes(c),
    normalizeCols: normalizeKakaoCols,
    build: (o) => buildKakaoGrid({ ...o, staff: data.staff, handovers: data.handovers, year: data.year, folds: data.folds }),
    fixEdits: (edits) => fixKakaoEdits(edits, data.staff, data.year),
  }
}

/**
 * 줄(3행부터) 우클릭 메뉴 (팀장님 2026-12-22) — 칸 하나든 여러 칸·여러 줄이든 고른 줄에 적용된다.
 * 머리 줄(1·2행)에는 없다.
 */
export const kakaoRowMenu = (rowId: string, values: Readonly<Record<string, string>>, _col: string, rowIds: readonly string[] = [rowId]): { label: string; action: string; disabled?: boolean }[] =>
  rowId.startsWith('h') || rowId.startsWith('mon-')
    ? []
    : [
        // 업무 생성 — 줄 하나를 골랐고 그 줄이 통째로 비었을 때만 누를 수 있다 (팀장님 2026-12-23).
        { label: '업무 생성', action: 'create', disabled: rowIds.length !== 1 || Object.entries(values).some(([k, v]) => k.startsWith(`${rowId}:`) && !!v.trim()) },
        { label: '인계 받기', action: 'take-mine' },
        { label: '번역완료 처리', action: 'translated' },
        { label: '납품완료 처리', action: 'delivered' },
      ]

/** '<줄>|<열>' 인계 열쇠 → 칸 값 열쇠 '<줄>:<열>'. */
export const cellKeyOfHandover = (key: string): string => key.replace('|', ':')

/**
 * 줄 우클릭 상태 처리 (팀장님 2026-12-22) — 바꿀 칸(칸 값 열쇠 → 새 상태).
 * - translated: 내 이름이 1행에 적힌 언어 열 중 '진행중' 인 칸 → '번역완료'
 * - delivered: 그 줄의 모든 언어 열 중 '착수'·'진행중'·'번역완료' 인 칸 → '납품완료' (빈 칸·취소·컨펌은 그대로)
 */
export function planKakaoStatus(kind: 'translated' | 'delivered', values: Readonly<Record<string, string>>, rowIds: readonly string[], me: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rowId of rowIds) {
    if (rowId.startsWith('h')) continue
    for (const l of KAKAO_LANGS) {
      const key = `${rowId}:${l.col}`
      const now = (values[key] ?? '').trim()
      if (kind === 'translated') {
        if (now === WORKING_STATUS && values[pmKey(l.col)] === me) out[key] = TRANSLATED_STATUS
      } else if (now === START_STATUS || now === WORKING_STATUS || now === TRANSLATED_STATUS) out[key] = DELIVERED_STATUS
    }
  }
  return out
}
