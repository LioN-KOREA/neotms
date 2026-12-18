/**
 * 기간 단추 ‹연› ‹반기› ‹분기› ‹월› (팀장님 2026-12-15) — 날짜 범위 두 칸 밑 한 줄.
 * 가운데 글자 = 오늘이 든 기간, ‹ › = 지금 '부터' 날짜가 든 기간의 앞·뒤(전년·이전 반기·이전 분기·이전 달).
 * 한 단추처럼 보이게 테두리 하나 안에 세 누름 자리를 둔다 (쪼개 보이면 안 예쁨).
 * inline (2026-12-15): 기준 드롭다운 오른쪽에 좁게. 자리가 모자라면 반기 → 분기 차례로 뺀다 (팀장님 결정).
 */
import { useEffect, useRef, useState } from 'react'
import { matchPeriod, PERIOD_UNITS, periodRange, stepPeriod, type PeriodUnit } from './settlementView'
import st from './PeriodButtons.module.css'

type Props = {
  from: string
  to: string
  today: string
  onPick: (r: { from: string; to: string }) => void
  /** 한 줄에 끼워 넣는 좁은 모양 (자리가 모자라면 반기·분기를 뺀다). */
  inline?: boolean
  /** 보여 줄 단위 (기본 연·반기·분기·월). 리포트는 연·월·일. */
  units?: readonly { value: PeriodUnit; label: string }[]
  /** 단추를 좌우로 넓게 (팀장님 2026-12-18 — 리포트). */
  wide?: boolean
}

/** 단추 하나가 글자를 다 보이려면 필요한 최소 폭(px) — ‹ › 13px 둘 + 두 글자 + 여백. */
const MIN_PILL = 50

const PREV: Record<PeriodUnit, string> = { year: '전년', half: '이전 반기', quarter: '이전 분기', month: '이전 달', day: '전날' }
const NEXT: Record<PeriodUnit, string> = { year: '다음 해', half: '다음 반기', quarter: '다음 분기', month: '다음 달', day: '다음 날' }
const NOW: Record<PeriodUnit, string> = { year: '올해', half: '이번 반기', quarter: '이번 분기', month: '이번 달', day: '오늘' }

export function PeriodButtons({ from, to, today, onPick, inline = false, units: unitList = PERIOD_UNITS, wide = false }: Props) {
  const on = matchPeriod(from, to, unitList)
  const ref = useRef<HTMLSpanElement>(null)
  const [width, setWidth] = useState(Infinity)
  useEffect(() => {
    const el = ref.current
    if (!inline || !el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [inline])
  const fits = (n: number) => width >= n * MIN_PILL + (n - 1) * 3
  const units = unitList.filter((u) => {
    if (!inline) return true
    if (u.value === 'half') return fits(4)
    if (u.value === 'quarter') return fits(3)
    return true
  })
  return (
    <span ref={ref} className={`${st.row} ${inline ? st.inline : ''} ${wide ? st.wide : ''}`}>
      {units.map((u) => (
        <span key={u.value} className={`${st.pill} ${on === u.value ? st.on : ''}`}>
          <button type="button" className={st.arrow} aria-label={PREV[u.value]} title={PREV[u.value]} onClick={() => onPick(stepPeriod(u.value, from, -1, today))}>
            ‹
          </button>
          <button type="button" className={st.mid} title={NOW[u.value]} onClick={() => onPick(periodRange(u.value, today))}>
            {u.label}
          </button>
          <button type="button" className={st.arrow} aria-label={NEXT[u.value]} title={NEXT[u.value]} onClick={() => onPick(stepPeriod(u.value, from, 1, today))}>
            ›
          </button>
        </span>
      ))}
    </span>
  )
}
