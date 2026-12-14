import { useEffect, useMemo, useState } from 'react'
import { fetchDocumentApprovers } from '@/apis/neotms.api'
import { APPROVAL_ROLE_LABEL, type ApprovalRole, type DocumentApprover } from '@/apis/neotms.types'
import ui from '@/shared/ui/ui.module.css'

/**
 * 하이웍스 결재선 고르기 (품의 기안, 팀장님 2026-12-14) — 지출결의서 창(ExpenseDocumentModal)의 결재선과
 * 같은 모양·같은 규칙: 위에서부터 결재 순서, 사람마다 역할, ▲▼ 로 순서, 이름·부서·직책으로 찾기.
 */
export interface ChosenApprover {
  user: DocumentApprover
  role: ApprovalRole
}

export function ApprovalLinePicker({
  enabled,
  chosen,
  onChange,
  disabled,
  onError,
}: {
  /** 저장된 하이웍스 계정이 있을 때만 결재자 목록을 불러온다. */
  enabled: boolean
  chosen: ChosenApprover[]
  onChange: (next: ChosenApprover[]) => void
  disabled?: boolean
  onError: (err: unknown) => void
}) {
  const [approvers, setApprovers] = useState<DocumentApprover[]>([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!enabled) return
    let live = true
    setLoading(true)
    fetchDocumentApprovers()
      .then((res) => {
        if (live) setApprovers(res.items)
      })
      .catch((err: unknown) => {
        if (live) onError(err)
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
    // onError 는 부모가 매번 새로 만드는 함수 — 목록은 계정이 바뀔 때만 다시 부른다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled])

  const candidates = useMemo(() => {
    const term = search.trim().toLowerCase()
    const picked = new Set(chosen.map((c) => c.user.userId))
    return approvers
      .filter((a) => !picked.has(a.userId))
      .filter((a) => term.length === 0 || `${a.userName} ${a.groupName} ${a.userPosition}`.toLowerCase().includes(term))
      .slice(0, 40)
  }, [approvers, search, chosen])

  const move = (index: number, by: number) => {
    const target = index + by
    if (target < 0 || target >= chosen.length) return
    const next = [...chosen]
    const [item] = next.splice(index, 1)
    if (item) next.splice(target, 0, item)
    onChange(next)
  }

  return (
    <>
      <div className={ui.field} style={{ marginTop: 12 }}>
        <span className={`${ui.label} ${ui.required}`}>결재선</span>
        <span className={ui.hint}>위에서부터 결재가 도는 순서입니다. 사람마다 역할을 정하고, ▲▼ 로 순서를 바꿉니다.</span>
      </div>
      {chosen.length === 0 ? (
        <p className={ui.placeholder}>결재선이 비어 있습니다. 아래에서 사람을 골라 주세요.</p>
      ) : (
        <div className={ui.tableWrap}>
          <table className={ui.table}>
            <tbody>
              {chosen.map((c, index) => (
                <tr key={c.user.userId}>
                  <td style={{ width: 28 }}>{index + 1}</td>
                  <td className={ui.cellClamp}>
                    {c.user.userName} <span className={ui.cellMuted}>{c.user.groupName} · {c.user.userPosition}</span>
                  </td>
                  <td style={{ width: 130 }}>
                    <select
                      className={ui.select}
                      value={c.role}
                      onChange={(e) => onChange(chosen.map((x, i) => (i === index ? { ...x, role: e.target.value as ApprovalRole } : x)))}
                      disabled={disabled}
                    >
                      {(Object.keys(APPROVAL_ROLE_LABEL) as ApprovalRole[]).map((role) => (
                        <option key={role} value={role}>
                          {APPROVAL_ROLE_LABEL[role]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td style={{ width: 120 }}>
                    <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => move(index, -1)} disabled={disabled || index === 0}>
                      ▲
                    </button>{' '}
                    <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => move(index, 1)} disabled={disabled || index === chosen.length - 1}>
                      ▼
                    </button>{' '}
                    <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} onClick={() => onChange(chosen.filter((_, i) => i !== index))} disabled={disabled}>
                      빼기
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className={ui.field} style={{ marginTop: 10 }}>
        <input className={ui.input} value={search} placeholder="이름·부서·직책으로 찾기" onChange={(e) => setSearch(e.target.value)} disabled={disabled || !enabled} />
      </div>
      {loading ? <p className={ui.placeholder}>결재자 목록을 불러오는 중…</p> : null}
      <div style={{ maxHeight: 180, overflowY: 'auto' }}>
        {candidates.map((user) => (
          <button
            key={user.userId}
            type="button"
            className={ui.suggestItem}
            style={{ display: 'block', width: '100%', textAlign: 'left' }}
            onClick={() => onChange([...chosen, { user, role: 'approver' }])}
            disabled={disabled}
          >
            {user.userName} <span className={ui.cellMuted}>{user.groupName} · {user.userPosition}</span>
          </button>
        ))}
        {!loading && candidates.length === 0 && approvers.length > 0 ? <p className={ui.placeholder}>찾는 사람이 없습니다.</p> : null}
      </div>
    </>
  )
}
