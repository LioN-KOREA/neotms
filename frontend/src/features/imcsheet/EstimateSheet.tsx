/**
 * IMC 산출내역서 시트 (팀장님 2026-12-09) — 프로젝트 시트 아래 시트 탭 '산출내역서'.
 * 계산 규칙은 estimateModel.ts 머리말. 값은 바뀔 때마다 부모(ImcGrid)가 잠시 뒤 서버에 저장한다.
 */
import { Fragment, useRef, useState, type KeyboardEvent } from 'react'
import type { ImcEstimate, ImcEstimateLine } from '@/apis/imcSheet.api'
import { CalendarGlyph, CalendarPopup } from '@/shared/ui/DateField'
import { NumberInput } from '@/shared/ui/NumberInput'
import { formatMoney } from '@/shared/utils/money'
import pm from '../pmsheet/PmSheet.module.css'
import css from './EstimateSheet.module.css'
import { ESTIMATE_COMPANY, editLine, estimateGroups, estimateTotals, estNum, sameMidAsAbove } from './estimateModel'

interface Props {
  est: ImcEstimate
  onChange: (next: ImcEstimate) => void
  mayEdit: boolean
  /** 행사명 = 프로젝트명. */
  title: string
  customer: string
  /** 금액 = 작업 매출 합계(부가세 포함, 원 글). */
  salesIncl: string | null
  /** [세부작업 다시 가져오기] — 입력값은 살리고 대분류·소분류·금액을 새로. */
  onRefresh: () => void
}

/** '항목' 칸이 덮는 열 수 (A·B). */
const ITEM_COLS = 2
const WEEK = ['일', '월', '화', '수', '목', '금', '토']
function dayText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso || '-'
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return `${m[1]}년 ${String(Number(m[2]))}월 ${String(Number(m[3]))}일(${WEEK[d.getDay()]!})`
}
const won = (n: number) => formatMoney(String(n))
const ROUND_UNITS: [string, string][] = [
  ['1', '원'],
  ['1000', '천 원'],
  ['10000', '만 원'],
  ['100000', '십만 원'],
  ['1000000', '백만 원'],
]

/** 칸 사이 이동용 열 번호 (사람이 고치는 칸만). */
const NAV = { mid: 0, price: 1, qty: 2, unit: 3, qty2: 4, unit2: 5, note: 6 } as const
type NavCol = keyof typeof NAV

