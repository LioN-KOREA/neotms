/**
 * 프로젝트 상세 작업 목록에서 IMC 세부작업을 그 작업 바로 아래 **별도 표**로 (팀장님 2026-12-08).
 * 열: 대분류 / 소분류 / 액면 예산 / 실 예산 / 차액 — 금액은 공급가(포함가로 넣은 칸은 괄호로 원래 금액), 맨 아래 합계.
 * 세부작업은 작업이 아니라 그 작업의 예산 나눔이므로 선택·수정 단추가 없다.
 * 작업 목록 화면도 같은 표 — 작업명 오른쪽 [▾ 세부작업] 으로 펼친다, 기본 접힘 (팀장님 2026-12-09).
 */
import type { JobRow } from '@/apis/neotms.types'
import ui from '@/shared/ui/ui.module.css'
import { formatMoney } from '@/shared/utils/money'
import { centsToText, faceSupply, realSupply, subtaskDiff, subtaskTotals, toCents, visibleSubtasks } from './imc'
import { isMiceSubtaskList } from '@/features/mice/miceCalc'
import { MiceSubtaskTable } from '@/features/mice/MiceSubtaskTable'

interface Props {
  job: Pick<JobRow, 'id' | 'jobSubtasks'> & Partial<Pick<JobRow, 'jobPriceKsum' | 'jobPriceVat'>>
  /** 표 앞의 빈 칸 수 (바깥 표의 선택·번호 열 자리). */
  lead: number
  /** 표가 차지할 바깥 표의 열 수. */
  span: number
}

/** 합계 줄의 '합계' 칸 — 대분류·소분류 두 열을 덮는다. */
const LABEL_COLS = 2

const money = (c: bigint | null) => (c === null ? '-' : formatMoney(centsToText(c)))
const neg = (c: bigint | null) => (c !== null && c < 0n ? { color: '#d93025' } : undefined)

export function SubtaskTableRow({ job, lead, span }: Props) {
  const rows = visibleSubtasks(job.jobSubtasks)
  if (rows.length === 0) return null
  if (isMiceSubtaskList(rows)) return <MiceSubtaskTable job={job} lead={lead} span={span} />
  const t = subtaskTotals(rows)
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
              <th style={{ textAlign: 'right' }}>액면 예산</th>
              <th style={{ textAlign: 'right' }}>실 예산</th>
              <th style={{ textAlign: 'right' }}>차액</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const d = subtaskDiff(r)
              return (
                <tr key={`${job.id}-sub-${String(i)}`}>
                  <td>{r.major || <span className={ui.cellMuted}>-</span>}</td>
                  <td>{r.minor || <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ textAlign: 'right' }}>
                    {money(faceSupply(r))}
                    {r.faceVatIncl && toCents(r.face) !== null ? <span className={ui.hint}> (포함가 {money(toCents(r.face))})</span> : null}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {money(realSupply(r))}
                    {r.realVatIncl && toCents(r.real) !== null ? <span className={ui.hint}> (포함가 {money(toCents(r.real))})</span> : null}
                  </td>
                  <td style={{ textAlign: 'right', ...neg(d) }}>{money(d)}</td>
                </tr>
              )
            })}
            {rows.length > 1 ? (
              <tr style={{ fontWeight: 600 }}>
                <td colSpan={LABEL_COLS}>합계</td>
                <td style={{ textAlign: 'right' }}>{money(t.face)}</td>
                <td style={{ textAlign: 'right' }}>{money(t.real)}</td>
                <td style={{ textAlign: 'right', ...neg(t.diff) }}>{money(t.diff)}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </td>
    </tr>
  )
}

