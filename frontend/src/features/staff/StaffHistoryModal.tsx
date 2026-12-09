/**
 * 사용자 정보 수정 기록 (팀장님 2026-12-09, db/038) — 사용자 관리 [수정]·[권한 변경] 으로 바뀐 값.
 */
import { useQuery } from '@tanstack/react-query'
import { neotmsApi } from '@/apis/neotms.client'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

interface StaffHistoryItem {
  changedAt: string
  changedBy: string | null
  changedByName: string | null
  field: string
  oldValue: string | null
  newValue: string | null
}

export function StaffHistoryModal(props: { staffId: string; title: string; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['neotms', 'staff', props.staffId, 'history'],
    queryFn: ({ signal }) => neotmsApi<{ items: StaffHistoryItem[] }>(`/api/v0/admin/staff/${encodeURIComponent(props.staffId)}/history`, { signal }),
    staleTime: 0,
  })
  const rows = q.data?.items ?? []
  return (
    <Modal
      title={`수정 기록 — ${props.title}`}
      onClose={props.onClose}
      width={680}
      footer={
        <button type="button" className={ui.btn} onClick={props.onClose}>
          닫기
        </button>
      }
    >
      <ErrorNotice error={q.error} sticky />
      {q.isLoading ? <p className={ui.hint}>기록을 불러오는 중…</p> : null}
      {!q.isLoading && !q.error && rows.length === 0 ? <p className={ui.hint}>아직 기록이 없습니다.</p> : null}
      {rows.length > 0 ? (
        <div style={{ maxHeight: 460, overflow: 'auto' }}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th style={{ width: 128 }}>언제</th>
                <th style={{ width: 96 }}>누가</th>
                <th style={{ width: 80 }}>항목</th>
                <th>이전 값</th>
                <th>바꾼 값</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.changedAt}-${String(i)}`}>
                  <td>{r.changedAt}</td>
                  <td title={r.changedBy ?? ''}>{r.changedByName ?? r.changedBy ?? '-'}</td>
                  <td>{r.field}</td>
                  <td style={{ color: '#8a94a3', textDecoration: r.oldValue ? 'line-through' : undefined }}>{r.oldValue ?? '(빈칸)'}</td>
                  <td style={{ fontWeight: 600 }}>{r.newValue ?? '(빈칸)'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className={ui.hint} style={{ marginTop: 8 }}>
        사용자 관리의 [수정]·[권한 변경]으로 바뀐 값이 남습니다 (2026-12-09 부터). 최근 것이 위에 있습니다.
      </p>
    </Modal>
  )
}
