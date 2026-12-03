/**
 * 셀 수정 기록 보기 (팀장님 2026-12-02, db/022) — 구글 시트의 '수정 기록 보기' 처럼, 칸을 우클릭해서.
 *
 * 값이 바뀐 것만 보인다(서식은 남기지 않음). 작업·PO 와 이어진 칸은 시트에서 고쳤든 작업·PO 창에서
 * 고쳤든 함께 보인다. 기록은 이 창을 열 때만 읽는다 — 시트를 무겁게 하지 않게.
 */
import { useCellHistory, type CellHistoryEntry } from '@/apis/pmsheet.api'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

const SOURCE_LABEL: Record<CellHistoryEntry['source'], string> = {
  sheet: '시트',
  job: '작업',
  po: 'PO',
}

export function CellHistoryModal(props: { title: string; jobId: string; colKeys: string[]; onClose: () => void }) {
  const q = useCellHistory(props.jobId, props.colKeys)
  const rows = q.data ?? []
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
      {!q.isLoading && !q.error && rows.length === 0 ? (
        <p className={ui.hint}>아직 기록이 없습니다. 기록은 2026-12-02 이후 바뀐 값부터 남습니다.</p>
      ) : null}
      {rows.length > 0 ? (
        <div style={{ maxHeight: 420, overflow: 'auto' }}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th style={{ width: 128 }}>언제</th>
                <th style={{ width: 96 }}>누가</th>
                <th>이전 값</th>
                <th>바꾼 값</th>
                <th style={{ width: 52 }}>어디서</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.changedAt}-${String(i)}`}>
                  <td>{r.changedAt}</td>
                  <td title={r.changedBy ?? ''}>{r.changedByName ?? r.changedBy ?? '-'}</td>
                  <td style={{ color: '#8a94a3', textDecoration: r.oldValue ? 'line-through' : undefined, whiteSpace: 'pre-wrap' }}>
                    {r.oldValue ?? '(빈칸)'}
                  </td>
                  <td style={{ fontWeight: 600, whiteSpace: 'pre-wrap' }}>{r.newValue ?? '(빈칸)'}</td>
                  <td title={r.source === 'sheet' ? '시트에서 고침' : r.source === 'job' ? '작업에 저장된 값 (시트 또는 작업 창)' : 'PO 에 저장된 값 (시트 또는 PO 창)'}>
                    {SOURCE_LABEL[r.source]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className={ui.hint} style={{ marginTop: 8 }}>
        값이 바뀐 것만 남습니다 (글자색·배경 같은 서식은 남지 않음). 최근 것이 위에 있습니다.
      </p>
    </Modal>
  )
}
