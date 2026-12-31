/**
 * MICE 작업의 세부작업 시트 (팀장님 2026-12-10) — 계산 규칙은 miceSubtasks.ts · miceCalc.ts.
 *   대분류 | 소분류 | 내용 | 산출내용(단가 · 수량 · 단위 [· 수량 · 단위]) | 금액(공급가 ⇄ 부·포) | 비고
 *   아래: ① 합계 · ② 일반관리비 · ③ 이윤 · 합계 · ④ 부가세 · 총계 · 최종 총계(절사) — 금액 앞 열까지 합친 이름 칸.
 *   일반관리비·이윤은 빼고 다시 넣을 수 있고, 빼면 번호가 당겨지고(miceCalcLabels) 둘 다 빼면 합계 줄은 없다 (팀장님 2026-12-14).
 *   매출액이 있으면 ① 바로 위에 '맞춤 줄' — 금액이 자동으로 정해져 최종 총계 = 매출액.
 *   맞춤 줄은 행 우클릭으로 더 넣을 수 있다 (팀장님 2026-12-10): 마지막 맞춤 줄만 금액 자동(지울 수 없음),
 *   그 위 맞춤 줄은 보통 줄처럼 모두 고치고, 그만큼 마지막 맞춤 줄 금액이 다시 맞춰진다.
 * 칸 이동은 엑셀처럼(방향키는 글자 끝에서, Enter 아래, Tab 오른쪽), 여러 칸 붙여넣기, Ctrl+C 칸 복사(점선),
 * Ctrl+Z / Ctrl+Y 실행취소·다시 하기 (모든 입력 시트 공통, useSheetUndo — 아래 계산 칸 설정도 포함).
 */
