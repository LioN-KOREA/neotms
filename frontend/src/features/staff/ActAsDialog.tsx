/**
 * 계정 전환 고르기 (팀장님 2026-12-08) — 시스템관리자가 등록된 사용자 계정으로 화면을 써 본다.
 * 사용 중이고 역할이 있는 계정만. 고르면 첫 화면부터 그 사람의 권한으로 다시 열린다.
 */
import { useState } from 'react'
import { useStaff } from '@/apis/queries/neotms.query'
import { switchTo } from '@/shared/actAs'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

export function ActAsDialog({ selfId, onClose }: { selfId: string | undefined; onClose: () => void }) {
  const staff = useStaff()
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const items = (staff.data?.items ?? [])
    .filter((r) => r.active && r.roleId && r.id !== selfId)
    .filter((r) => !needle || [r.name, r.mgrId, r.email, r.team, r.position, r.roleName].some((v) => (v ?? '').toLowerCase().includes(needle)))

  return (
    <Modal title="계정 전환" onClose={onClose} width={620}>
      <p className={ui.hint} style={{ marginTop: 0 }}>
        고른 사용자의 권한으로 화면을 보고 일을 해 볼 수 있습니다. 그동안 만든 기록은 그 사용자 이름으로 남고, 서버 기록에는 전환한 시스템관리자가
        함께 남습니다. 하이웍스 메일 보내기·받은편지함은 전환 중에 막힙니다. 왼쪽 [계정 복귀]로 돌아옵니다.
      </p>
      <input className={ui.input} placeholder="이름·아이디·팀·직위·역할로 찾기" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <ErrorNotice error={staff.error} />
      <div style={{ maxHeight: 420, overflow: 'auto', marginTop: 10 }}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>이름</th>
              <th>팀 · 직위</th>
              <th>역할</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {staff.isLoading ? (
              <tr>
                <td colSpan={4}>불러오는 중…</td>
              </tr>
            ) : null}
            {items.map((r) => (
              <tr key={r.id}>
                <td>
                  {r.name || r.mgrId}
                  <div className={ui.cellMuted}>{r.mgrId}</div>
                </td>
                <td className={ui.cellMuted}>{[r.team, r.position].filter(Boolean).join(' · ') || '-'}</td>
                <td>{r.roleName || r.roleCode || '-'}</td>
                <td>
                  <button type="button" className={`${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`} onClick={() => switchTo({ staffId: r.id, name: r.name || r.mgrId })}>
                    전환
                  </button>
                </td>
              </tr>
            ))}
            {!staff.isLoading && items.length === 0 ? (
              <tr>
                <td colSpan={4} className={ui.cellMuted}>
                  전환할 수 있는 계정이 없습니다.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
