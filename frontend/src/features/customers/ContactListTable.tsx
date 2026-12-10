/**
 * 고객사 등록·수정창의 '담당자 목록' (팀장님 2026-12-10) — 시트가 아닌 일반 표.
 * 열: 이름 · 부서 · 직책 · 연락처 · 핸드폰 · 이메일 · 비고 · (관리). 머리글은 색칠(업무 워크시트 머리글 색).
 * 줄 오른쪽 [수정] → 그 줄이 입력칸으로 바뀌고 [완료]·[취소]. [삭제] → 확인창 뒤 목록에서 뺀다.
 * 바뀐 내용은 창 아래 [저장] 때 고객사와 함께 저장된다 (CustomerFormModal).
 */
import { useState } from 'react'
import { askConfirmText } from '@/shared/ui/dialogs'
import ui from '@/shared/ui/ui.module.css'
import { formatPhoneKr } from '@/shared/utils/inputText'
import { CONTACT_COLUMNS, readContactRows, type ContactSheetRow } from './contactSheetModel'
import css from './customer.module.css'

/** 머리글 색 — 업무 워크시트 머리글과 같은 노랑 (PmSheet HEADER_BG). */
export const CONTACT_LIST_HEADER_BG = '#FFD966'

export function ContactListTable(props: {
  rows: ContactSheetRow[]
  onChange: (rows: ContactSheetRow[]) => void
  bad?: ReadonlyMap<number, string>
  disabled?: boolean
}) {
  const { rows, onChange, disabled = false } = props
  const [editing, setEditing] = useState<{ key: string; cells: string[] } | null>(null)
  const [why, setWhy] = useState<string | null>(null)

  const startEdit = (r: ContactSheetRow) => {
    setEditing({ key: r.key, cells: [...r.cells] })
    setWhy(null)
  }
  const finish = () => {
    if (!editing) return
    const check = readContactRows([{ key: editing.key, id: null, cells: editing.cells }])
    const problem = check.bad.get(0)
    if (problem) {
      setWhy(problem)
      return
    }
    onChange(rows.map((r) => (r.key === editing.key ? { ...r, cells: editing.cells.map((v) => v.trim()) } : r)))
    setEditing(null)
    setWhy(null)
  }
  const remove = async (r: ContactSheetRow) => {
    const name = r.cells[0] || '이 담당자'
    if (!(await askConfirmText(`${name} 담당자를 목록에서 지울까요?\n창 아래 [저장]을 눌러야 실제로 지워집니다. 지난 프로젝트 기록은 그대로 남습니다.`, { tone: 'danger', confirmLabel: '삭제' }))) return
    onChange(rows.filter((x) => x.key !== r.key))
    if (editing?.key === r.key) setEditing(null)
  }

  if (rows.length === 0) return <div className={css.empty}>아직 담당자가 없습니다.</div>
  return (
    <div className={ui.tableWrap}>
      <table className={css.list}>
        <colgroup>
          {CONTACT_COLUMNS.map((c) => (
            <col key={c.key} style={c.width ? { width: c.width } : undefined} />
          ))}
          <col style={{ width: 112 }} />
        </colgroup>
        <thead>
          <tr>
            {CONTACT_COLUMNS.map((c) => (
              <th key={c.key} style={{ background: CONTACT_LIST_HEADER_BG, color: '#202124' }}>
                {c.label}
              </th>
            ))}
            <th style={{ background: CONTACT_LIST_HEADER_BG, color: '#202124', textAlign: 'center' }}>관리</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const on = editing?.key === r.key
            const problem = props.bad?.get(i)
            return (
              <tr key={r.key} className={on ? css.editingRow : undefined} style={problem && !on ? { background: '#fdecea' } : undefined} title={problem}>
                {CONTACT_COLUMNS.map((c, j) => (
                  <td key={c.key} title={on ? undefined : r.cells[j] || undefined}>
                    {on ? (
                      <input
                        className={ui.input}
                        style={{ height: 26, padding: '2px 6px', fontSize: 12, width: '100%', boxSizing: 'border-box' }}
                        aria-label={c.label}
                        value={editing.cells[j] ?? ''}
                        autoFocus={j === 0}
                        onChange={(e) => {
                          const v = c.key === 'phone' || c.key === 'mobile' ? formatPhoneKr(e.target.value) : e.target.value
                          setEditing((p) => (p ? { ...p, cells: p.cells.map((x, k) => (k === j ? v : x)) } : p))
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            finish()
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            e.stopPropagation()
                            setEditing(null)
                            setWhy(null)
                          }
                        }}
                      />
                    ) : (
                      r.cells[j] || <span className={ui.cellMuted}>-</span>
                    )}
                  </td>
                ))}
                <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                  {on ? (
                    <span style={{ display: 'inline-flex', gap: 4 }}>
                      <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnPrimary}`} onClick={finish} disabled={disabled}>
                        완료
                      </button>
                      <button
                        type="button"
                        className={`${ui.btn} ${ui.btnSm}`}
                        onClick={() => {
                          setEditing(null)
                          setWhy(null)
                        }}
                      >
                        취소
                      </button>
                    </span>
                  ) : (
                    <span style={{ display: 'inline-flex', gap: 4 }}>
                      <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => startEdit(r)} disabled={disabled || (editing !== null && !on)}>
                        수정
                      </button>
                      <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => void remove(r)} disabled={disabled}>
                        삭제
                      </button>
                    </span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {why ? <div className={`${css.empty} ${css.error}`}>{why} — 이름·이메일을 채워 주세요.</div> : null}
    </div>
  )
}
