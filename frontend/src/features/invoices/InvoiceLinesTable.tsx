/**
 * 인보이스 한 장의 PO 줄 표 (팀장님 2026-12-07, db/029).
 *
 *   PO 번호 / 프로젝트 / 번역가 / PM / PO 금액 / 인보이스 금액 / 차이 / 상태 / 관리
 *   * 차이 = 인보이스 금액 − PO 금액. 다르면 주황 글씨로 경고만 (확인은 막지 않는다 — 팀장님 2026-12-07).
 *   * 관리 (작성 중인 내 인보이스): 내 PO 는 [확인], 다른 PM 의 PO 는 [확인]·[확인요청]. 확인된 줄은 [확인 취소]. ✕ 는 줄 빼기.
 *     확인요청을 받은 사람: 자기에게 온 줄에 [확인].
 *   * 인보이스 금액은 눌러서 고칠 수 있다 (작성 중일 때, 올린 사람).
 */
import type { InvoiceAction, InvoiceLine, InvoiceSubmission } from '@/apis/invoiceSubmission.api'
import { StatusChip } from '@/shared/ui/StatusChip'
import { askConfirm, askText } from '@/shared/ui/dialogs'
import ui from '@/shared/ui/ui.module.css'
import { formatAmount, lineDiff } from './invoiceView'

interface Props {
  sub: InvoiceSubmission
  /** 내 staffId. */
  me: string | undefined
  /** owner = 올린 사람 화면, requested = 확인요청 받은 사람, finance = 경영지원부 (읽기만). */
  mode: 'owner' | 'requested' | 'finance'
  pending: boolean
  onAct: (input: InvoiceAction) => void
}

export function InvoiceLinesTable({ sub, me, mode, pending, onAct }: Props) {
  const draft = sub.state === '작성중'
  const owner = mode === 'owner' && sub.submittedBy === me && draft
  const editAmount = async (l: InvoiceLine) => {
    const text = await askText({
      title: '인보이스 금액',
      message: `${l.poCode} 의 인보이스 금액을 적어 주세요. 비우면 '모름'.`,
      initial: l.amount ?? '',
      confirmLabel: '저장',
    })
    if (text === null) return
    const clean = text.replace(/,/g, '').trim()
    if (clean !== '' && !/^-?\d+(\.\d{1,3})?$/.test(clean)) return
    onAct({ action: 'updateLine', lineId: l.id, amount: clean === '' ? null : clean })
  }
  const remove = async (l: InvoiceLine) => {
    const ok = await askConfirm({ message: `${l.poCode} 줄을 이 인보이스에서 뺄까요?`, confirmLabel: '빼기', tone: 'danger' })
    if (ok) onAct({ action: 'removeLine', lineId: l.id })
  }
  return (
    <div className={ui.tableWrap}>
      <table className={ui.table}>
        <thead>
          <tr>
            <th>PO 번호</th>
            <th>프로젝트</th>
            <th>번역가</th>
            <th>PM</th>
            <th style={{ textAlign: 'right' }}>PO 금액</th>
            <th style={{ textAlign: 'right' }}>인보이스 금액</th>
            <th style={{ textAlign: 'right' }}>차이</th>
            <th>상태</th>
            <th>관리</th>
          </tr>
        </thead>
        <tbody>
          {sub.lines.length === 0 ? (
            <tr>
              <td colSpan={9} className={ui.cellMuted}>
                PO 가 없습니다. 아래에서 PO 번호로 추가해 주세요.
              </td>
            </tr>
          ) : (
            sub.lines.map((l) => {
              const diff = lineDiff(l)
              const mineLine = l.pmId === me
              const canConfirm = draft && (owner || ((mode === 'requested' || mode === 'owner') && (l.requestedTo === me || mineLine)))
              return (
                <tr key={l.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <b>{l.poCode}</b>
                    {l.rawCode && l.rawCode.toUpperCase() !== l.poCode.toUpperCase() ? (
                      <span className={ui.hint} title="인보이스에 적힌 번호">
                        {' '}
                        ({l.rawCode})
                      </span>
                    ) : null}
                    {l.otherSubmissionId ? (
                      <div className={ui.hint} style={{ color: '#d93025' }} title="같은 PO 가 다른 인보이스에도 들어 있습니다 — 중복 청구가 아닌지 확인해 주세요">
                        다른 인보이스에도 있음
                      </div>
                    ) : null}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{l.prjCode ?? '-'}</td>
                  <td>{l.translatorName ?? '-'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{l.pmName ?? '-'}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatAmount(l.poAmount, l.poCurrency)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {owner ? (
                      <button type="button" className={ui.btnLink} onClick={() => void editAmount(l)} disabled={pending} title="눌러서 고치기">
                        {l.amount === null ? '모름' : formatAmount(l.amount, sub.currency)}
                      </button>
                    ) : l.amount === null ? (
                      <span className={ui.cellMuted}>모름</span>
                    ) : (
                      formatAmount(l.amount, sub.currency)
                    )}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: diff !== null && Math.abs(diff) > 0.005 ? '#EC9820' : undefined }}>
                    {diff === null ? '-' : Math.abs(diff) <= 0.005 ? '같음' : `${diff > 0 ? '+' : ''}${formatAmount(String(diff), null)}`}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }} title={l.confirmState === '확인' && l.confirmedName ? `${l.confirmedName} · ${l.confirmedAt ?? ''}` : l.requestedName ? `${l.requestedName} 님께 요청 · ${l.requestedAt ?? ''}` : undefined}>
                    <StatusChip value={l.confirmState} />
                    {l.confirmState === '확인' && l.confirmedName ? <span className={ui.hint}> {l.confirmedName}</span> : null}
                    {l.confirmState === '확인요청' && l.requestedName ? <span className={ui.hint}> → {l.requestedName}</span> : null}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {!draft ? null : l.confirmState === '확인' ? (
                      canConfirm ? (
                        <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => onAct({ action: 'unconfirm', lineId: l.id })} disabled={pending}>
                          확인 취소
                        </button>
                      ) : null
                    ) : (
                      <span style={{ display: 'inline-flex', gap: 4 }}>
                        {canConfirm ? (
                          <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnPrimary}`} onClick={() => onAct({ action: 'confirm', lineId: l.id })} disabled={pending}>
                            확인
                          </button>
                        ) : null}
                        {owner && !mineLine && l.pmId && l.confirmState !== '확인요청' ? (
                          <button
                            type="button"
                            className={`${ui.btn} ${ui.btnSm}`}
                            onClick={() => onAct({ action: 'request', lineId: l.id })}
                            disabled={pending}
                            title={`${l.pmName ?? '담당 PM'} 님께 확인을 요청합니다`}
                          >
                            확인요청
                          </button>
                        ) : null}
                      </span>
                    )}
                    {owner ? (
                      <button type="button" className={ui.btnLink} style={{ marginLeft: 6 }} onClick={() => void remove(l)} disabled={pending} title="이 줄 빼기">
                        ✕
                      </button>
                    ) : null}
                  </td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </div>
  )
}
