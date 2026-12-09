/**
 * IMC 시트 셀 수정 기록 보기 (팀장님 2026-12-09, db/036) — PM 시트 CellHistoryModal 과 같은 모양.
 * 칸을 우클릭해 [수정 기록 보기] 를 누를 때만 그 칸 것을 읽는다.
 */
import { useImcCellHistory } from '@/apis/imcSheet.api'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

export function ImcCellHistoryModal(props: { projectId: string; sheet: 'project' | 'estimate'; cellKey: string; title: string; onClose: () => void }) {
  const q = useImcCellHistory(props.projectId, props.sheet, props.cellKey)
  const rows = q.data?.items ?? []
  return (
    <Modal
      title={`수정 기록 — ${props.title}`}
      onClose={props.onClose}
      width={640}
      footer={
        <button type="button" className={ui.btn} onClick={props.onClose}>
          닫기
        </button>
      }
    >
      <ErrorNotice error={q.error} sticky />
      {q.isLoading ? <p className={ui.hint}>기록을 불러오는 중…</p> : null}
      {!q.isLoading && !q.error && rows.length === 0 ? <p className={ui.hint}>아직 기록이 없습니다. 기록은 2026-12-09 이후 바뀐 값부터 남습니다.</p> : null}
      {rows.length > 0 ? (
        <div style={{ maxHeight: 420, overflow: 'auto' }}>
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
        시트에서 바꾼 값만 남습니다 (서식은 남지 않음, PO 창에서 고친 값은 PO 기록에). 최근 것이 위에 있습니다.
      </p>
    </Modal>
  )
}
