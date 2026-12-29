/**
 * PM 시트의 대화상자 — 조건부 서식, 단축키, 열 관리, 칸 메모.
 */
import { useMemo, useState } from 'react'
import type { PmColumnsPref, PmCondClause, PmCondOp, PmCondRule, PmStateDef, PmStyle } from '@/apis/pmsheet.api'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { COND_OP_LABELS, decodeFormula, encodeFormula, formulaProblem, isDateOp, needsValue, pickColumns, resolveDate, summarizeColumns, type FormulaColumns } from './conditional'
import { columnLetter } from './freeRows'
import { googleSheetRules } from './cfPresets'
import { buildColumns, fixedColumnsOf, type SheetColumn, type SheetMode } from './sheetColumns'
import { ACTIONS, DEFAULT_SHORTCUTS, comboOf } from './shortcuts'
import { ColorPalette } from './ColorPalette'
import { FoldIcon } from './menuIcons'
import { DEFAULT_STATES } from './pmStates'
import css from './PmSheet.module.css'
import { showAlert } from '@/shared/ui/dialogs'

/** 다른 시트용 — PM 고정 열 없음 (늘 같은 배열이라 useMemo 가 다시 돌지 않는다). */
const NO_FIXED: readonly { key: string; label: string }[] = []

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/* -------------------------------------------------------------------------- */
/* Conditional formatting                                                     */
/* -------------------------------------------------------------------------- */

/**
 * 조건부 서식 창 (2026-12-03 개편, 팀장님):
 *   * 적용할 열: [행 전체] 다음 줄에 시트 머리글처럼 붙은 열 칸 — 누르면 그 열, Ctrl 여러 개, Shift 이어서.
 *     아래 회색 요약(`업체명~번역가·T-PO`).
 *   * 조건: "이 열의 값이 ~이면 → 적용할 열에 서식". 열을 비우면 적용할 열의 각 칸이 자기 값을 본다.
 *     맞춤 수식 `=AND([업무]="번역", [납품일]<=TODAY()+1)` — 열 문자(G)는 [열 이름]으로 바꿔 저장.
 *   * 규칙 순서: ⠿ 끌기 / ▲▼. 한 칸에 여러 규칙이 걸리면 가장 위의 것만.
 *   * 서식: 업무 시트 팔레트(칸 색·글자 색), 굵게·기울임·취소선, 테두리(변·굵기·색).
 */
