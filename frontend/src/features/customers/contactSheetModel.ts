/** 고객사 담당자 시트의 칸·줄 다루기 (팀장님 2026-12-10) — 화면은 ContactSheet.tsx. jest 가 바로 불러 쓴다. */
import type { CustomerContact } from '../../apis/neotms.types'

export const CONTACT_COLUMNS = [
  { key: 'name', label: '이름', required: true, width: '12%' },
  { key: 'dept', label: '부서', required: false, width: '12%' },
  { key: 'position', label: '직책', required: false, width: '9%' },
  { key: 'phone', label: '연락처', required: false, width: '13%' },
  { key: 'mobile', label: '핸드폰', required: false, width: '13%' },
  { key: 'email', label: '이메일', required: true, width: '20%' },
  { key: 'note', label: '비고', required: false, width: undefined },
] as const
type ColKey = (typeof CONTACT_COLUMNS)[number]['key']
const N = CONTACT_COLUMNS.length
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** 시트 한 줄 — 저장된 담당자면 id 가 있다. */
export interface ContactSheetRow {
  key: string
  id: string | null
  cells: string[]
}
let seq = 0
export const blankContactRow = (): ContactSheetRow => ({ key: `n${String(++seq)}`, id: null, cells: Array<string>(N).fill('') })
/** `tail` — 끝에 빈 줄 하나를 둘지 (입력 시트는 둠, 목록 시트는 안 둠). */
export const contactRowsOf = (contacts: readonly CustomerContact[], minRows = 5, tail = true): ContactSheetRow[] => {
  const rows = contacts.map((c) => ({ key: c.id ?? `n${String(++seq)}`, id: c.id, cells: CONTACT_COLUMNS.map((col) => c[col.key] ?? '') }))
  while (rows.length < minRows) rows.push(blankContactRow())
  return tail ? [...rows, blankContactRow()] : rows
}
export const isBlankRow = (r: ContactSheetRow) => r.cells.every((v) => v.trim() === '')

/**
 * 저장할 담당자 목록과 문제 줄(0부터). 빈 줄은 뺀다. 이름·이메일이 없거나 이메일 모양이 틀리면 문제.
 * 머리글 줄(이름·이메일 …)을 같이 붙여넣었으면 그 줄도 뺀다.
 */
export function readContactRows(rows: readonly ContactSheetRow[]): { contacts: CustomerContact[]; bad: Map<number, string> } {
  const contacts: CustomerContact[] = []
  const bad = new Map<number, string>()
  rows.forEach((r, i) => {
    if (isBlankRow(r) || isHeaderLine(r.cells)) return
    const v = (k: ColKey) => r.cells[CONTACT_COLUMNS.findIndex((c) => c.key === k)]!.trim() || null
    const name = v('name')
    const email = v('email')
    if (!name) bad.set(i, '이름이 비어 있습니다')
    else if (!email) bad.set(i, '이메일이 비어 있습니다')
    else if (!EMAIL.test(email)) bad.set(i, '이메일 모양이 아닙니다')
    contacts.push({ id: r.id, name, dept: v('dept'), position: v('position'), phone: v('phone'), mobile: v('mobile'), email, note: v('note') })
  })
  return { contacts, bad }
}
const isHeaderLine = (cells: readonly string[]) => cells[0]?.trim() === '이름' && /이메일|e-?mail/i.test(cells[5] ?? '')

