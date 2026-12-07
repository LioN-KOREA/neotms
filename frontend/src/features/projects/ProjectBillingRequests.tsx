/**
 * 프로젝트 상세 › '청구 확인'·'정산 확인' 란 (팀장님 2026-12-07) — PO 란 아래. 둘 다 프로젝트 매니저에게는 숨김(상세창에서).
 *
 * 청구 확인: 청구 요청 + 요청 없이 직접 적은 청구 줄.
 *   청구요청일 / 발행요청일 / 청구방식 / 청구요청액(공급가, 일부면 전체 매출도) / 요청자 / 메모([보기]) / 상태(요청·처리완료·반려) / 관리
 *   * 직접 적은 줄: 청구요청일·요청자·메모 '-', 발행요청일 칸에 청구일, 상태 '처리완료'.
 *   * 관리([발행 완료]·[반려]) 열은 경영지원부·시스템관리자에게만.
 * 정산 확인은 ProjectSettlements.tsx.
 * 헤더 오른쪽 [+ 청구 확인 추가]·[+ 정산 확인 추가] → 수정 창 청구·정산 탭의 그 부분만 담은 창(BillingLinesModal).
 */
import { useState } from 'react'
import type { BillingRequest, ProjectBilling } from '@/apis/billing.api'
import { ActDialog, AmountWithTotal, MemoButton, RequestAmount, RowButtons, type Act } from '@/features/payment/BillingRequestParts'
import { BILL_LABELS } from '@/features/pmsheet/settle'
import { SuccessNotice } from '@/shared/ui/Feedback'
import { StatusChip } from '@/shared/ui/StatusChip'
import ui from '@/shared/ui/ui.module.css'
import { BillingLinesModal } from './BillingLinesModal'
import { dueOfBilling, savedAmount } from './billingDraft'
import { requestStateText } from './billingRequestMath'

export function Muted() {
  return <span className={ui.cellMuted}>-</span>
}
const muted = <Muted />

export interface CardProps {
  projectId: string
  billing: ProjectBilling | undefined
  loading: boolean
  /** [+ … 확인 추가] — 프로젝트를 고칠 수 있는 사람. */
  canAdd: boolean
}

export function AddButton({ word, onClick }: { word: string; onClick: () => void }) {
  return (
    <button type="button" className={`${ui.btn} ${ui.btnSm}`} style={{ marginLeft: 'auto' }} onClick={onClick}>
      + {word} 확인 추가
    </button>
  )
}

export function ProjectBillingRequests(props: CardProps & { canProcess: boolean }) {
  const [act, setAct] = useState<Act | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const { billing, canProcess } = props
  const requests: BillingRequest[] = billing?.requests ?? []
  const direct = (billing?.lines ?? []).filter((l) => l.kind === 'bill' && !l.requestId)
  const due = billing ? dueOfBilling(billing) : 0
  const count = requests.length + direct.length
  const cols = canProcess ? 8 : 7
  return (
    <div className={ui.card}>
      <div className={ui.cardHeader} style={{ display: 'flex', alignItems: 'center' }}>
        <span>청구 확인 {count}건</span>
        {props.canAdd ? <AddButton word="청구" onClick={() => setAdding(true)} /> : null}
      </div>
      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>청구요청일</th>
              <th>발행요청일</th>
              <th>청구방식</th>
              <th style={{ textAlign: 'right' }}>청구요청액</th>
              <th>요청자</th>
              <th>메모</th>
              <th>상태</th>
              {canProcess ? <th>관리</th> : null}
            </tr>
          </thead>
          <tbody>
            {props.loading ? (
              <tr>
                <td colSpan={cols} className={ui.cellMuted}>
                  불러오는 중…
                </td>
              </tr>
            ) : count === 0 ? (
              <tr>
                <td colSpan={cols} className={ui.cellMuted}>
                  청구 내역이 없습니다. 상단의 [청구] 로 요청할 수 있습니다.
                </td>
              </tr>
            ) : (
              <>
                {requests.map((r) => (
                  <tr key={`r${r.id}`}>
                    <td style={{ whiteSpace: 'nowrap' }}>{r.requestedAt}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{r.dueDay || muted}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{r.method}</td>
                    <td style={{ textAlign: 'right' }}>
                      <RequestAmount row={r} salesTotal={billing?.salesTotal} />
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{r.requestedName}</td>
                    <td>
                      <MemoButton memo={r.memo} />
                    </td>
                    <td title={r.state === '반려' && r.rejectReason ? `반려 사유: ${r.rejectReason}` : undefined}>
                      <StatusChip value={requestStateText(r.state)} />
                    </td>
                    {canProcess ? (
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <RowButtons row={r} onAct={setAct} />
                      </td>
                    ) : null}
                  </tr>
                ))}
                {direct.map((l, i) => (
                  <tr key={`d${String(i)}`}>
                    <td>{muted}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{l.day || muted}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{(BILL_LABELS as Record<string, string>)[l.method] ?? l.method}</td>
                    <td style={{ textAlign: 'right' }}>
                      <AmountWithTotal amount={savedAmount(l, due)} total={billing?.salesTotal} />
                    </td>
                    <td>{muted}</td>
                    <td>{muted}</td>
                    <td>
                      <StatusChip value="처리완료" />
                    </td>
                    {canProcess ? <td>{muted}</td> : null}
                  </tr>
                ))}
              </>
            )}
          </tbody>
        </table>
      </div>
      {act ? <ActDialog act={act} onClose={() => setAct(null)} onDone={setNotice} /> : null}
      {adding ? <BillingLinesModal projectId={props.projectId} kind="bill" onClose={() => setAdding(false)} /> : null}
    </div>
  )
}
