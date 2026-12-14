/**
 * 대시보드(IMC) 수정 기록 (팀장님 2026-12-09, db/037) — 한 칸의 기록, 또는 칸을 정하지 않으면 팀 전체의 최근 수정.
 * 같은 팀 사람이 고친 것을 보는 곳이다.
 */
import { useImcDashHistory } from '@/apis/imcDashboard.api'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

export function ImcDashHistoryModal(props: { team: string; cellKey: string; title: string; onClose: () => void; apiBase?: string; teamLabel?: string }) {
  const q = useImcDashHistory(props.team, props.cellKey, props.apiBase)
  const rows = q.data?.items ?? []
  const all = !props.cellKey
  return (
    <Modal
      title={all ? `최근 수정 — ${props.teamLabel ?? props.team}` : `수정 기록 — ${props.title}`}
      onClose={props.onClose}
      width={all ? 760 : 640}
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
                <th>이전 값</th>
                <th>바꾼 값</th>
                <th style={{ width: 56 }}>칸</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.changedAt}-${String(i)}`}>
                  <td>{r.changedAt}</td>
                  <td title={r.changedBy ?? ''}>{r.changedByName ?? r.changedBy ?? '-'}</td>
                  <td style={{ color: '#8a94a3', textDecoration: r.oldValue ? 'line-through' : undefined, whiteSpace: 'pre-wrap' }}>{r.oldValue ?? '(빈칸)'}</td>
                  <td style={{ fontWeight: 600, whiteSpace: 'pre-wrap' }}>{r.newValue ?? '(빈칸)'}</td>
                  <td title="바뀔 때의 칸 주소">{r.addr ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className={ui.hint} style={{ marginTop: 8 }}>
        시트에서 바꾼 값만 남습니다 (서식은 남지 않음). 최근 것이 위에 있습니다.
      </p>
    </Modal>
  )
}