export function CondFormatModal(props: {
  /** 시트 종류 (영업 시트는 다른 기본 열). */
  mode?: SheetMode
  columns: SheetColumn[]
  rules: PmCondRule[]
  defaults: boolean
  onClose: () => void
  onSave: (rules: PmCondRule[], defaults: boolean) => void
  /** 다른 시트(IMC 시트 등)에서 쓸 때 — PM 시트 고정 열 대신 이 목록, 구글 시트 규칙·기본 규칙(날짜 칸) 줄은 숨긴다. */
  other?: boolean
}) {
  const fixedCols = props.other ? NO_FIXED : fixedColumnsOf(props.mode)
  const [rules, setRules] = useState<PmCondRule[]>(props.rules)
  const [defaults, setDefaults] = useState(props.defaults)
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)

  const labels = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of fixedCols) m.set(c.label, c.key)
    for (const c of props.columns) m.set(c.label, c.key)
    return m
  }, [props.columns, fixedCols])
  // 맞춤 수식: 저장은 열 키로, 화면은 입력한 모양(열 문자/이름)대로 지금 위치·이름에 맞춰 (팀장님 2026-12-03).
  const formulaCols = useMemo((): FormulaColumns => {
    const names = new Map<string, string>()
    for (const c of fixedCols) names.set(c.key, c.label)
    for (const c of props.columns) names.set(c.key, c.label)
    return { order: props.columns.map((c) => c.key), labels, names }
  }, [props.columns, labels, fixedCols])
  /** 고치는 중인 수식의 화면 글 — 칸을 떠나면 지운다(그 뒤로는 저장 글에서 다시 그림). */
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const shownFormula = (rule: PmCondRule, ci: number) => drafts[`${rule.id}:${String(ci)}`] ?? decodeFormula(rule.clauses[ci]?.value ?? '', formulaCols)

  /** 펼친 규칙 — 처음에는 모두 접혀 이름 줄만 보인다 (팀장님 2026-12-16). 창을 닫으면 잊는다. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const toggleFold = (id: string) =>
    setOpened((o) => {
      const next = new Set(o)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const allFolded = !rules.some((r) => opened.has(r.id))

  const update = (id: string, patch: Partial<PmCondRule>) => setRules((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const updateClause = (rule: PmCondRule, i: number, patch: Partial<PmCondClause>) =>
    update(rule.id, { clauses: rule.clauses.map((c, j) => (j === i ? { ...c, ...patch } : c)) })
  const moveTo = (from: number, to: number) =>
    setRules((rs) => {
      if (from === to || to < 0 || to >= rs.length) return rs
      const next = [...rs]
      const [r] = next.splice(from, 1)
      next.splice(to, 0, r!)
      return next
    })

  const addRule = () => {
    // 새 규칙은 바로 고칠 수 있게 펼쳐 둔다.
    const id = newId()
    setOpened((o) => new Set(o).add(id))
    setRules((rs) => [
      ...rs,
      { id, name: `규칙 ${String(rs.length + 1)}`, columns: [], join: 'and', clauses: [{ column: null, op: 'contains', value: '' }], style: { bg: '#FFF2CC' }, enabled: true },
    ])
  }

  const clauseProblem = (c: PmCondClause): string | null =>
    c.op === 'formula' ? formulaProblem(c.value ?? '', labels) : isDateOp(c.op) && !resolveDate(c.value) ? '날짜로 읽을 수 없습니다' : null
  const bad = rules.some((r) => r.enabled !== false && r.clauses.some((c) => clauseProblem(c) !== null))
  const save = () =>
    props.onSave(
      rules.map((r) => ({ ...r, clauses: r.clauses.map((c) => (c.op === 'formula' ? { ...c, column: null } : c)) })),
      defaults,
    )

  return (
    <Modal
      title="조건부 서식"
      width={860}
      onClose={props.onClose}
      footer={
        <>
          {bad ? <span className={css.cfBad} style={{ marginRight: 'auto' }}>틀린 조건이 있어 저장할 수 없습니다 (빨간 글씨)</span> : null}
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={props.onClose}>취소</button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={bad} onClick={save}>저장</button>
        </>
      }
    >
      {props.other ? null : (
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 10 }}>
        <input type="checkbox" checked={defaults} onChange={(e) => setDefaults(e.target.checked)} />
        <span>
          기본 규칙: 날짜·시간 칸이 <b style={{ background: '#FF9900', color: '#fff', padding: '0 4px' }}>오늘/지금</b> 이면 주황,{' '}
          <b style={{ background: '#3271EA', color: '#fff', padding: '0 4px' }}>지난 날/지난 시각</b> 이면 파랑 (납품 완료·홀딩/캔슬 행은 제외)
        </span>
      </label>
      )}
      <p className={css.small}>
        규칙은 위에서부터 봅니다. 한 칸에 여러 규칙이 걸리면 <b>가장 위의 규칙 서식만</b> 적용됩니다(아래 규칙은 그 칸에서 무시). 순서는 ⠿ 를 끌거나 ▲▼ 로
        바꿉니다. 조건부 서식은 손으로 칠한 서식보다 우선합니다.
      </p>
      {props.other ? null : (
      <div className={css.clause} style={{ marginBottom: 8 }}>
        <button
          type="button"
          className={`${ui.btn} ${ui.btnSm}`}
          title="구글 'PM 스케줄 시트'와 같은 규칙으로 바꾸고 기본 규칙은 끕니다. [저장]을 눌러야 적용됩니다."
          onClick={() => {
            setRules(googleSheetRules(newId))
            setDefaults(false)
          }}
        >
          구글 시트 규칙 불러오기
        </button>
        <span className={css.small}>지금 목록을 구글 PM 스케줄 시트와 같은 규칙 {googleSheetRules(newId).length}개로 바꿉니다 (기본 규칙은 꺼짐). [저장]을 눌러야 적용되고, [취소]하면 그대로입니다.</span>
      </div>
      )}

      {rules.length > 0 ? (
        <div style={{ marginBottom: 6, textAlign: 'right' }}>
          <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`} onClick={() => setOpened(allFolded ? new Set(rules.map((r) => r.id)) : new Set())}>
            <FoldIcon open={!allFolded} />
            {allFolded ? '모두 펼치기' : '모두 접기'}
          </button>
        </div>
      ) : null}

      {rules.map((rule, i) => (
        <div
          key={rule.id}
          className={`${css.rule} ${drag !== null && over === i && drag !== i ? css.ruleOver : ''} ${drag === i ? css.ruleDragging : ''}`}
          onDragOver={(e) => {
            if (drag === null) return
            e.preventDefault()
            setOver(i)
          }}
          onDrop={(e) => {
            e.preventDefault()
            if (drag !== null) moveTo(drag, i)
            setDrag(null)
            setOver(null)
          }}
        >
          <div className={css.ruleHead}>
            <span
              className={css.ruleGrip}
              draggable
              title="끌어서 순서 바꾸기 (위에 있을수록 먼저)"
              onDragStart={(e) => {
                setDrag(i)
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', String(i))
              }}
              onDragEnd={() => {
                setDrag(null)
                setOver(null)
              }}
            >
              ⠿
            </span>
            <span className={css.ruleNo} title="우선순위 (1 이 가장 먼저)">{i + 1}</span>
            <input type="checkbox" title="사용" checked={rule.enabled !== false} onChange={(e) => update(rule.id, { enabled: e.target.checked })} />
            <input className={css.toolSelect} style={{ width: 140 }} value={rule.name ?? ''} onChange={(e) => update(rule.id, { name: e.target.value.slice(0, 40) })} />
            <button type="button" className={css.tool} disabled={i === 0} onClick={() => moveTo(i, i - 1)} title="위로">▲</button>
            <button type="button" className={css.tool} disabled={i === rules.length - 1} onClick={() => moveTo(i, i + 1)} title="아래로">▼</button>
            <button
              type="button"
              className={css.tool}
              aria-expanded={opened.has(rule.id)}
              title={!opened.has(rule.id) ? '펼치기 — 적용할 열·조건·서식' : '접기 — 적용할 열·조건·서식'}
              onClick={() => toggleFold(rule.id)}
            >
              <FoldIcon open={opened.has(rule.id)} />
              {!opened.has(rule.id) ? '펼치기' : '접기'}
            </button>
            {!opened.has(rule.id) ? (
              <span className={rule.clauses.some((c) => clauseProblem(c) !== null) ? css.cfBad : css.cfSummary}>
                {rule.clauses.some((c) => clauseProblem(c) !== null) ? '틀린 조건 있음' : summarizeColumns(rule.columns, props.columns, rule.wholeRow)}
              </span>
            ) : null}
            <span style={{ marginLeft: 'auto' }} />
            <span className={css.preview} style={previewStyle(rule.style)}>미리보기 11/24(화)</span>
            <button type="button" className={css.tool} onClick={() => setRules((rs) => rs.filter((r) => r.id !== rule.id))}>삭제</button>
          </div>

          {!opened.has(rule.id) ? null : (
          <>
          <div className={css.small}>적용할 열 (범위) — 누르면 그 열, Ctrl+클릭 여러 개, Shift+클릭 이어서</div>
          <div style={{ margin: '3px 0' }}>
            <button
              type="button"
              className={`${css.cfWhole} ${rule.wholeRow ? css.cfColOn : ''}`}
              onClick={() => update(rule.id, { wholeRow: !rule.wholeRow })}
            >
              행 전체
            </button>
          </div>
          <ColumnCells columns={props.columns} selected={rule.columns} disabled={!!rule.wholeRow} onChange={(columns) => update(rule.id, { columns })} />
          <div className={css.cfSummary}>{summarizeColumns(rule.columns, props.columns, rule.wholeRow)}</div>

          <div className={css.small} style={{ marginTop: 8 }}>조건 — 고른 열의 값이 조건에 맞으면, 위 '적용할 열'에 서식을 칠합니다</div>
          <div>
            {rule.clauses.map((clause, ci) => {
              const problem = clauseProblem(clause)
              return (
                <div key={ci} className={css.clause}>
                  {ci === 0 ? <span style={{ width: 52 }}>조건</span> : (
                    <select className={css.toolSelect} style={{ width: 52 }} value={rule.join} onChange={(e) => update(rule.id, { join: e.target.value as 'and' | 'or' })}>
                      <option value="and">그리고</option>
                      <option value="or">또는</option>
                    </select>
                  )}
                  {clause.op !== 'formula' ? (
                    <select className={css.toolSelect} value={clause.column ?? ''} onChange={(e) => updateClause(rule, ci, { column: e.target.value || null })}>
                      <option value="">(적용할 열의 각 칸 자기 값)</option>
                      {props.columns.map((c, k) => <option key={c.key} value={c.key}>{`${columnLetter(k)} · ${c.label}`}</option>)}
                    </select>
                  ) : null}
                  <select
                    className={css.toolSelect}
                    value={clause.op}
                    onChange={(e) => {
                      const op = e.target.value as PmCondOp
                      const value =
                        op === 'formula' ? (clause.op === 'formula' ? clause.value : '=') : isDateOp(op) && !isDateOp(clause.op) ? 'today' : clause.op === 'formula' ? '' : clause.value
                      updateClause(rule, ci, { op, value })
                    }}
                  >
                    {(Object.keys(COND_OP_LABELS) as PmCondOp[]).map((op) => <option key={op} value={op}>{COND_OP_LABELS[op]}</option>)}
                  </select>
                  {needsValue(clause.op) && clause.op !== 'formula' ? (
                    <input
                      className={css.toolSelect}
                      style={{ width: 170 }}
                      placeholder={isDateOp(clause.op) ? 'today+1, =today()+1, 1205, 12월 5일' : '값'}
                      value={clause.value ?? ''}
                      onChange={(e) => updateClause(rule, ci, { value: e.target.value.slice(0, 200) })}
                    />
                  ) : null}
                  {isDateOp(clause.op) ? (
                    problem ? <span className={css.cfBad}>{problem}</span> : <span className={css.small}>= {resolveDate(clause.value)}</span>
                  ) : null}
                  {rule.clauses.length > 1 ? (
                    <button type="button" className={css.tool} onClick={() => update(rule.id, { clauses: rule.clauses.filter((_, j) => j !== ci) })}>✕</button>
                  ) : null}
                  {clause.op === 'formula' ? (
                    <div className={css.cfFormula}>
                      <input
                        className={css.toolSelect}
                        style={{ width: '100%', fontFamily: 'Consolas, monospace' }}
                        placeholder='=AND([업무]="번역", [납품일]<=TODAY()+1)'
                        value={shownFormula(rule, ci)}
                        onChange={(e) => {
                          const text = e.target.value.slice(0, 500)
                          setDrafts((d) => ({ ...d, [`${rule.id}:${String(ci)}`]: text }))
                          updateClause(rule, ci, { value: encodeFormula(text, formulaCols) })
                        }}
                        onBlur={() =>
                          setDrafts((d) => {
                            const next = { ...d }
                            delete next[`${rule.id}:${String(ci)}`]
                            return next
                          })
                        }
                      />
                      <div className={problem ? css.cfBad : css.cfOk}>{problem ?? '✓ 수식 맞음'}</div>
                      <div className={css.small}>
                        열은 시트의 열 문자(<code>G</code>) 또는 <code>[열 이름]</code> 으로 — 열을 옮기거나 끼워 넣거나 이름을 바꾸면 수식도 따라 바뀝니다. 쓸 수 있는 것: AND · OR · NOT · IF ·
                        TODAY() · ISBLANK · CONTAINS(글, 찾을 글) · LEN, 비교 = &lt;&gt; &lt; &gt; &lt;= &gt;=, 날짜 ± 일수. 결과가 참이면 서식을 칠합니다.
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            })}
            {rule.clauses.length < 8 ? (
              <button type="button" className={css.tool} onClick={() => update(rule.id, { clauses: [...rule.clauses, { column: null, op: 'contains', value: '' }] })}>+ 조건 추가</button>
            ) : null}
          </div>

          <StylePicker style={rule.style} onChange={(style) => update(rule.id, { style })} />
          </>
          )}
        </div>
      ))}
      {rules.length < 30 ? (
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={addRule}>+ 규칙 추가</button>
      ) : null}
    </Modal>
  )
}

/** 시트 머리글처럼 붙은 열 칸 — 누르면 그 열, Ctrl 여러 개, Shift 이어서 (팀장님 2026-12-03). */
function ColumnCells(props: { columns: SheetColumn[]; selected: string[]; disabled: boolean; onChange: (keys: string[]) => void }) {
  const [anchor, setAnchor] = useState<number | null>(null)
  const order = props.columns.map((c) => c.key)
  return (
    <div className={`${css.cfCells} ${props.disabled ? css.cfCellsOff : ''}`}>
      {props.columns.map((c, i) => (
        <button
          key={c.key}
          type="button"
          disabled={props.disabled}
          className={`${css.cfCol} ${props.selected.includes(c.key) ? css.cfColOn : ''}`}
          title={`${columnLetter(i)} · ${c.label}`}
          onMouseDown={(e) => {
            if (e.shiftKey) e.preventDefault()
          }}
          onClick={(e) => {
            props.onChange(pickColumns(order, props.selected, i, anchor, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey }))
            if (!e.shiftKey || anchor === null) setAnchor(i)
          }}
        >
          <span className={css.cfColLetter}>{columnLetter(i)}</span>
          <span className={css.cfColName}>{c.label}</span>
        </button>
      ))}
    </div>
  )
}

