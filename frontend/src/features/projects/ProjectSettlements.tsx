/**
 * 프로젝트 상세 › '정산 확인' 란 (팀장님 2026-12-07) — 청구 확인 아래, 프로젝트 매니저에게는 숨김(상세창에서).
 *   정산일 / 정산방식 / 정산액(일부면 전체 매출도) / 상태(일부 정산·전체 정산 — 앞줄부터 누적).
 *   헤더 오른쪽 [+ 정산 확인 추가] → 수정 창 청구·정산 탭의 정산 부분만 담은 창(BillingLinesModal).
 */
import { useState } from 'react'
import { openBillingFile } from '@/apis/billing.api'
import { AmountWithTotal } from '@/features/payment/BillingRequestParts'
import { SETTLE_LABELS } from '@/features/pmsheet/settle'
import { StatusChip } from '@/shared/ui/StatusChip'
import ui from '@/shared/ui/ui.module.css'
import { BillingLinesModal } from './BillingLinesModal'
import { dueOfBilling, lineStates, savedAmount } from './billingDraft'
import { AddButton, Muted, type CardProps } from './ProjectBillingRequests'

export function ProjectSettlements(props: CardProps) {
  const [adding, setAdding] = useState(false)
  const { billing } = props
  const lines = (billing?.lines ?? []).filter((l) => l.kind === 'settle')
  const due = billing ? dueOfBilling(billing) : 0
  const states = lineStates(lines, due)
  return (
    <div className={ui.card}>
      <div className={ui.cardHeader} style={{ display: 'flex', alignItems: 'center' }}>
        <span>정산 확인 {lines.length}건</span>
        {props.canAdd ? <AddButton word="정산" onClick={() => setAdding(true)} /> : null}
      </div>
      <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>정산일</th>
              <th>정산방식</th>
              <th style={{ textAlign: 'right' }}>정산액</th>
              <th>상태</th>
            </tr>
          </thead>
          <tbody>
            {props.loading ? (
              <tr>
                <td colSpan={4} className={ui.cellMuted}>
                  불러오는 중…
                </td>
              </tr>
            ) : lines.length === 0 ? (
              <tr>
                <td colSpan={4} className={ui.cellMuted}>
                  정산 내역이 없습니다.
                </td>
              </tr>
            ) : (
              lines.map((l, i) => (
                <tr key={i}>
                  <td style={{ whiteSpace: 'nowrap' }}>{l.day || <Muted />}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {(SETTLE_LABELS as Record<string, string>)[l.method] ?? l.method}
                    {/* 카드결제 견적서·영수증 (db/030) — 누르면 새 탭 */}
                    {(l.files ?? []).map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        className={ui.btnLink}
                        style={{ marginLeft: 6, fontSize: 12 }}
                        title={`${f.name} 보기`}
                        onClick={() => void openBillingFile(props.projectId, f.key).catch(() => undefined)}
                      >
                        📎
                      </button>
                    ))}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <AmountWithTotal amount={savedAmount(l, due)} total={billing?.salesTotal} />
                  </td>
                  <td>
                    <StatusChip value={`${states[i] ?? '일부'} 정산`} />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {adding ? <BillingLinesModal projectId={props.projectId} kind="settle" onClose={() => setAdding(false)} /> : null}
    </div>
  )
}
