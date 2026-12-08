/**
 * 작업 목록에서 IMC 세부작업을 그 작업 바로 아래 'ㄴ' 들여쓰기 줄로 (팀장님 2026-12-07, db/031).
 * 세부작업은 작업이 아니라 그 작업의 예산 나눔이므로 선택·수정 단추가 없다.
 */
import type { JobRow } from '@/apis/neotms.types'
import ui from '@/shared/ui/ui.module.css'
import { formatMoney } from '@/shared/utils/money'
import { centsToText, faceSupply, realSupply, subtaskDiff, toCents } from './imc'

interface Props {
  job: Pick<JobRow, 'id' | 'jobSubtasks'>
  /** 들여쓰기 앞의 빈 칸 수. */
  lead: number
  /** 내용 칸이 차지할 열 수. */
  span: number
  /** 뒤의 빈 칸 수. */
  trail: number
}

const money = (c: bigint | null) => (c === null ? '-' : formatMoney(centsToText(c)))

export function SubtaskRows({ job, lead, span, trail }: Props) {
  const rows = job.jobSubtasks ?? []
  if (rows.length === 0) return null
  return (
    <>
      {rows.map((r, i) => (
        <tr key={`${job.id}-sub-${String(i)}`} className={ui.cellMuted} style={{ fontSize: 12 }}>
          {Array.from({ length: lead }, (_, k) => (
            <td key={`l${String(k)}`} />
          ))}
          <td colSpan={span} style={{ paddingLeft: 18 }}>
            <span aria-hidden="true">ㄴ </span>
            {[r.major, r.minor].filter((x) => x.trim()).join(' › ') || '(이름 없음)'}
            <span style={{ marginLeft: 12 }}>
              액면 {money(faceSupply(r))}
              {r.faceVatIncl ? <span className={ui.hint}> (포함가 {money(toCents(r.face))})</span> : null} · 실 {money(realSupply(r))}
              {r.realVatIncl ? <span className={ui.hint}> (포함가 {money(toCents(r.real))})</span> : null} · 차액{' '}
              {(() => {
                const d = subtaskDiff(r)
                return <b style={{ color: d !== null && d < 0n ? '#d93025' : undefined }}>{money(d)}</b>
              })()}
            </span>
          </td>
          {Array.from({ length: trail }, (_, k) => (
            <td key={`t${String(k)}`} />
          ))}
        </tr>
      ))}
    </>
  )
}
