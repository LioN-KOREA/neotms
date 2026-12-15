/**
 * 운영관리 > 오류보고 (팀장님 2026-12-15, db/047) — 시스템관리자(오류보고 권한).
 *
 *   * 목록: 순번 / 보낸 시각 / 보낸 사람 / 위치 / 내용 / 캡처 / 처리 — [처리 안 함] [처리됨] [전체].
 *   * 한 줄을 누르면 상세: 캡처(누르면 새 창에서 크게), 내용, 위치(누르면 그 화면으로), 행동 기록(최근 10개 먼저, 더 보기),
 *     오류 글, 브라우저 정보, 처리 체크 + 메모.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useErrorReport, useErrorReports, usePatchErrorReport, type ErrorReportRow, type ErrorReportState } from '@/apis/errorReport.api'
import { ErrorNotice, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { formatDateTimeFull } from '@/shared/utils/format'

const STATES: readonly { value: ErrorReportState; label: string }[] = [
  { value: 'open', label: '처리 안 함' },
  { value: 'done', label: '처리됨' },
  { value: 'all', label: '전체' },
]
const COLS = 7

export function ErrorReportsView() {
  const [state, setState] = useState<ErrorReportState>('open')
  const list = useErrorReports(state)
  const rows = list.data?.items ?? []
  const [openId, setOpenId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          직원들이 머리줄 <b>[오류 보고]</b> 로 보낸 보고입니다. 줄을 누르면 캡처·보내기 직전 행동 기록·오류 글이 보이고, 고친 뒤 <b>처리 완료</b>를 체크합니다.
        </p>
      </div>
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span className={ui.jobTabs} role="group" aria-label="처리 상태">
            {STATES.map((s) => (
              <button key={s.value} type="button" className={`${ui.jobTab} ${state === s.value ? ui.jobTabOn : ''}`} aria-pressed={state === s.value} onClick={() => setState(s.value)}>
                {s.label}
              </button>
            ))}
          </span>
          <span className={ui.spacer} />
          <span className={ui.hint}>{rows.length}건</span>
        </div>
        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th style={{ textAlign: 'right' }}>번호</th>
                <th>보낸 시각</th>
                <th>보낸 사람</th>
                <th>위치</th>
                <th>내용</th>
                <th>캡처</th>
                <th>처리</th>
              </tr>
            </thead>
            <tbody>
              <TableState isLoading={list.isLoading} error={list.error} isEmpty={rows.length === 0} emptyText={state === 'open' ? '처리 안 한 오류 보고가 없습니다.' : '오류 보고가 없습니다.'} colSpan={COLS} />
              {rows.map((r) => (
                <tr key={r.id} onClick={() => setOpenId(r.id)} style={{ cursor: 'pointer' }}>
                  <td style={{ textAlign: 'right' }} className={ui.cellMuted}>
                    {r.id}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDateTimeFull(r.createdAt)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.staffName ?? '-'}</td>
                  <td style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.locationLabel ?? r.locationPath ?? undefined}>
                    {r.locationLabel || r.locationPath || '-'}
                  </td>
                  <td style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.message}>
                    {r.message}
                  </td>
                  <td>{r.hasShot ? '있음' : <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {r.done ? <span style={{ color: '#1e8e3e', fontWeight: 700 }}>처리 완료{r.doneBy ? ` · ${r.doneBy}` : ''}</span> : <span style={{ color: '#e37400', fontWeight: 700 }}>처리 안 함</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {openId ? <ErrorReportDetailModal id={openId} row={rows.find((r) => r.id === openId) ?? null} onClose={() => setOpenId(null)} onDone={setNotice} /> : null}
    </div>
  )
}

function ErrorReportDetailModal({ id, row, onClose, onDone }: { id: string; row: ErrorReportRow | null; onClose: () => void; onDone: (m: string) => void }) {
  const q = useErrorReport(id)
  const d = q.data
  const patch = usePatchErrorReport()
  const navigate = useNavigate()
  const [note, setNote] = useState<string | null>(null)
  const [allActions, setAllActions] = useState(false)
  const done = d?.done ?? row?.done ?? false
  const noteText = note ?? d?.doneNote ?? ''

  const toggle = (next: boolean) => {
    patch.mutate(
      { id, done: next, note: noteText.trim() || null },
      { onSuccess: () => onDone(next ? `오류 보고 ${id}번을 처리 완료로 표시했습니다.` : `오류 보고 ${id}번을 처리 안 함으로 되돌렸습니다.`) },
    )
  }
  const actions = d?.actions ?? []
  const shownActions = allActions ? actions : actions.slice(-10)

  return (
    <Modal
      title={`오류 보고 ${id}번`}
      width={980}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose}>
            닫기
          </button>
          {done ? (
            <button type="button" className={ui.btn} disabled={patch.isPending} onClick={() => toggle(false)}>
              처리 안 함으로 되돌리기
            </button>
          ) : (
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={patch.isPending || !d} onClick={() => toggle(true)}>
              {patch.isPending ? '저장 중…' : '처리 완료'}
            </button>
          )}
        </>
      }
    >
      {q.error ? <ErrorNotice sticky error={q.error} /> : null}
      {patch.error ? <ErrorNotice error={patch.error} /> : null}
      {!d ? (
        <p className={ui.hint}>불러오는 중…</p>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: '4px 10px', fontSize: 13 }}>
            <b>보낸 시각</b>
            <span>{formatDateTimeFull(d.createdAt)}</span>
            <b>보낸 사람</b>
            <span>{d.staffName ?? '-'}</span>
            <b>위치</b>
            <span>
              {d.locationLabel || '-'}{' '}
              {d.locationPath ? (
                <a
                  href={d.locationPath}
                  onClick={(e) => {
                    e.preventDefault()
                    onClose()
                    void navigate(d.locationPath ?? '/')
                  }}
                >
                  {d.locationPath}
                </a>
              ) : null}
            </span>
            <b>처리</b>
            <span>{d.done ? `처리 완료 · ${d.doneBy ?? ''} · ${formatDateTimeFull(d.doneAt)}` : '처리 안 함'}</span>
          </div>
          <div>
            <div className={ui.label}>내용</div>
            <div style={{ whiteSpace: 'pre-wrap', background: '#f7f8fa', border: '1px solid #e3e6ea', borderRadius: 6, padding: '8px 10px', fontSize: 13 }}>{d.message}</div>
          </div>
          {d.shotUrl ? (
            <div>
              <div className={ui.label}>화면 캡처 (누르면 새 창에서 크게)</div>
              <a href={d.shotUrl} target="_blank" rel="noreferrer">
                <img src={d.shotUrl} alt="오류 화면 캡처" style={{ width: '100%', maxHeight: 480, objectFit: 'contain', border: '1px solid #d6d9e0', borderRadius: 6, background: '#f7f8fa' }} />
              </a>
            </div>
          ) : d.hasShot ? (
            <p className={ui.hint}>캡처를 불러오지 못했습니다.</p>
          ) : null}
          <div>
            <div className={ui.label}>
              보내기 직전 행동 ({actions.length}개{actions.length > 10 ? (allActions ? ', 모두' : ', 최근 10개') : ''}){' '}
              {actions.length > 10 ? (
                <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} onClick={() => setAllActions((v) => !v)}>
                  {allActions ? '최근 10개만' : '더 보기'}
                </button>
              ) : null}
            </div>
            <LogTable items={shownActions} empty="기록된 행동이 없습니다." />
          </div>
          <div>
            <div className={ui.label}>오류 글 ({d.errors.length}개)</div>
            <LogTable items={d.errors} empty="기록된 오류가 없습니다." danger />
          </div>
          <details>
            <summary className={ui.label} style={{ cursor: 'pointer' }}>
              브라우저 정보
            </summary>
            <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: '2px 10px', fontSize: 12 }}>
              {Object.entries(d.env).map(([k, v]) => (
                <span key={k} style={{ display: 'contents' }}>
                  <b>{k}</b>
                  <span style={{ wordBreak: 'break-all' }}>{String(v)}</span>
                </span>
              ))}
            </div>
          </details>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="err-note">
              처리 메모 (선택)
            </label>
            <input id="err-note" className={ui.input} value={noteText} onChange={(e) => setNote(e.target.value)} placeholder="예: 커밋 abc123 으로 고침" autoComplete="off" />
          </div>
        </div>
      )}
    </Modal>
  )
}

function LogTable({ items, empty, danger = false }: { items: { at: string; kind: string; text: string }[]; empty: string; danger?: boolean }) {
  if (items.length === 0) return <p className={ui.hint} style={{ margin: 0 }}>{empty}</p>
  return (
    <table className={ui.table} style={{ fontSize: 12 }}>
      <tbody>
        {items.map((a, i) => (
          <tr key={`${a.at}-${String(i)}`}>
            <td style={{ whiteSpace: 'nowrap', width: 96 }} className={ui.cellMuted}>
              {a.at}
            </td>
            <td style={{ whiteSpace: 'nowrap', width: 90, color: danger ? '#d93025' : undefined }}>{a.kind}</td>
            <td style={{ wordBreak: 'break-all' }}>{a.text}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