const BORDER_SIDES: [string, string][] = [
  ['t', '위'],
  ['b', '아래'],
  ['l', '왼쪽'],
  ['r', '오른쪽'],
]

function StylePicker({ style, onChange }: { style: PmStyle; onChange: (s: PmStyle) => void }) {
  const set = (patch: PmStyle) => {
    const next = { ...style, ...patch }
    for (const k of Object.keys(next) as (keyof PmStyle)[]) if (next[k] === null || next[k] === undefined || next[k] === false) delete next[k]
    onChange(next)
  }
  const sides = style.borderSides ?? ''
  const weight = style.border === 'thick' ? 'thick' : 'thin'
  const setSides = (next: string) =>
    set(next ? { borderSides: next, border: weight } : { borderSides: null, border: null, borderColor: null })
  const box = ['t', 'b', 'l', 'r'].every((k) => sides.includes(k))
  return (
    <>
      <div className={css.clause} style={{ marginTop: 6 }}>
        <span style={{ width: 52 }}>서식</span>
        칸 색
        <ColorPalette
          title="칸 색"
          value={style.bg}
          button={<span className={css.hexPreview} style={{ background: style.bg ?? 'transparent', display: 'inline-block' }} />}
          onPick={(c) => set({ bg: c })}
        />
        글자 색
        <ColorPalette title="글자 색" value={style.fg} noneLabel="자동" button={<b style={{ color: style.fg ?? '#000' }}>가</b>} onPick={(c) => set({ fg: c })} />
        <label><input type="checkbox" checked={!!style.bold} onChange={(e) => set({ bold: e.target.checked })} /> 굵게</label>
        <label><input type="checkbox" checked={!!style.italic} onChange={(e) => set({ italic: e.target.checked })} /> 기울임</label>
        <label><input type="checkbox" checked={!!style.strike} onChange={(e) => set({ strike: e.target.checked })} /> 취소선</label>
      </div>
      <div className={css.clause}>
        <span style={{ width: 52 }}>테두리</span>
        <button type="button" className={`${css.cfSide} ${box ? css.cfSideOn : ''}`} onClick={() => setSides(box ? '' : 'tblr')} title="칸마다 네 변">
          상자
        </button>
        {BORDER_SIDES.map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`${css.cfSide} ${sides.includes(k) ? css.cfSideOn : ''}`}
            onClick={() => setSides(sides.includes(k) ? sides.replace(k, '') : sides + k)}
          >
            {label}
          </button>
        ))}
        <select className={css.toolSelect} value={weight} disabled={!sides} onChange={(e) => set({ border: e.target.value as 'thin' | 'thick' })}>
          <option value="thin">얇게</option>
          <option value="thick">굵게</option>
        </select>
        선 색
        <ColorPalette
          title="테두리 색"
          value={style.borderColor ?? '#000000'}
          noneLabel="검정 (기본)"
          button={<span className={css.hexPreview} style={{ background: style.borderColor ?? '#000000', display: 'inline-block' }} />}
          onPick={(c) => set({ borderColor: c })}
        />
        {sides ? <button type="button" className={css.tool} onClick={() => setSides('')}>✕ 테두리 없음</button> : null}
      </div>
    </>
  )
}

