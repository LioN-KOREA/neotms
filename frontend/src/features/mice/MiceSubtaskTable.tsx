import type { JobRow, JobSubtask } from '@/apis/neotms.types'
import { centsToText, toCents, visibleSubtasks } from '@/features/imc/imc'
import ui from '@/shared/ui/ui.module.css'
import { formatMoney } from '@/shared/utils/money'
import { computeMiceTotals, miceCalcLabels, readCalc } from './miceCalc'

interface Props {
  job: Pick<JobRow, 'id' | 'jobSubtasks'> & Partial<Pick<JobRow, 'jobPriceKsum' | 'jobPriceVat'>>
  lead: number
  span: number
}

const money = (c: bigint | null) => (c === null ? '-' : formatMoney(centsToText(c)))
const neg = (c: bigint | null) => (c !== null && c < 0n ? { color: '#d93025' } : undefined)

/** 산출내용 한 줄 글 — '15,000 × 3박 × 2일'. */
function priceText(r: JobSubtask): string {
  const n = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? '' : formatMoney(v))
  const parts = [n(r.unitPrice), `${n(r.qty1)}${r.unit1 ?? ''}`, r.qty2 || r.unit2 ? `${n(r.qty2)}${r.unit2 ?? ''}` : ''].filter((x) => x.trim() !== '')
  return parts.join(' × ')
}

/**
 * MICE 작업의 세부작업 표 (팀장님 2026-12-10) — 대분류 / 소분류 / 내용 / 산출내용 / 금액 / 비고,
 * 아래에 ① 합계 · ② 일반관리비 · ③ 이윤 · ④ 부가세 · 총계 · 최종 총계 (작업 창 시트와 같은 계산).
 */
export function MiceSubtaskTable({ job, lead, span }: Props) {
  const all = job.jobSubtasks ?? []
  const rows = visibleSubtasks(all)
  const calc = readCalc(all)
  const nums = miceCalcLabels(calc)
  /*
   * 매출액에 맞춘 시트(맞춤 줄이 있음)는 작업 창과 같이 최종 총계 = 매출액(공급가액 + 세액) (팀장님 2026-12-10 —
   * 목록이 절사 전 총계 60,000,001 을 최종 총계로 보였다).
   */
  const ksum = toCents(job.jobPriceKsum ?? '')
  const sales = all.some((r) => r.kind === 'adjust') && ksum !== null ? ksum + (toCents(job.jobPriceVat ?? '') ?? 0n) : null
  const t = computeMiceTotals(all, sales !== null && sales > 0n ? sales : null)
  const right = { textAlign: 'right' as const }
  const foot = (label: string, v: bigint, strong = false) => (
    <tr style={strong ? { fontWeight: 600 } : undefined}>
      <td colSpan={4}>{label}</td>
      <td style={{ ...right, ...neg(v) }}>{money(v)}</td>
      <td />
    </tr>
  )
  return (
    <tr>
      {Array.from({ length: lead }, (_, k) => (
        <td key={k} />
      ))}
      <td colSpan={span} style={{ padding: '2px 8px 10px' }}>
        <table className={ui.table} style={{ fontSize: 12, background: '#fafbfc' }} aria-label="세부작업">
          <thead>
            <tr>
              <th>대분류</th>
              <th>소분류</th>
              <th>내용</th>
              <th>산출내용</th>
              <th style={right}>금액</th>
              <th>비고</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const a = toCents(r.amount)
              return (
                <tr key={`${job.id}-sub-${String(i)}`} style={r.kind === 'adjust' ? { background: '#FFF4E0' } : undefined}>
                  <td>{r.major || <span className={ui.cellMuted}>-</span>}</td>
                  <td>{r.minor || <span className={ui.cellMuted}>-</span>}</td>
                  <td>{r.content || (r.kind === 'adjust' ? <span className={ui.hint}>매출액 맞춤</span> : <span className={ui.cellMuted}>-</span>)}</td>
                  <td>{priceText(r) || <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ ...right, ...neg(a) }}>
                    {money(a)}
                    {r.amountVatIncl && a !== null ? <span className={ui.hint}> (부·포)</span> : null}
                  </td>
                  <td>{r.note || ''}</td>
                </tr>
              )
            })}
            {foot('① 합계 (공급가)', t.base)}
            {calc.mgmtOn ? foot(`${nums.mgmt ?? ''} 일반관리비 (① × ${calc.mgmtRate}%)`, t.mgmt) : null}
            {calc.profitOn ? foot(`${nums.profit ?? ''} 이윤 ((${nums.profitBase}) × ${calc.profitRate}%)`, t.profit) : null}
            {nums.showSubtotal ? foot(`합계 (${nums.subtotalSum})`, t.subtotal) : null}
            {foot(`${nums.vat} 부가세 (10%)`, t.vat)}
            {foot('총계 (부가세 포함)', t.total)}
            {foot(`최종 총계${t.matched ? ' (매출액)' : calc.cut ? ` (${calc.cut === 1000 ? '천' : calc.cut === 10000 ? '만' : '십만'} 이하 절사)` : ''}`, t.final, true)}
          </tbody>
        </table>
      </td>
    </tr>
  )
}
