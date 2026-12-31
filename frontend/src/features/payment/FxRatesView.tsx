/**
 * 결제 > 환율 설정 (팀장님 2026-12-31, db/006) — 경영지원부·시스템관리자.
 *
 * 지정한 환율은 [해제]할 때까지 원화 환산 전부(작업·PO 미환전 외화, [원화로 환산], 통계·대시보드·정산 확인)에 쓰인다.
 * 해제하면 은행 고시(수출입은행)로 돌아간다. 이미 원화로 환산한 금액은 바뀌지 않는다. 엔화는 100엔당으로 친다.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { releaseFxManual, setFxManual, useFxManual, type FxManualRow } from '@/apis/fxManual.api'
import { askConfirm } from '@/shared/ui/dialogs'
import { ErrorNotice, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import { toPerOne, toShown, unitOf } from './fxRateInput'

const unitLabel = (code: string): string => `${unitOf(code)} ${code}`
const dayOf = (value: string | null): string => value?.slice(0, 10) ?? ''

export function FxRatesView() {
  const qc = useQueryClient()
  const query = useFxManual()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const rows = query.data?.items ?? []

  /** 환율이 바뀌면 원화 금액이 보이는 모든 화면이 달라진다 — 전부 다시 읽는다. */
  const run = async (code: string, work: () => Promise<unknown>, done: string) => {
    setBusy(code)
    setError(null)
    setNotice(null)
    try {
      await work()
      setDrafts((d) => ({ ...d, [code]: '' }))
      await qc.invalidateQueries()
      setNotice(done)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }

  const onSet = async (r: FxManualRow) => {
    const code = r.currencyCode
    const perOne = toPerOne(code, drafts[code] ?? '')
    if (perOne === null) {
      setError('환율을 0 보다 큰 숫자로 입력해 주세요 (1 단위당 소수 여섯 자리까지).')
      return
    }
    const ok = await askConfirm({
      title: '환율 지정',
      message: `${unitLabel(code)} = ${toShown(code, perOne)} 원으로 지정할까요?`,
      detail: `${unitOf(code) === 100 ? `1 ${code} = ${toShown('', perOne)} 원. ` : ''}은행 고시 ${r.bankRate ? `${toShown(code, r.bankRate)} 원` : '없음'}. 해제할 때까지 회사 전체의 원화 환산에 적용됩니다.`,
      confirmLabel: '지정',
    })
    if (ok) await run(code, () => setFxManual(code, perOne), `${code} 환율을 지정했습니다.`)
  }

  const onRelease = async (r: FxManualRow) => {
    const code = r.currencyCode
    const ok = await askConfirm({
      title: '지정 환율 해제',
      message: `${code} 지정 환율을 해제할까요?`,
      detail: r.bankRate ? `은행 고시 ${unitLabel(code)} = ${toShown(code, r.bankRate)} 원이 적용됩니다.` : '은행 고시가 없어 원화 환산이 저장된 값으로 돌아갑니다.',
      confirmLabel: '해제',
      tone: 'danger',
    })
    if (ok) await run(code, () => releaseFxManual(code), `${code} 지정 환율을 해제했습니다.`)
  }

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          지정한 환율은 <b>해제할 때까지</b> 원화 환산 전부에 쓰입니다. 해제하면 은행 고시(수출입은행)로 돌아갑니다. 이미 원화로 환산한 금액은 바뀌지 않습니다. 엔화는 <b>100엔당</b>으로 입력합니다.
        </p>
      </div>
      <ErrorNotice error={error} onDone={() => setError(null)} />
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
      <ErrorNotice sticky error={query.error} />

      <div className={ui.card}>
        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>통화</th>
                <th style={{ textAlign: 'right' }}>은행 고시 (원)</th>
                <th style={{ textAlign: 'right' }}>지정 환율 (원)</th>
                <th style={{ textAlign: 'right' }}>적용 중 (원)</th>
                <th>지정한 사람·일시</th>
                <th>새 환율 (원)</th>
              </tr>
            </thead>
            <tbody>
              <TableState colSpan={6} isLoading={query.isLoading} error={null} isEmpty={!query.error && rows.length === 0} emptyText="통화가 없습니다." />
              {rows.map((r) => (
                <tr key={r.currencyCode}>
                  <td>
                    <b>{unitLabel(r.currencyCode)}</b>
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} title={dayOf(r.bankDate)}>
                    {toShown(r.currencyCode, r.bankRate) || <span className={ui.cellMuted}>-</span>}
                  </td>
                  <td style={{ textAlign: 'right' }}>{toShown(r.currencyCode, r.manualRate) || <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ textAlign: 'right' }}>
                    <b>{toShown(r.currencyCode, r.manualRate ?? r.bankRate) || '-'}</b>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.manualRate ? `${r.setBy ?? ''} ${r.setAt ?? ''}` : <span className={ui.cellMuted}>은행 고시 적용</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <NumberInput
                      className={ui.input}
                      style={{ width: 130, textAlign: 'right' }}
                      aria-label={`${r.currencyCode} 새 환율`}
                      value={drafts[r.currencyCode] ?? ''}
                      onValueChange={(v) => setDrafts((d) => ({ ...d, [r.currencyCode]: v }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) void onSet(r)
                      }}
                    />{' '}
                    <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy !== null || !(drafts[r.currencyCode] ?? '')} onClick={() => void onSet(r)}>
                      {busy === r.currencyCode ? '저장 중…' : '지정'}
                    </button>{' '}
                    {r.manualRate ? (
                      <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} disabled={busy !== null} onClick={() => void onRelease(r)}>
                        해제
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
