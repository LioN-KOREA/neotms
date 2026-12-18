/**
 * [청구] 일괄 — 프로젝트 청구 화면에서 여러 프로젝트를 골라 청구 줄(실제 발행·청구한 것)을 한 번에 적는다 (팀장님 2026-12-17).
 *
 * 위쪽 일괄 입력란: 청구 유형·발행일·청구액(비우면 남은 금액). 접어 둔 '프로젝트별' 칸을 펴면 프로젝트마다 청구액·발행일을 따로 고친다.
 * [확인] 을 누르면 프로젝트마다 청구·정산 탭의 청구 줄(project_billing, kind=bill)이 하나씩 늘어난다 — 저장은 프로젝트 단위라
 * 한 프로젝트가 실패해도 나머지는 그대로 저장되고, 실패한 것만 남는다.
 * 금액은 공급가. 남은 금액(청구할 금액 − 이미 적은 청구)을 넘으면 남은 금액까지만.
 */
import { useState } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { billingKeys, fetchProjectBilling, saveProjectBilling, type BillingLine } from '@/apis/billing.api'
import { fetchProject } from '@/apis/neotms.api'
import { neotmsKeys } from '@/apis/queries/neotms.keys'
import { BILL_METHODS } from '@/features/pmsheet/settle'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice, InfoNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import { confirmLines, dueOfBilling, savedSum } from './billingDraft'

const won = (n: number) => `${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}원`
const round2 = (n: number) => Math.round(n * 100) / 100

interface Edit {
  amount?: string
  day?: string
}

export function BulkBillModal({ projectIds, onClose, onDone }: { projectIds: string[]; onClose: () => void; onDone?: (message: string) => void }) {
  const qc = useQueryClient()
  const billings = useQueries({ queries: projectIds.map((id) => ({ queryKey: billingKeys.project(id), queryFn: ({ signal }: { signal?: AbortSignal }) => fetchProjectBilling(id, signal) })) })
  const projects = useQueries({ queries: projectIds.map((id) => ({ queryKey: neotmsKeys.project(id), queryFn: ({ signal }: { signal?: AbortSignal }) => fetchProject(id, signal) })) })
  const loading = [...billings, ...projects].some((q) => q.isLoading)

  const [method, setMethod] = useState('')
  const [day, setDay] = useState('')
  const [batchAmount, setBatchAmount] = useState('')
  const [open, setOpen] = useState(false)
  const [edits, setEdits] = useState<Record<string, Edit>>({})
  const [done, setDone] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const rows = projectIds.map((id, i) => {
    const b = billings[i]?.data
    const p = projects[i]?.data
    const due = b ? dueOfBilling(b) : 0
    const saved = b ? b.lines.filter((l) => l.kind === 'bill') : []
    const left = Math.max(0, round2(due - savedSum(saved, due)))
    const typed = edits[id]?.amount ?? batchAmount
    const wanted = typed === '' ? left : Number(typed.replace(/,/g, '')) || 0
    const amount = Math.min(wanted, left)
    return { id, b, p, due, left, amount, day: edits[id]?.day ?? day, over: wanted > left + 0.001 }
  })
  const pending = rows.filter((r) => !done.has(r.id))
  const ok = !loading && !!method && pending.length > 0 && pending.every((r) => r.amount > 0)

  const save = async () => {
    if (!ok) return
    setSaving(true)
    setError(null)
    const failures: string[] = []
    const finished = new Set(done)
    for (const r of pending) {
      if (!r.b) continue
      const made = confirmLines(r.b.lines, 'bill', { lines: [{ method, day: r.day, amount: String(r.amount) }] }, r.due)
      if ('error' in made) {
        failures.push(`${r.p?.prjCode ?? r.id}: ${made.error}`)
        continue
      }
      try {
        await saveProjectBilling(r.id, made as BillingLine[])
        finished.add(r.id)
      } catch (e) {
        failures.push(`${r.p?.prjCode ?? r.id}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    setDone(finished)
    setSaving(false)
    for (const key of [['billing'], neotmsKeys.projects, neotmsKeys.jobs, neotmsKeys.dashboards, neotmsKeys.workspace]) void qc.invalidateQueries({ queryKey: key })
    const okCount = finished.size - done.size
    if (failures.length === 0) {
      onDone?.(`청구 ${okCount}건을 적었습니다.`)
      onClose()
    } else {
      setError(`${okCount}건 적었습니다. 아래는 확인이 필요합니다.\n${failures.join('\n')}`)
    }
  }

  return (
    <Modal
      title={`청구 — ${projectIds.length}개 프로젝트`}
      onClose={onClose}
      width={760}
      isDirty={!saving && (!!method || !!day || !!batchAmount || Object.keys(edits).length > 0)}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void save()} disabled={!ok || saving}>
            {saving ? '저장 중…' : `확인 (${pending.length}건)`}
          </button>
          <button type="button" className={ui.btn} onClick={onClose} disabled={saving}>
            닫기
          </button>
        </>
      }
    >
      {loading ? (
        <p className={ui.hint}>금액을 읽는 중…</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <InfoNotice>청구액을 비워 두면 각 프로젝트의 남은 청구 금액(공급가)으로 적습니다.</InfoNotice>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, alignItems: 'start' }}>
            <div className={ui.field}>
              <label className={`${ui.label} ${ui.required}`} htmlFor="bb-method">
                청구 유형
              </label>
              <select id="bb-method" className={ui.select} value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="">선택</option>
                {BILL_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <DateField id="bb-day" label="발행일" value={day} onChange={setDay} />
            <div className={ui.field}>
              <label className={ui.label} htmlFor="bb-amount">
                청구액 (공급가, 비우면 남은 금액)
              </label>
              <NumberInput id="bb-amount" value={batchAmount} onValueChange={setBatchAmount} />
            </div>
          </div>

          <div>
            <button type="button" className={ui.btnLink} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? '▼' : '▶'} 프로젝트별 청구액·발행일 ({rows.length}개)
            </button>
            {open ? (
              <table className={ui.table} style={{ marginTop: 6 }}>
                <thead>
                  <tr>
                    <th>프로젝트</th>
                    <th>고객사</th>
                    <th>남은 청구 금액</th>
                    <th>청구액(공급가)</th>
                    <th>발행일</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} style={done.has(r.id) ? { opacity: 0.5 } : undefined}>
                      <td className={ui.cellMono}>{r.p?.prjCode ?? '-'}</td>
                      <td>{r.p?.cusCodeName ?? '-'}</td>
                      <td>{won(r.left)}</td>
                      <td>
                        <NumberInput
                          value={edits[r.id]?.amount ?? (batchAmount === '' ? '' : String(r.amount))}
                          placeholder={batchAmount === '' ? r.left.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : undefined}
                          disabled={done.has(r.id)}
                          onValueChange={(v) => setEdits((prev) => ({ ...prev, [r.id]: { ...prev[r.id], amount: v } }))}
                        />
                        {r.over ? <span className={ui.hint}> 남은 금액까지만</span> : null}
                      </td>
                      <td>
                        <DateField id={`bb-day-${r.id}`} label="" value={edits[r.id]?.day ?? day} onChange={(v) => setEdits((prev) => ({ ...prev, [r.id]: { ...prev[r.id], day: v } }))} disabled={done.has(r.id)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {pending.some((r) => r.amount <= 0) ? <span className={ui.hint}>남은 청구 금액이 없는 프로젝트가 있습니다 — 청구액을 확인해 주세요.</span> : null}
          </div>
          {error ? <ErrorNotice error={error} /> : null}
        </div>
      )}
    </Modal>
  )
}