import { useFormulaDraft } from '@/shared/ui/useFormulaDraft'
import { useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { JobSubtask } from '@/apis/neotms.types'
import { parseClipboard } from '@/features/payment/settlePaste'
import { centsToText } from '@/features/imc/imc'
import css from '@/features/imc/SubtaskEditor.module.css'
import mc from './MiceSubtaskSheet.module.css'
import ui from '@/shared/ui/ui.module.css'
import { useCopyMark } from '@/shared/ui/useCopyMark'
import { useCellPick } from '@/shared/ui/useCellPick'
import { useSheetUndo } from '@/shared/ui/useSheetUndo'
import { revealCell, sheetScrollPad } from '@/shared/ui/sheetReveal'
import { useSheetRowMenu } from '@/shared/ui/useSheetRowMenu'
import { formatMoney } from '@/shared/utils/money'
import { groupDigits } from '@/shared/utils/format'
import { autoFillBlanks, readMiceNumber, blankMiceRow, hasQty2, MICE_NUMERIC, miceKeys, miceText, pasteMice, setMiceCell, toggleQty2, clearMiceCells, type MiceKey } from './miceSubtasks'
import { autoUnitPrice, computeMiceTotals, joinMiceRows, miceCalcLabels, splitMiceRows, type CutUnit, type MiceCalcSettings } from './miceCalc'

const LETTERS = 'ABCDEFGHIJ'
const NAMES: Record<MiceKey, string> = {
  major: '대분류',
  minor: '소분류',
  content: '내용',
  unitPrice: '단가',
  qty1: '수량',
  unit1: '단위',
  qty2: '수량',
  unit2: '단위',
  amount: '금액',
  note: '비고',
}
const WIDTH: Record<MiceKey, string> = {
  major: '11%',
  minor: '11%',
  content: '17%',
  unitPrice: '10%',
  qty1: '6%',
  unit1: '6%',
  qty2: '6%',
  unit2: '6%',
  amount: '11%',
  note: '12%',
}
/** 금액 자동 맞춤 줄에서 사람이 칠 수 있는 칸 — 금액은 자동, 수량을 넣으면 단가도 자동(금액 ÷ 수량). */
const ADJUST_EDITABLE: ReadonlySet<MiceKey> = new Set(['major', 'minor', 'content', 'qty1', 'unit1', 'qty2', 'unit2', 'note'])
const CUTS: { unit: Exclude<CutUnit, 0>; label: string }[] = [
  { unit: 1000, label: '천 이하' },
  { unit: 10000, label: '만 이하' },
  { unit: 100000, label: '십만 이하' },
]
const won = (c: bigint) => formatMoney(centsToText(c))
const priceText = (c: bigint | null) => (c === null ? '' : centsToText(c))
/** 금액 자동 줄의 숫자 칸(단가·수량·금액)은 사람이 바꾸지 못한다 — 붙여넣기 등으로 바뀌어도 되돌린다. */
function restoreAuto(next: readonly JobSubtask[], before: JobSubtask, count: number): JobSubtask[] {
  const at = next.map((r) => r.kind).lastIndexOf('adjust')
  // 맞춤 줄을 넣거나 뺀 때는 그대로 (마지막 줄이 바뀐다).
  if (at < 0 || next.filter((r) => r.kind === 'adjust').length !== count) return [...next]
  const r = next[at]!
  return next.map((x, i) => (i === at && r !== before ? { ...x, unitPrice: before.unitPrice, amount: before.amount } : x))
}

interface Props {
  rows: readonly JobSubtask[]
  onChange: (rows: JobSubtask[]) => void
  /** 이 작업의 매출액(부가세 포함 총액, 센트). 있으면 최종 총계 = 이 금액, 맞춤 줄이 생긴다. */
  salesIncl?: bigint | null
  disabled?: boolean
}

export function MiceSubtaskSheet({ rows, onChange: applyRows, salesIncl = null, disabled = false }: Props) {
  const split = splitMiceRows(rows)
  const [qty2Pick, setQty2Pick] = useState<boolean | null>(null)
  const withQty2 = qty2Pick ?? hasQty2(rows)
  const keys = miceKeys(withQty2)
  const vatIncl = split.body.length > 0 ? split.body.every((r) => !!r.amountVatIncl) : false
  const body = split.body.length > 0 ? split.body : [blankMiceRow(vatIncl)]
  const calc = split.calc
  const sales = salesIncl !== null && salesIncl > 0n
  const adjusts: JobSubtask[] = sales && split.adjusts.length === 0 ? [{ ...blankMiceRow(vatIncl), kind: 'adjust' }] : split.adjusts
  const totals = computeMiceTotals(joinMiceRows(body, adjusts, calc), sales ? salesIncl : null)
  const nums = miceCalcLabels(calc)

  const [active, setActive] = useState<{ r: number; c: number }>({ r: 0, c: 0 })
  const fx = useFormulaDraft()
  const sheetRef = useRef<HTMLDivElement>(null)
  const copy = useCopyMark()
  const undoer = useSheetUndo<JobSubtask[]>(joinMiceRows(body, adjusts, calc), applyRows)
  const setBody = (next: JobSubtask[], key?: string) => undoer.change(joinMiceRows(next, adjusts, calc), key)

  /** 화면 줄 — 보통 줄 다음에 맞춤 줄들. */
  const shown = [...body, ...adjusts]
  const adjustStart = body.length
  /** 금액이 자동인 줄 — 매출액이 있을 때 마지막 맞춤 줄. */
  const autoAt = sales && adjusts.length > 0 ? shown.length - 1 : -1
  /** 화면 줄 전체를 바꾼다 — kind 로 보통 줄·맞춤 줄을 다시 나눈다. 자동 줄의 숫자 칸은 늘 그대로. */
  const setShown = (next: readonly JobSubtask[], key?: string) => {
    const fixed = autoAt >= 0 ? restoreAuto(next, shown[autoAt]!, adjusts.length) : next
    const nb = fixed.filter((r) => r.kind !== 'adjust')
    undoer.change(joinMiceRows(nb.length > 0 ? nb : [blankMiceRow(vatIncl)], fixed.filter((r) => r.kind === 'adjust'), calc), key)
  }
  /** 자동 줄(금액 자동) 글자 칸 고치기 — 대분류·소분류·내용이면 위 줄 빈칸 자동 채우기도 (보통 줄과 같게). */
  const setAutoText = (k: MiceKey, input: string) => {
    const value = MICE_NUMERIC.has(k) ? readMiceNumber(input) : input
    if (value === null) return
    const next = shown.map((r, i) => (i === autoAt ? { ...r, [k]: value } : r))
    setShown(autoFillBlanks(next, [{ r: autoAt, key: k }]), `${String(autoAt)}:${k}`)
  }
  const setCalc = (patch: Partial<MiceCalcSettings>, key?: string) => undoer.change(joinMiceRows(body, adjusts, { ...calc, ...patch }), key)

  /** 행 우클릭 — 위/아래 삽입·삭제 (모든 등록창 시트 공통). 맞춤 줄에서 넣으면 맞춤 줄, 마지막 맞춤 줄은 지울 수 없음. */
  const rowMenu = useSheetRowMenu({
    disabled,
    keep: (i) => i === autoAt,
    noun: (picked) => (picked.some((i) => i >= adjustStart) ? '맞춤 행' : '행'),
    onInsert: (at, n, picked) => {
      const inAdjust = picked.some((i) => i >= adjustStart)
      const add = Array.from({ length: n }, (): JobSubtask => (inAdjust ? { ...blankMiceRow(vatIncl), kind: 'adjust' } : blankMiceRow(vatIncl)))
      // 자동 줄 아래에 넣으면 그 줄은 보통 맞춤 줄이 된다 — 지금 보이던 금액을 그대로 넣어 둔다.
      const base = autoAt >= 0 && at > autoAt && totals.adjustAmount !== null ? shown.map((r, i) => (i === autoAt ? { ...r, amount: centsToText(totals.adjustAmount!) } : r)) : shown
      setShown([...base.slice(0, at), ...add, ...base.slice(at)])
    },
    onDelete: (picked) => setShown(shown.filter((_, i) => !picked.has(i))),
  })

  const cellId = (r: number, c: number) => `mice-sub-${String(r)}-${String(c)}`
  const focusCell = (r: number, c: number) => {
    const el = document.getElementById(cellId(r, c)) as HTMLInputElement | null
    if (!el) return false
    el.focus({ preventScroll: true })
    el.select()
    // 쓰는 칸이 화면 밖(시트 아래·창 아래)으로 숨지 않게 — 시트와 창을 필요한 만큼만 굴린다 (팀장님 2026-12-10).
    revealCell(el)
    return true
  }
  const addRows = (n: number) => setBody([...body, ...Array.from({ length: n }, () => blankMiceRow(vatIncl))])

  const onKey = (r: number, c: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (copy.onKey(e) || e.nativeEvent.isComposing) return
    if (e.key === 'Escape' && fx.editing) {
      e.preventDefault()
      e.stopPropagation()
      fx.cancel()
      return
    }
    const el = e.currentTarget
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0
    const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length
    const all = el.selectionStart === 0 && el.selectionEnd === el.value.length
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault()
      // 보통 줄 마지막에서 Enter → 줄을 늘린다(맞춤 줄은 늘 맨 아래).
      if (r === body.length - 1 && e.key === 'Enter') {
        addRows(1)
        setTimeout(() => focusCell(r + 1, c))
      } else focusCell(r + 1, c)
    } else if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) {
      e.preventDefault()
      focusCell(r - 1, c)
    } else if (e.key === 'ArrowRight' && (atEnd || all) && c < keys.length - 1) {
      e.preventDefault()
      focusCell(r, c + 1)
    } else if (e.key === 'ArrowLeft' && (atStart || all) && c > 0) {
      e.preventDefault()
      focusCell(r, c - 1)
    }
  }
  const onPaste = (r: number, c: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain')
    const fromCell = copy.copied !== null && text === miceText(shown[copy.copied.r] ?? blankMiceRow(), keys[copy.copied.c]!)
    const multi = /[\t\n]/.test(text.replace(/\r?\n+$/, ''))
    if (!fromCell && !multi) return
    e.preventDefault()
    if (r === autoAt) {
      // 금액 자동 줄에는 한 칸만(글자 칸만) 붙인다.
      const key = keys[c]!
      if (ADJUST_EDITABLE.has(key)) setAutoText(key, parseClipboard(text)[0]?.[0]?.trim() ?? '')
      return
    }
    setShown(pasteMice(shown, r, c, parseClipboard(text), withQty2, vatIncl))
    setTimeout(() => focusCell(r, c))
  }

  /* Ctrl 로 떨어진 칸 고르고 Delete (팀장님 2026-12-31) — 금액 자동 줄은 글자 칸만. */
  const pick = useCellPick((cells) => {
    setShown(clearMiceCells(shown, cells, keys, autoAt, withQty2, vatIncl))
  }, disabled)
  const priceCols = withQty2 ? 5 : 3
  const amountCol = keys.indexOf('amount')
  /** 아래 계산 칸 한 줄 — 이름은 행 번호 칸부터 금액 앞 열까지 합친 칸. */
  const footRow = (label: ReactNode, value: bigint | null, opts: { strong?: boolean; tone?: string } = {}) => (
    <tr className={mc.calcRow}>
      <td colSpan={amountCol + 1} className={css.sumLabel} style={{ textAlign: 'left', paddingLeft: 10, fontWeight: opts.strong ? 700 : undefined }}>
        {label}
      </td>
      <td className={css.sumCell} style={{ fontWeight: opts.strong ? 700 : undefined, color: opts.tone }}>
        {value === null ? '-' : won(value)}
      </td>
      <td colSpan={keys.length - amountCol} />
    </tr>
  )
  const rateInput = (value: string, onValue: (v: string) => void, label: string) => (
    <input
      className={ui.input}
      style={{ width: 52, height: 22, padding: '0 4px', textAlign: 'right', display: 'inline-block' }}
      inputMode="decimal"
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => {
        const v = e.target.value.replace(/[^\d.]/g, '')
        if (/^\d{0,3}(\.\d{0,2})?$/.test(v)) onValue(v)
      }}
    />
  )
  // 일반관리비·이윤 빼기/다시 넣기 (팀장님 2026-12-14) — 뺀 줄도 그 자리에 흐리게 남아 [+ 추가] 로 바로 되살린다.
  // 맞춤 줄 금액은 빼고 넣은 계산법(computeMiceTotals → totalsFromBase)으로 다시 맞춰진다. Ctrl+Z 로도 되돌린다.
  const removeBtn = (label: string, onClick: () => void) => (
    <button type="button" className={`${ui.btn} ${ui.btnSm}`} style={{ marginLeft: 8, verticalAlign: 'middle' }} aria-label={`${label} 빼기`} title={`${label} 줄을 계산에서 뺍니다 (맞춤 줄 금액이 다시 맞춰집니다)`} disabled={disabled} onClick={onClick}>
      ✕ 빼기
    </button>
  )
  const addBtn = (label: string, onClick: () => void) => (
    <button type="button" className={`${ui.btn} ${ui.btnSm}`} style={{ marginLeft: 8, verticalAlign: 'middle', color: '#1b8a4b', borderColor: '#22a55b' }} aria-label={`${label} 추가`} title={`${label} 줄을 다시 계산에 넣습니다`} disabled={disabled} onClick={onClick}>
      + 추가
    </button>
  )

  return (
    <div className={ui.fieldWide}>
      <div className={ui.inclLabelRow} style={{ flexWrap: 'wrap', gap: 12 }}>
        <span className={ui.label}>세부작업</span>
        {sales ? (
          <span className={ui.hint}>
            매출액(부가세 포함) <b>{won(salesIncl)}</b> 에 맞춰 맨 아래 맞춤 줄 금액이 자동으로 정해집니다. 맞춤 줄 우클릭으로 맞춤 행을 더 넣을 수 있습니다.
          </span>
        ) : null}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <span className={ui.hint}>세부작업 추가</span>
          {[1, 5, 10, 20].map((n) => (
            <button key={n} type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={disabled} onClick={() => addRows(n)}>
              +{n}
            </button>
          ))}
        </span>
      </div>
      <div className={css.sheet} data-fx-sheet="" style={sheetScrollPad(78)} ref={sheetRef} {...pick.boxProps}
            onKeyDownCapture={(e) => {
              if (!pick.onKeyDown(e)) undoer.onKeyDownCapture(e)
            }} onFocusCapture={(e) => {
          undoer.breakGroup()
          revealCell(e.target)
        }}>
        <table className={`${css.grid} ${mc.grid3}`}>
          <colgroup>
            <col style={{ width: 36 }} />
            {keys.map((k) => (
              <col key={k} style={{ width: WIDTH[k] }} />
            ))}
            <col style={{ width: 28 }} />
          </colgroup>
          <thead>
            <tr>
              <th className={css.corner} rowSpan={3} />
              {keys.map((k, c) => (
                <th key={k} className={`${css.colHead} ${css.letterHead}`}>
                  {LETTERS[c]}
                </th>
              ))}
              <th className={`${css.colHead} ${css.letterHead}`} rowSpan={3} aria-label="줄 빼기" />
            </tr>
            <tr>
              {keys.slice(0, 3).map((k) => (
                <th key={k} className={`${css.colHead} ${css.nameHead}`} rowSpan={2}>
                  {NAMES[k]}
                </th>
              ))}
              <th className={`${css.colHead} ${css.nameHead}`} colSpan={priceCols}>
                <span className={css.name}>
                  산출내용
                  <button
                    type="button"
                    className={`${ui.btn} ${ui.btnSm}`}
                    disabled={disabled}
                    title={withQty2 ? '둘째 수량·단위 열 빼기 (그 값은 지워집니다)' : '수량·단위 열 하나 더 (금액 = 단가 × 수량 × 수량)'}
                    onClick={() => {
                      setShown(toggleQty2(shown, !withQty2))
                      setQty2Pick(!withQty2)
                    }}
                  >
                    {withQty2 ? '− 수량·단위' : '+ 수량·단위'}
                  </button>
                </span>
              </th>
              <th className={`${css.colHead} ${css.nameHead}`} rowSpan={2}>
                <span className={css.name}>
                  금액
                  <button
                    type="button"
                    className={`${ui.vatBasisBtn} ${vatIncl ? ui.vatIncl : ui.vatSupply}`}
                    aria-pressed={vatIncl}
                    title={`지금: ${vatIncl ? '부가세 포함 금액' : '공급가'} · 누르면 바뀝니다 (아래 ① 합계는 늘 공급가로 더합니다)`}
                    disabled={disabled}
                    onClick={() => setShown(shown.map((r) => ({ ...r, amountVatIncl: !vatIncl })))}
                  >
                    <span className={ui.vatBasisIcon}>⇄</span>
                    {vatIncl ? '부·포' : '공급가'}
                  </button>
                </span>
              </th>
              <th className={`${css.colHead} ${css.nameHead}`} rowSpan={2}>
                비고
              </th>
            </tr>
            <tr>
              {keys.slice(3, 3 + priceCols).map((k) => (
                <th key={k} className={`${css.colHead} ${css.nameHead} ${mc.subHead}`}>
                  {NAMES[k]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, r) => {
              const isAdjust = r >= adjustStart
              const isAuto = r === autoAt
              return (
                <tr
                  key={r}
                  className={`${active.r === r ? css.activeRow : ''} ${rowMenu.rowClass(r)}`}
                  style={isAdjust ? { background: '#FFF4E0' } : undefined}
                  {...rowMenu.rowProps(r)}
                >
                  <td
                    className={css.rowHead}
                    {...rowMenu.rowHeadProps(r)}
                    title={isAuto ? '매출액 맞춤 줄 — 금액은 자동, 지울 수 없음 · 우클릭: 맞춤 행 추가' : isAdjust ? '맞춤 줄 — 보통 줄처럼 고칠 수 있고, 마지막 맞춤 줄 금액이 다시 맞춰집니다' : undefined}
                  >
                    {isAdjust ? '맞춤' : r + 1}
                  </td>
                  {keys.map((k, c) => {
                    const num = MICE_NUMERIC.has(k)
                    const auto = isAuto && !ADJUST_EDITABLE.has(k)
                    const raw =
                      isAuto && k === 'amount'
                        ? totals.adjustAmount === null
                          ? ''
                          : centsToText(totals.adjustAmount)
                        : isAuto && k === 'unitPrice'
                          ? priceText(autoUnitPrice(totals.adjustAmount, row.qty1, row.qty2))
                          : miceText(row, k)
                    return (
                      <td key={k} data-fx-pos={`${String(r)}:${String(c)}`} className={copy.isCopied(r, c) ? css.copied : undefined} style={{ position: 'relative' }}>
                        <input
                          id={cellId(r, c)}
                          className={`${css.cell} ${num ? css.num : ''}`}
                          style={auto ? { color: k === 'amount' ? (totals.adjustAmount !== null && totals.adjustAmount < 0n ? '#d93025' : '#b06000') : '#999', fontWeight: k === 'amount' ? 600 : undefined } : undefined}
                          value={num ? fx.show(`${String(r)}:${k}`, groupDigits(raw)) : raw}
                          inputMode={num ? 'decimal' : undefined}
                          aria-label={`${isAdjust ? '맞춤 줄' : `${String(r + 1)}행`} ${NAMES[k]}`}
                          title={auto && k === 'amount' ? '매출액에 맞춰 자동으로 정해지는 금액' : auto && k === 'unitPrice' ? '수량을 넣으면 금액 ÷ 수량으로 자동' : undefined}
                          autoComplete="off"
                          spellCheck={false}
                          readOnly={auto}
                          disabled={disabled}
                          onFocus={(e) => {
                            setActive({ r, c })
                            e.currentTarget.select()
                          }}
                          onKeyDown={onKey(r, c)}
                          onPaste={onPaste(r, c)}
                          onCopy={copy.onCopy(r, c, () => raw)}
                          onBlur={(e) => {
                            const el = e.currentTarget
                            if (num && !auto)
                              fx.commit(`${String(r)}:${k}`, (v) => {
                                if (isAuto) setAutoText(k, v)
                                else setShown(setMiceCell(shown, r, k, v, withQty2, vatIncl), `${String(r)}:${k}`)
                              }, el)
                          }}
                          onChange={(e) => {
                            if (auto) return
                            // 산술 수식 '=…' — 칸을 떠날 때 계산 (팀장님 2026-12-14).
                            if (num && fx.typing(`${String(r)}:${k}`, e.target.value, e.currentTarget)) return
                            if (isAuto) setAutoText(k, e.target.value)
                            else setShown(setMiceCell(shown, r, k, e.target.value, withQty2, vatIncl), `${String(r)}:${k}`)
                          }}
                        />
                      </td>
                    )
                  })}
                  <td>
                    {isAuto ? null : (
                      <button
                        type="button"
                        className={css.del}
                        tabIndex={-1}
                        aria-label={`${String(r + 1)}행 빼기`}
                        title="이 줄 빼기"
                        disabled={disabled}
                        onClick={() => setShown(shown.filter((_, i) => i !== r))}
                      >
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            {footRow('① 합계 (공급가)', totals.base)}
            {calc.mgmtOn
              ? footRow(
                  <>
                    {nums.mgmt} 일반관리비 (① × {rateInput(calc.mgmtRate, (v) => setCalc({ mgmtRate: v }, 'mgmtRate'), '일반관리비 %')} %)
                    {removeBtn('일반관리비', () => setCalc({ mgmtOn: false }))}
                  </>,
                  totals.mgmt,
                )
              : footRow(
                  <>
                    <span style={{ color: '#9aa0a6', textDecoration: 'line-through' }}>일반관리비</span>
                    <span style={{ color: '#9aa0a6' }}> (뺌)</span>
                    {addBtn('일반관리비', () => setCalc({ mgmtOn: true }))}
                  </>,
                  null,
                  { tone: '#9aa0a6' },
                )}
            {calc.profitOn
              ? footRow(
                  <>
                    {nums.profit} 이윤 (({nums.profitBase}) × {rateInput(calc.profitRate, (v) => setCalc({ profitRate: v }, 'profitRate'), '이윤 %')} %)
                    {removeBtn('이윤', () => setCalc({ profitOn: false }))}
                  </>,
                  totals.profit,
                )
              : footRow(
                  <>
                    <span style={{ color: '#9aa0a6', textDecoration: 'line-through' }}>이윤</span>
                    <span style={{ color: '#9aa0a6' }}> (뺌)</span>
                    {addBtn('이윤', () => setCalc({ profitOn: true }))}
                  </>,
                  null,
                  { tone: '#9aa0a6' },
                )}
            {/* 일반관리비·이윤을 다 빼면 합계 = ① 이라 줄째 숨긴다 (팀장님 2026-12-14). */}
            {nums.showSubtotal ? footRow(`합계 (${nums.subtotalSum})`, totals.subtotal) : null}
            {footRow(`${nums.vat} 부가세 (10%)`, totals.vat)}
            {footRow('총계 (부가세 포함)', totals.total)}
            {footRow(
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, width: '100%' }}>
                최종 총계 {sales ? '(매출액)' : '(단위 절사)'}
                <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 4 }}>
                  {CUTS.map((x) => (
                    <button
                      key={x.unit}
                      type="button"
                      className={`${ui.btn} ${ui.btnSm}`}
                      aria-pressed={calc.cut === x.unit}
                      style={calc.cut === x.unit ? { background: '#EC9820', color: '#fff', borderColor: '#EC9820' } : undefined}
                      title={calc.cut === x.unit ? '한 번 더 누르면 절사 안 함' : `${x.label} 절사`}
                      disabled={disabled}
                      onClick={() => setCalc({ cut: calc.cut === x.unit ? 0 : x.unit })}
                    >
                      {x.label}
                    </button>
                  ))}
                </span>
              </span>,
              totals.final,
              { strong: true },
            )}
          </tfoot>
        </table>
      </div>
      {rowMenu.menuNode}
      <span className={ui.hint}>
        수량·단위{withQty2 ? '(둘째 수량·단위를 쓰면 그것까지)' : ''}를 다 넣으면 단가 → 금액 = 단가 × 수량{withQty2 ? ' × 수량' : ''}, 금액 → 단가 = 금액 ÷ 수량{withQty2 ? ' ÷ 수량' : ''} 로 자동 계산 (원 단위 반올림) · 대분류·소분류·내용은 아래 줄에 값을 넣으면 그 사이 빈칸이 위 값으로 채워집니다 · 부가세는 원 미만
        반올림 · 엑셀에서 여러 칸을 복사해 붙일 수 있고, Ctrl+Z 로 되돌립니다.
        {sales && totals.total !== totals.final ? ` 총계가 매출액과 딱 맞지 않아 ${won(totals.total - totals.final)}원 차이를 최종 총계에서 절사합니다.` : ''}
      </span>
    </div>
  )
}