function previewStyle(s: PmStyle): React.CSSProperties {
  const line = s.border && s.border !== 'none' && s.borderSides ? `${s.border === 'thick' ? 2 : 1}px solid ${s.borderColor ?? '#000000'}` : undefined
  const side = (k: string) => (line && s.borderSides!.includes(k) ? line : undefined)
  return {
    background: s.bg ?? undefined,
    color: s.fg ?? undefined,
    fontWeight: s.bold ? 700 : undefined,
    fontStyle: s.italic ? 'italic' : undefined,
    textDecoration: [s.underline ? 'underline' : '', s.strike ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
    borderTop: side('t'),
    borderBottom: side('b'),
    borderLeft: side('l'),
    borderRight: side('r'),
  }
}

/* -------------------------------------------------------------------------- */
/* Shortcuts                                                                  */
/* -------------------------------------------------------------------------- */

export function ShortcutsModal(props: { current: Record<string, string>; onClose: () => void; onSave: (map: Record<string, string>) => void }) {
  const [map, setMap] = useState<Record<string, string>>(props.current)
  const [recording, setRecording] = useState<string | null>(null)
  const clash = (id: string) => {
    const v = map[id]
    return !!v && ACTIONS.some((a) => a.id !== id && map[a.id] === v)
  }
  const reserved = (v: string | undefined) => !!v && ['Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+A'].includes(v)
  const bad = ACTIONS.some((a) => clash(a.id) || reserved(map[a.id]))
  return (
    <Modal
      title="단축키 설정"
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={() => setMap({ ...DEFAULT_SHORTCUTS })}>기본값</button>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={props.onClose}>취소</button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={bad} onClick={() => props.onSave(map)}>저장</button>
        </>
      }
    >
      <p className={css.small}>칸을 누른 뒤 원하는 키 조합을 누르세요. Backspace 는 비우기, Esc 는 취소. 복사·붙여넣기(Ctrl+C/V/X)는 바꿀 수 없습니다.</p>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <tbody>
          {ACTIONS.map((a) => (
            <tr key={a.id}>
              <td style={{ padding: '4px 0' }}>{a.label}</td>
              <td style={{ textAlign: 'right' }}>
                <span
                  tabIndex={0}
                  role="button"
                  className={`${css.kbd} ${recording === a.id ? css.kbdRec : ''}`}
                  style={clash(a.id) || reserved(map[a.id]) ? { borderColor: '#d93025', color: '#d93025' } : undefined}
                  onClick={() => setRecording(a.id)}
                  onBlur={() => setRecording((r) => (r === a.id ? null : r))}
                  onKeyDown={(e) => {
                    if (recording !== a.id) {
                      if (e.key === 'Enter') setRecording(a.id)
                      return
                    }
                    e.preventDefault()
                    e.stopPropagation()
                    if (e.key === 'Escape') return setRecording(null)
                    if (e.key === 'Backspace' && !e.ctrlKey && !e.altKey) {
                      setMap((m) => ({ ...m, [a.id]: '' }))
                      return setRecording(null)
                    }
                    const combo = comboOf(e.nativeEvent)
                    if (!combo) return
                    setMap((m) => ({ ...m, [a.id]: combo }))
                    setRecording(null)
                  }}
                >
                  {recording === a.id ? '키를 누르세요…' : map[a.id] || '(없음)'}
                </span>
                {clash(a.id) ? <div className={css.small} style={{ color: '#d93025' }}>다른 동작과 겹칩니다</div> : null}
                {reserved(map[a.id]) ? <div className={css.small} style={{ color: '#d93025' }}>복사·붙여넣기 키는 쓸 수 없습니다</div> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  )
}

/* -------------------------------------------------------------------------- */
/* Columns                                                                    */
/* -------------------------------------------------------------------------- */

export function ColumnsModal(props: { mode?: SheetMode; pref: PmColumnsPref; onClose: () => void; onSave: (pref: PmColumnsPref) => void }) {
  const [pref, setPref] = useState<PmColumnsPref>(props.pref)
  const [label, setLabel] = useState('')
  const all = buildColumns({ ...pref, hidden: [] }, props.mode)
  const hidden = new Set(pref.hidden ?? [])
  const custom = pref.custom ?? []
  const fixedKeys = new Set(fixedColumnsOf(props.mode).map((c) => c.key))

  const originalOf = new Map(fixedColumnsOf(props.mode).map((c) => [c.key, c.label]))
  /* 기본 열의 새 이름 — 비우거나 원래 이름이면 지운다. 같은 이름·대괄호는 수식의 [열 이름] 이 헷갈려 막는다 (팀장님 2026-12-29). */
  const save = () => {
    const labels: Record<string, string> = {}
    for (const [key, value] of Object.entries(pref.labels ?? {})) {
      const name = value.trim()
      if (name && name !== originalOf.get(key)) labels[key] = name
    }
    const next = { ...pref, labels }
    const named = buildColumns({ ...next, hidden: [] }, props.mode)
    const clash = Object.entries(labels).find(
      ([key, name]) => /[[\]]/.test(name) || named.some((c) => c.key !== key && (c.label === name || c.spec.label === name)),
    )
    if (clash) return void showAlert({ title: '열 이름', message: `'${clash[1]}' 은(는) 쓸 수 없는 이름입니다.`, detail: '다른 열의 이름과 겹치거나 [ ] 가 들어 있습니다.', tone: 'warn' })
    props.onSave(next)
  }

  const move = (key: string, d: -1 | 1) => {
    const order = all.map((c) => c.key)
    const i = order.indexOf(key)
    const j = i + d
    if (j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j]!, order[i]!]
    setPref({ ...pref, order })
  }
  const add = () => {
    const name = label.trim()
    if (!name) return
    if (all.some((c) => c.label === name)) return void showAlert({ title: '열 추가', message: '같은 이름의 열이 이미 있습니다.', detail: '다른 이름으로 적어 주세요.', tone: 'warn' })
    setPref({ ...pref, custom: [...custom, { id: newId(), label: name.slice(0, 30) }] })
    setLabel('')
  }

  return (
    <Modal
      title="열 관리"
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={() => setPref({ ...pref, order: [], widths: {}, hidden: [] })}>순서·너비 초기화</button>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={props.onClose}>취소</button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={save}>저장</button>
        </>
      }
    >
      <p className={css.small}>
        열 이름은 눌러서 바꿀 수 있습니다(내 시트에만 적용). 이름을 바꿔도 PO 발행·조건부 서식 같은 기능은 그대로이고, 비우면 원래 이름으로 돌아갑니다.
      </p>
      <p className={css.small}>
        추가 열(가제 열)에는 자유롭게 적거나 수식을 쓸 수 있습니다. 수식은 <code>=</code> 으로 시작하고 같은 행의 다른 열을 <code>[열 이름]</code> 으로 가리킵니다.
        예: <code>=[원본 분량]*1.1</code>, <code>=IF([진행 상태]="납품 완료","끝","")</code>
      </p>
      <div style={{ display: 'flex', gap: 6, margin: '8px 0' }}>
        <input className={css.toolSelect} style={{ flex: 1 }} placeholder="새 열 이름" value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={add}>+ 열 추가</button>
      </div>
      <div style={{ maxHeight: 380, overflow: 'auto' }}>
        {all.map((c) => (
          <div key={c.key} style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '2px 0' }}>
            <input
              type="checkbox"
              title="보이기"
              checked={!hidden.has(c.key)}
              onChange={(e) => setPref({ ...pref, hidden: e.target.checked ? [...hidden].filter((k) => k !== c.key) : [...hidden, c.key] })}
            />
            {fixedKeys.has(c.key) ? (
              <input
                className={css.toolSelect}
                style={{ flex: 1 }}
                aria-label={`${originalOf.get(c.key) ?? c.key} 열 이름`}
                maxLength={30}
                placeholder={originalOf.get(c.key)}
                value={pref.labels?.[c.key] ?? originalOf.get(c.key) ?? ''}
                onChange={(e) => setPref({ ...pref, labels: { ...(pref.labels ?? {}), [c.key]: e.target.value } })}
              />
            ) : (
              <input
                className={css.toolSelect}
                style={{ flex: 1 }}
                value={custom.find((x) => `c:${x.id}` === c.key)?.label ?? c.label}
                onChange={(e) => setPref({ ...pref, custom: custom.map((x) => (`c:${x.id}` === c.key ? { ...x, label: e.target.value.slice(0, 30) } : x)) })}
              />
            )}
            <button type="button" className={css.tool} onClick={() => move(c.key, -1)}>▲</button>
            <button type="button" className={css.tool} onClick={() => move(c.key, 1)}>▼</button>
            {!fixedKeys.has(c.key) ? (
              <button
                type="button"
                className={css.tool}
                title="열 지우기 (적어 둔 값은 남아 있다가 같은 열을 되살리면 보입니다)"
                onClick={() => setPref({ ...pref, custom: custom.filter((x) => `c:${x.id}` !== c.key) })}
              >
                삭제
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </Modal>
  )
}

/* -------------------------------------------------------------------------- */
/* Note                                                                       */
/* -------------------------------------------------------------------------- */

export function NoteModal(props: { title: string; initial: string; onClose: () => void; onSave: (note: string) => Promise<void> }) {
  const [note, setNote] = useState(props.initial)
  const [busy, setBusy] = useState(false)
  return (
    <Modal
      title={`메모 — ${props.title}`}
      width={460}
      isDirty={note !== props.initial}
      onClose={props.onClose}
      footer={
        <>
          {props.initial ? (
            <button type="button" className={`${ui.btn} ${ui.btnGhost}`} disabled={busy} onClick={async () => { setBusy(true); await props.onSave(''); setBusy(false) }}>메모 지우기</button>
          ) : null}
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={props.onClose}>취소</button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={busy} onClick={async () => { setBusy(true); await props.onSave(note.trim()); setBusy(false) }}>저장</button>
        </>
      }
    >
      <textarea autoFocus rows={6} style={{ width: '100%', font: 'inherit' }} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
    </Modal>
  )
}

/* -------------------------------------------------------------------------- */
/* 진행 상태 설정 (⚙, 개인 설정)                                              */
/* -------------------------------------------------------------------------- */

export function StatesModal(props: {
  states: PmStateDef[]
  columns: SheetColumn[]
  onClose: () => void
  onSave: (states: PmStateDef[]) => void
}) {
  const [list, setList] = useState<PmStateDef[]>(props.states.map((s) => ({ ...s })))
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)

  const update = (i: number, patch: Partial<PmStateDef>) => setList((l) => l.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const move = (i: number, d: -1 | 1) =>
    setList((l) => {
      const j = i + d
      if (j < 0 || j >= l.length) return l
      const next = [...l]
      ;[next[i], next[j]] = [next[j]!, next[i]!]
      return next
    })
  const add = () => {
    const n = name.trim()
    if (!n) return
    if (n.length > 50) return setError('상태 이름은 50자까지입니다.')
    if (list.some((s) => s.name === n)) return setError('같은 이름의 상태가 이미 있습니다.')
    setError(null)
    setList((l) => [...l, { name: n, builtin: false, prj: '진행', bg: '#EFEFEF', fg: '#000000', span: 'cell' }])
    setName('')
  }

  return (
    <Modal
      title="진행 상태 설정 (나만 적용)"
      width={860}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={() => setList(DEFAULT_STATES.map((s) => ({ ...s })))}>기본값</button>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={props.onClose}>취소</button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => props.onSave(list)}>저장</button>
        </>
      }
    >
      <p className={css.small} style={{ marginTop: 0 }}>
        여기서 바꾼 목록·색은 <b>내 시트에만</b> 적용됩니다. 기본 상태는 이름과 프로젝트 연동을 바꿀 수 없고, 체크를 끄면 목록에서 빠집니다.
        추가한 상태는 고른 프로젝트 진행상태로 연동됩니다. '칠할 곳' 으로 그 칸만 / 행 전체 / 열 범위를 정합니다.
      </p>
      <div className={css.stateRow} style={{ fontWeight: 600, borderBottom: '1px solid #d9dde3' }}>
        <span />
        <span>상태</span>
        <span>프로젝트 연동</span>
        <span>바탕</span>
        <span>글자</span>
        <span>칠할 곳</span>
        <span />
      </div>
      <div style={{ maxHeight: 420, overflow: 'auto' }}>
        {list.map((s, i) => (
          <div key={s.name} className={css.stateRow} style={s.hidden ? { opacity: 0.45 } : undefined}>
            <input
              type="checkbox"
              title={s.builtin ? '목록에 보이기' : '사용'}
              checked={!s.hidden}
              onChange={(e) => update(i, { hidden: !e.target.checked })}
            />
            <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <button type="button" className={css.tool} onClick={() => move(i, -1)} title="위로">▲</button>
              <button type="button" className={css.tool} onClick={() => move(i, 1)} title="아래로">▼</button>
              <span className={css.statePreview} style={{ background: s.bg ?? 'transparent', color: s.fg ?? undefined, fontWeight: s.bold ? 700 : undefined }}>
                {s.name}
              </span>
            </span>
            <select
              className={css.toolSelect}
              disabled={s.builtin}
              title={s.builtin ? '기본 상태의 연동은 고정입니다' : undefined}
              value={s.prj ?? ''}
              onChange={(e) => update(i, { prj: (e.target.value || null) as PmStateDef['prj'] })}
            >
              <option value="진행">진행</option>
              <option value="납품">납품</option>
              <option value="보류">보류</option>
              <option value="">연동 안 함</option>
            </select>
            <ColorPalette title="바탕 색" value={s.bg} button={<span className={css.hexPreview} style={{ background: s.bg ?? 'transparent', display: 'inline-block' }} />} onPick={(c) => update(i, { bg: c })} />
            <ColorPalette title="글자 색" value={s.fg} button={<b style={{ color: s.fg ?? '#000' }}>가</b>} onPick={(c) => update(i, { fg: c })} noneLabel="자동" />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <select className={css.toolSelect} value={s.span ?? 'cell'} onChange={(e) => update(i, { span: e.target.value as PmStateDef['span'] })}>
                <option value="cell">그 칸만</option>
                <option value="row">행 전체</option>
                <option value="range">열 범위…</option>
              </select>
              {s.span === 'range' ? (
                <span style={{ display: 'flex', gap: 2 }}>
                  <select className={css.toolSelect} style={{ width: 72 }} value={s.from ?? 'pmState'} onChange={(e) => update(i, { from: e.target.value })}>
                    {props.columns.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </select>
                  <select className={css.toolSelect} style={{ width: 72 }} value={s.to ?? 'pmState'} onChange={(e) => update(i, { to: e.target.value })}>
                    {props.columns.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </select>
                </span>
              ) : null}
            </span>
            <span>
              {!s.builtin ? (
                <button type="button" className={css.tool} onClick={() => setList((l) => l.filter((_, j) => j !== i))}>삭제</button>
              ) : null}
            </span>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
        <input
          className={css.toolSelect}
          style={{ flex: 1 }}
          placeholder="새 상태 이름 (예: 고객 확인 중)"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={add}>+ 상태 추가</button>
      </div>
      {error ? <p style={{ color: '#d93025', margin: '6px 0 0' }}>{error}</p> : null}
    </Modal>
  )
}