export function EstimateSheet({ est, onChange, mayEdit, title, customer, salesIncl, onRefresh }: Props) {
  const [calOpen, setCalOpen] = useState(false)
  const calAnchor = useRef<HTMLElement | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const groups = estimateGroups(est.lines)
  const t = estimateTotals(est)
  const showMid = est.showMid
  const showQty2 = est.showQty2
  const calcCols = showQty2 ? 5 : 3

  const set = (patch: Partial<ImcEstimate>) => onChange({ ...est, ...patch })
  const setLine = (index: number, next: ImcEstimateLine) => onChange({ ...est, lines: est.lines.map((l, i) => (i === index ? next : l)) })
  const setText = (index: number, field: 'mid' | 'unit' | 'unit2' | 'note', value: string) => setLine(index, { ...est.lines[index]!, [field]: value })
  const setNum = (index: number, field: 'price' | 'qty' | 'qty2', value: string) => setLine(index, editLine(est.lines[index]!, field, value, showQty2))
  const toggleQty2 = () => {
    // 2차 수량 열을 숨기면 H 는 1 — 수량(F)을 다시 맞춘다
    const on = !showQty2
    onChange({
      ...est,
      showQty2: on,
      lines: est.lines.map((l) => (estNum(l.price) ? editLine(l, 'price', l.price, on) : l)),
    })
  }

  /** Enter·↑↓ 로 같은 열 위아래 칸 (엑셀처럼). */
  const focusAt = (row: number, col: number) => {
    const el = boxRef.current?.querySelector<HTMLInputElement>(`[data-est="${String(row)}:${String(col)}"]`)
    if (!el) return false
    el.focus()
    el.select()
    return true
  }
  const onKey = (row: number, col: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault()
      focusAt(row + (e.key === 'Enter' && e.shiftKey ? -1 : 1), col)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      focusAt(row - 1, col)
    }
  }
  const nav = (row: number, col: NavCol) => ({ 'data-est': `${String(row)}:${String(NAV[col])}`, onKeyDown: onKey(row, NAV[col]), disabled: !mayEdit, autoComplete: 'off' })

  /** 합계 줄들의 '이름' 칸이 덮는 열 수 (J 앞까지). */
  const labelSpan = 2 + (showMid ? 1 : 0) + 1 + calcCols
  const letters = ['A', 'B', ...(showMid ? ['C'] : []), 'D', 'E', 'F', 'G', ...(showQty2 ? ['H', 'I'] : []), 'J', 'K']

  return (
    <div className={css.wrap}>
      <div className={pm.toolbar}>
        <span className={pm.group}>
          <button type="button" className={pm.tool} style={{ width: 'auto', padding: '0 8px' }} disabled={!mayEdit} onClick={onRefresh} title="세부작업의 대분류·소분류·금액을 다시 가져옵니다 — 넣어 둔 중분류·단가·수량·단위·비고는 그대로">
            ⟳ 세부작업 다시 가져오기
          </button>
        </span>
        <span className={pm.group}>
          <button
            type="button"
            className={`${pm.tool} ${showMid ? pm.toolOn : ''}`}
            style={{ width: 'auto', padding: '0 8px' }}
            disabled={!mayEdit}
            aria-pressed={showMid}
            title={showMid ? '중분류 열(C) 빼기 — 넣어 둔 중분류는 지우지 않습니다' : '중분류 열(C) 넣기'}
            onClick={() => set({ showMid: !showMid })}
          >
            {showMid ? '− 중분류 열' : '+ 중분류 열'}
          </button>
          <button
            type="button"
            className={`${pm.tool} ${showQty2 ? pm.toolOn : ''}`}
            style={{ width: 'auto', padding: '0 8px' }}
            disabled={!mayEdit}
            aria-pressed={showQty2}
            title={showQty2 ? '2차 수량 열(H·I) 빼기 — 빼면 2차 수량은 1 로 보고 수량을 다시 계산합니다' : '2차 수량 열(H·I) 넣기'}
            onClick={toggleQty2}
          >
            {showQty2 ? '− 2차 수량 열' : '+ 2차 수량 열'}
          </button>
        </span>
        <span className={pm.scope}>단가를 넣으면 수량, 수량을 넣으면 단가가 금액에 맞춰 계산됩니다 (금액 = 단가 × 수량{showQty2 ? ' × 2차 수량' : ''})</span>
      </div>

      <div className={css.scroll} ref={boxRef}>
        <div className={css.page}>
          {/* 1~5행 — 왼쪽 발행일·고객사·행사명·금액, 오른쪽 회사 정보(고정) */}
          <div className={css.head}>
            <dl className={css.headLeft}>
              <dt>○ 발행일 :</dt>
              <dd>
                <span>{dayText(est.issued)}</span>
                {mayEdit ? (
                  <button
                    type="button"
                    className={css.calBtn}
                    title="발행일 고르기"
                    onClick={(e) => {
                      calAnchor.current = e.currentTarget
                      setCalOpen((v) => !v)
                    }}
                  >
                    <CalendarGlyph />
                  </button>
                ) : null}
              </dd>
              <dt>○ 고객사 :</dt>
              <dd>{customer || '-'}</dd>
              <dt>○ 행사명 :</dt>
              <dd>{title || '-'}</dd>
              <dt>○ 금 액 :</dt>
              <dd>
                <b>₩{salesIncl ? formatMoney(salesIncl) : '0'}</b>
                <span className={css.vatNote}>(VAT 포함)</span>
              </dd>
            </dl>
            <dl className={css.headRight}>
              <dt>등록번호 :</dt>
              <dd>{ESTIMATE_COMPANY.regNo}</dd>
              <dt>상 호 :</dt>
              <dd>{ESTIMATE_COMPANY.name}</dd>
              <dt>대표자 :</dt>
              <dd>{ESTIMATE_COMPANY.ceo}</dd>
              <dt>주소 :</dt>
              <dd>{ESTIMATE_COMPANY.address}</dd>
            </dl>
          </div>

          <table className={css.table}>
            <colgroup>
              <col style={{ width: 70 }} />
              <col style={{ width: 150 }} />
              {showMid ? <col style={{ width: 110 }} /> : null}
              <col style={{ width: 250 }} />
              <col style={{ width: 105 }} />
              <col style={{ width: 70 }} />
              <col style={{ width: 55 }} />
              {showQty2 ? <col style={{ width: 70 }} /> : null}
              {showQty2 ? <col style={{ width: 55 }} /> : null}
              <col style={{ width: 120 }} />
              <col style={{ width: 130 }} />
            </colgroup>
            <thead>
              <tr className={css.letters}>
                {letters.map((l) => (
                  <th key={l}>{l}</th>
                ))}
              </tr>
              <tr>
                <th colSpan={ITEM_COLS} rowSpan={2}>
                  항목
                </th>
                <th colSpan={showMid ? 2 : 1} rowSpan={2}>
                  내용(담당업무)
                </th>
                <th colSpan={calcCols}>산출내역</th>
                <th rowSpan={2}>금액(원)</th>
                <th rowSpan={2}>비고</th>
              </tr>
              <tr>
                <th>단가</th>
                <th>수량</th>
                <th>단위</th>
                {showQty2 ? <th>수량</th> : null}
                {showQty2 ? <th>단위</th> : null}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => renderGroup(g))}
              {/* 아래 합계 (팀장님 2026-12-09 '예시처럼 모두') */}
              <tr className={css.sumA}>
                <td colSpan={labelSpan}>① 소계 합계</td>
                <td className={css.num}>{won(t.sub)}</td>
                <td />
              </tr>
              <tr className={css.sumB}>
                <td colSpan={labelSpan}>
                  ② 일반관리비(①×
                  <RateInput value={est.adminRate} disabled={!mayEdit} onChange={(v) => set({ adminRate: v })} />
                  %)
                </td>
                <td className={css.num}>{won(t.admin)}</td>
                <td />
              </tr>
              <tr className={css.sumB}>
                <td colSpan={labelSpan}>
                  ③ 이윤((①+②)×
                  <RateInput value={est.profitRate} disabled={!mayEdit} onChange={(v) => set({ profitRate: v })} />
                  %)
                </td>
                <td className={css.num}>{won(t.profit)}</td>
                <td />
              </tr>
              <tr className={css.sumA}>
                <td colSpan={labelSpan}>합계(①+②+③)</td>
                <td className={css.num}>{won(t.total)}</td>
                <td />
              </tr>
              <tr className={css.sumB}>
                <td colSpan={labelSpan}>④ 부가세(10%)</td>
                <td className={css.num}>{won(t.vat)}</td>
                <td />
              </tr>
              <tr className={css.sumC}>
                <td colSpan={labelSpan}>총계(부가세 포함)</td>
                <td className={css.num}>{won(t.grand)}</td>
                <td />
              </tr>
              <tr className={css.sumC}>
                <td colSpan={labelSpan}>
                  최종 총계(
                  <select className={css.unitSelect} value={est.roundUnit} disabled={!mayEdit} onChange={(e) => set({ roundUnit: e.target.value })} aria-label="절사 단위">
                    {ROUND_UNITS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                  단위 절사)
                </td>
                <td className={css.num}>{won(t.final)}</td>
                <td />
              </tr>
              <tr className={css.budgetRow}>
                <td colSpan={labelSpan} />
                <td className={css.budgetLabel}>소요예산</td>
                <td>
                  <NumberInput bare className={`${css.input} ${css.num} ${css.budget}`} value={est.budget} disabled={!mayEdit} onValueChange={(v) => set({ budget: v })} aria-label="소요예산" />
                </td>
              </tr>
            </tbody>
          </table>
          {groups.length === 0 ? <p className={css.empty}>세부작업이 없습니다 — 작업 창에서 세부작업을 넣고 [⟳ 세부작업 다시 가져오기] 를 누르세요.</p> : null}
        </div>
      </div>

      {calOpen ? (
        <CalendarPopup
          anchor={calAnchor}
          value={est.issued}
          onPick={(v) => {
            set({ issued: v })
            setCalOpen(false)
          }}
          onClose={() => setCalOpen(false)}
        />
      ) : null}
    </div>
  )

  /** 대분류 하나 — 줄들 + 소계. (컴포넌트로 만들면 칠 때마다 다시 붙어 포커스가 빠지므로 함수로 그린다.) */
  function renderGroup(g: ReturnType<typeof estimateGroups>[number]) {
    return (
      <Fragment key={g.major}>
        {g.lines.map(({ line, index }, k) => {
          const joinUp = sameMidAsAbove(g, k)
          const joinDown = k + 1 < g.lines.length && sameMidAsAbove(g, k + 1)
          return (
            <tr key={line.key}>
              {k === 0 ? (
                <td colSpan={ITEM_COLS} rowSpan={g.lines.length} className={css.major}>
                  {g.label}
                </td>
              ) : null}
              {showMid ? (
                <td className={`${css.mid} ${joinUp ? css.joinUp : ''} ${joinDown ? css.joinDown : ''}`}>
                  <input
                    className={`${css.input} ${css.center} ${joinUp ? css.repeat : ''}`}
                    value={line.mid}
                    placeholder={mayEdit && !joinUp ? '중분류' : undefined}
                    aria-label={`${line.minor} 중분류`}
                    onChange={(e) => setText(index, 'mid', e.target.value)}
                    {...nav(index, 'mid')}
                  />
                </td>
              ) : null}
              <td className={css.minor}>{line.minor || '-'}</td>
              <td>
                <NumberInput bare className={`${css.input} ${css.num}`} value={line.price} aria-label={`${line.minor} 단가`} onValueChange={(v) => setNum(index, 'price', v)} {...nav(index, 'price')} />
              </td>
              <td>
                <NumberInput bare className={`${css.input} ${css.center}`} value={line.qty} aria-label={`${line.minor} 수량`} onValueChange={(v) => setNum(index, 'qty', v)} {...nav(index, 'qty')} />
              </td>
              <td>
                <input className={`${css.input} ${css.center}`} value={line.unit} aria-label={`${line.minor} 단위`} onChange={(e) => setText(index, 'unit', e.target.value)} {...nav(index, 'unit')} />
              </td>
              {showQty2 ? (
                <td>
                  <NumberInput bare className={`${css.input} ${css.center}`} value={line.qty2} aria-label={`${line.minor} 2차 수량`} onValueChange={(v) => setNum(index, 'qty2', v)} {...nav(index, 'qty2')} />
                </td>
              ) : null}
              {showQty2 ? (
                <td>
                  <input className={`${css.input} ${css.center}`} value={line.unit2} aria-label={`${line.minor} 2차 단위`} onChange={(e) => setText(index, 'unit2', e.target.value)} {...nav(index, 'unit2')} />
                </td>
              ) : null}
              <td className={css.num}>{won(estNum(line.amount) ?? 0)}</td>
              <td>
                <input className={css.input} value={line.note} aria-label={`${line.minor} 비고`} onChange={(e) => setText(index, 'note', e.target.value)} {...nav(index, 'note')} />
              </td>
            </tr>
          )
        })}
        <tr className={css.subtotal}>
          <td colSpan={labelSpan}>소계</td>
          <td className={css.num}>{won(g.subtotal)}</td>
          <td />
        </tr>
      </Fragment>
    )
  }
}

function RateInput({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled: boolean }) {
  return <NumberInput bare className={css.rate} value={value} disabled={disabled} onValueChange={onChange} aria-label="비율(%)" />
}
