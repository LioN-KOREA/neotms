/**
 * IMC 작업의 세부작업 등록란 (팀장님 2026-12-07, db/031 job.job_subtasks).
 *
 * 세부작업은 작업을 여러 개 만드는 것이 아니라 **이 작업 한 건의 예산을 나눠 적는 것**이다.
 *   열: 대분류 / 소분류 / 액면 예산(머리 칸 단추로 공급가액 ⇄ 부가세 포함가) / 실 예산 / 차액(액면 − 실, 자동)
 *   위: 액면 예산 합계 · 실 예산 합계 · 작업 매출액 합계 — 오른쪽 토글로 공급가액/부가세 포함 보기.
 * 대분류·소분류는 자유 입력이고, 같은 창에서 쓴 값은 자동완성된다. 금액 칸은 쉼표 숫자 칸.
 */
import { useState } from 'react'
import type { JobSubtask } from '@/apis/neotms.types'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import { formatMoney } from '@/shared/utils/money'
import { centsToText, subtaskDiff, subtaskTotals, withVat } from './imc'

const blank = (faceVatIncl: boolean): JobSubtask => ({ major: '', minor: '', face: '', faceVatIncl, real: '' })

interface Props {
  rows: readonly JobSubtask[]
  onChange: (rows: JobSubtask[]) => void
  /** 이 작업의 매출액(공급가, 센트). 모르면 null. */
  salesSupply: bigint | null
  disabled?: boolean
}

export function SubtaskEditor({ rows, onChange, salesSupply, disabled = false }: Props) {
  /** 위 합계를 부가세 포함으로 볼지 (보기만 — 저장과 무관). */
  const [showVat, setShowVat] = useState(false)
  const faceIncl = rows.length > 0 ? rows.every((r) => r.faceVatIncl) : false
  const list = rows.length > 0 ? rows : [blank(false)]
  const t = subtaskTotals(rows)
  const view = (c: bigint | null) => (c === null ? '-' : formatMoney(centsToText(showVat ? withVat(c) : c)))

  const update = (i: number, patch: Partial<JobSubtask>) => {
    const next = list.map((r, k) => (k === i ? { ...r, ...patch } : r))
    onChange(next)
  }
  const majors = [...new Set(rows.map((r) => r.major.trim()).filter(Boolean))]
  const minors = [...new Set(rows.map((r) => r.minor.trim()).filter(Boolean))]

  return (
    <div className={ui.fieldWide}>
      <div className={ui.inclLabelRow} style={{ flexWrap: 'wrap', gap: 12 }}>
        <span className={ui.label}>세부작업</span>
        <span className={ui.hint}>
          액면 예산 합계 <b>{view(t.face)}</b> · 실 예산 합계 <b>{view(t.real)}</b> · 작업 매출액 합계 <b>{view(salesSupply)}</b>
        </span>
        <span className={ui.jobTabs} role="group" aria-label="합계 보기 기준" style={{ marginLeft: 'auto' }}>
          {[false, true].map((v) => (
            <button key={String(v)} type="button" className={`${ui.jobTab} ${showVat === v ? ui.jobTabOn : ''}`} aria-pressed={showVat === v} onClick={() => setShowVat(v)}>
              {v ? '부가세 포함' : '공급가액'}
            </button>
          ))}
        </span>
      </div>
      <datalist id="imc-sub-major">
        {majors.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <datalist id="imc-sub-minor">
        {minors.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <div className={ui.tableWrap}>
        <table className={ui.table} style={{ tableLayout: 'fixed' }}>
          <colgroup>
            <col style={{ width: '20%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '17%' }} />
            <col style={{ width: '17%' }} />
            <col style={{ width: 36 }} />
          </colgroup>
          <thead>
            <tr>
              <th>대분류</th>
              <th>소분류</th>
              <th>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  액면 예산
                  <button
                    type="button"
                    className={`${ui.vatBasisBtn} ${faceIncl ? ui.vatIncl : ui.vatSupply}`}
                    aria-pressed={faceIncl}
                    title={`지금: ${faceIncl ? '부가세 포함가로 입력 — 차액·합계는 공급가로 바꿔 계산합니다' : '공급가액으로 입력'} · 누르면 바뀝니다`}
                    disabled={disabled}
                    onClick={() => onChange(list.map((r) => ({ ...r, faceVatIncl: !faceIncl })))}
                  >
                    <span className={ui.vatBasisIcon}>⇄</span>
                    {faceIncl ? '부가세 포함' : '공급가'}
                  </button>
                </span>
              </th>
              <th style={{ textAlign: 'right' }}>실 예산</th>
              <th style={{ textAlign: 'right' }}>차액</th>
              <th aria-label="줄 빼기" />
            </tr>
          </thead>
          <tbody>
            {list.map((r, i) => {
              const diff = subtaskDiff(r)
              return (
                <tr key={i}>
                  <td>
                    <input className={ui.input} list="imc-sub-major" value={r.major} disabled={disabled} aria-label={`${i + 1}행 대분류`} onChange={(e) => update(i, { major: e.target.value })} />
                  </td>
                  <td>
                    <input className={ui.input} list="imc-sub-minor" value={r.minor} disabled={disabled} aria-label={`${i + 1}행 소분류`} onChange={(e) => update(i, { minor: e.target.value })} />
                  </td>
                  <td>
                    <NumberInput value={r.face ?? ''} disabled={disabled} aria-label={`${i + 1}행 액면 예산`} onValueChange={(v) => update(i, { face: v })} />
                  </td>
                  <td>
                    <NumberInput value={r.real ?? ''} disabled={disabled} aria-label={`${i + 1}행 실 예산`} onValueChange={(v) => update(i, { real: v })} />
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: diff !== null && diff < 0n ? '#d93025' : undefined }}>
                    {diff === null ? <span className={ui.cellMuted}>-</span> : formatMoney(centsToText(diff))}
                  </td>
                  <td>
                    <button
                      type="button"
                      className={ui.btnLink}
                      aria-label={`${i + 1}행 빼기`}
                      disabled={disabled}
                      onClick={() => onChange(list.filter((_, k) => k !== i))}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
        <button type="button" className={ui.btn} disabled={disabled} onClick={() => onChange([...list, blank(faceIncl)])}>
          + 세부작업 추가
        </button>
        <span className={ui.hint}>차액 = 액면 예산(공급가) − 실 예산. 세부작업은 이 작업의 예산 나눔이며 매출액에 더해지지 않습니다.</span>
      </div>
    </div>
  )
}
