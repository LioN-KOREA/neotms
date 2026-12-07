/**
 * 프로젝트 상세 › '청구 및 정산' 란 (팀장님 2026-12-07) — PO 란 아래. 이 프로젝트의 청구 요청 표.
 *   청구요청일 / 발행요청일 / 상태 / 청구방식 / 청구요청액(공급가, 일부면 전체 매출도) / 요청자 / 메모([보기]) / 처리내용 / 관리
 *   관리([발행 완료]·[반려]) 열은 경영지원부·시스템관리자에게만 보인다.
 */
import { useState } from 'react'
import type { BillingRequest } from '@/apis/billing.api'
import { ActDialog, MemoButton, RequestAmount, RowButtons, type Act } from '@/features/payment/BillingRequestParts'
import { SuccessNotice } from '@/shared/ui/Feedback'
import { StatusChip } from '@/shared/ui/StatusChip'
import ui from '@/shared/ui/ui.module.css'
import { resultText } from './billingRequestMath'

export function ProjectBillingRequests(props: { requests: BillingRequest[]; salesTotal: string | null | undefined; canProcess: boolean; loading: boolean }) {
  const [act, setAct] = useState<Act | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { requests, canProcess } = props
  const cols = canProcess ? 9 : 8
  return (
    <div className={ui.card}>
      <div className={ui.cardHeader}>
        <span>청구 및 정산 {requests.length}건</span>
      </div>
      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>청구요청일</th>
              <th>발행요청일</th>
              <th>상태</th>
              <th>청구방식</th>
              <th style={{ textAlign: 'right' }}>청구요청액</th>
              <th>요청자</th>
              <th>메모</th>
              <th>처리내용</th>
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
            ) : requests.length === 0 ? (
              <tr>
                <td colSpan={cols} className={ui.cellMuted}>
                  청구 요청이 없습니다. 상단의 [청구] 로 요청할 수 있습니다.
                </td>
              </tr>
            ) : (
              requests.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.requestedAt}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.dueDay || <span className={ui.cellMuted}>-</span>}</td>
                  <td>
                    <StatusChip value={r.state} />
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.method}</td>
                  <td style={{ textAlign: 'right' }}>
                    <RequestAmount row={r} salesTotal={props.salesTotal} />
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.requestedName}</td>
                  <td>
                    <MemoButton memo={r.memo} />
                  </td>
                  <td style={{ maxWidth: 260 }}>
                    {resultText(r)}
                    {r.note ? <div className={ui.hint}>{r.note}</div> : null}
                  </td>
                  {canProcess ? (
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <RowButtons row={r} onAct={setAct} />
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {act ? <ActDialog act={act} onClose={() => setAct(null)} onDone={setNotice} /> : null}
    </div>
  )
}
