import { useState } from 'react'
import type { PurchaseOrderRow } from '@/apis/neotms.types'
import { useCodeText } from '@/apis/queries/neotms.query'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { formatDate } from '@/shared/utils/format'
import ui from '@/shared/ui/ui.module.css'
import { sameTranslator } from './requestMailTemplate'

/**
 * 의뢰메일 PO 고르기 (팀장님 2026-12-01) — 프로젝트 상세의 [의뢰메일] 을 PO 를 고르지 않고 눌렀거나,
 * 번역가가 다른 PO 를 섞어 골랐을 때 뜬다. 하나 또는 여럿을 고르되, 여럿이면 번역가가 같아야 한다.
 */

export function PoRequestPickModal(props: {
  pos: readonly PurchaseOrderRow[]
  initial: readonly string[]
  /** 열면서 보여 줄 안내 — 번역가가 달라 되돌아왔을 때. */
  message?: string | null
  onClose: () => void
  onConfirm: (picked: PurchaseOrderRow[]) => void
}) {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(props.initial))
  const [error, setError] = useState<string | null>(props.message ?? null)
  /* 업무·언어 두 칸이 코드값이다. 메일에 나갈 PO 를 고르는 표이므로 더욱 읽혀야 한다. */
  const names = useCodeText()
  const picked = props.pos.filter((p) => ids.has(p.id))

  const flip = (id: string) =>
    setIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const confirm = () => {
    if (picked.length === 0) return setError('PO 를 하나 이상 골라 주세요.')
    if (!sameTranslator(picked)) return setError('번역가가 다른 PO 가 섞여 있습니다. 한 번역가의 PO 만 골라 주세요.')
    props.onConfirm(picked)
  }

  return (
    <Modal
      title="의뢰메일 — PO 선택"
      onClose={props.onClose}
      width={760}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={props.onClose}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={confirm} disabled={picked.length === 0}>
            확정 ({picked.length}건)
          </button>
        </>
      }
    >
      {error ? <ErrorNotice error={new Error(error)} /> : null}
      <p className={ui.hint}>하나 또는 여러 PO 를 고르세요. 여러 개면 번역가가 같아야 한 통으로 보낼 수 있습니다.</p>
      <div className={ui.tableWrap}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th />
              <th>PO코드</th>
              <th>작업</th>
              <th>번역가</th>
              <th>업무</th>
              <th>언어</th>
              <th>마감일</th>
              <th>상태</th>
            </tr>
          </thead>
          <tbody>
            {props.pos.map((po) => (
              <tr key={po.id} onClick={() => flip(po.id)} style={{ cursor: 'pointer' }}>
                <td>
                  <input type="checkbox" checked={ids.has(po.id)} onChange={() => flip(po.id)} onClick={(e) => e.stopPropagation()} aria-label={`${po.poCode} 고르기`} />
                </td>
                <td>{po.poCode}</td>
                <td>{po.jobName || po.jobCode || '-'}</td>
                <td>{po.poTranName || '-'}</td>
                <td>{names.name(po.poWorkCode) || '-'}</td>
                <td>{names.pair(po.poSlang, po.poElang, { missing: '?' }) || '-'}</td>
                <td>{po.poEday ? `${formatDate(po.poEday)}${po.poEdayTime ? ` ${po.poEdayTime.slice(0, 5)}` : ''}` : '-'}</td>
                <td>{po.poApproved ? '승인' : '미승인'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
