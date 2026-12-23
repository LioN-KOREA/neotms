import { useState } from 'react'
import { DateField } from '@/shared/ui/DateField'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

/** 일괄 완료의 인계일 범위 (팀장님 2026-12-23). */
export function BulkDoneModal({ onClose, onConfirm }: { onClose: () => void; onConfirm: (from: string, to: string) => void }) {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const problem = !from || !to ? '시작일과 끝일을 모두 넣어 주세요.' : from > to ? '시작일이 끝일보다 늦습니다.' : ''
  return (
    <Modal
      title="일괄 완료"
      width={440}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={onClose}>
            취소
          </button>
          <button type="button" className={ui.btn} disabled={!!problem} onClick={() => onConfirm(from, to)}>
            확인
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>인계일이 아래 범위에 있는 행의 진행 상태를 ‘납품 완료’ 로 바꿉니다.</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <DateField id="bulk-done-from" label="인계일 부터" noLabel noButtons value={from} onChange={setFrom} />
        <span>~</span>
        <DateField id="bulk-done-to" label="인계일 까지" noLabel noButtons value={to} onChange={setTo} />
      </div>
      {from && to && problem ? <p style={{ color: '#c5221f' }}>{problem}</p> : null}
    </Modal>
  )
}
