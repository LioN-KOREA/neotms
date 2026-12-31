/**
 * 사용자 정보 수정 (팀장님 2026-12-09) — 시스템관리자만. 이름·영문 이름·이메일·전화·팀·직위.
 * 역할·사용 여부는 [권한 변경] 창에 그대로 둔다(승인에도 쓰이므로). 바뀐 칸만 보낸다.
 */
import { useState } from 'react'
import { useUpdateStaff } from '@/apis/queries/neotms.mutation'
import { useStaff } from '@/apis/queries/neotms.query'
import { STAFF_POSITIONS, type StaffRow, type StaffUpdateInput } from '@/apis/neotms.types'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { StaffHistoryModal } from './StaffHistoryModal'
import { TeamCombo } from './TeamCombo'
import { teamLists } from './teamSuggest'
import { formatPhoneKr } from '@/shared/utils/inputText'
import ui from '@/shared/ui/ui.module.css'

interface Props {
  staff: StaffRow
  onClose: () => void
  onSaved: (message: string) => void
}

export function StaffEditModal({ staff, onClose, onSaved }: Props) {
  const updateStaff = useUpdateStaff()
  const [showHistory, setShowHistory] = useState(false)
  const staffQuery = useStaff()
  const [dirty, setDirty] = useState(false)
  const [f, setF] = useState({
    name: staff.name ?? '',
    nameEng: staff.nameEng ?? '',
    email: staff.email ?? '',
    phone: staff.phone ?? '',
    team: staff.team ?? '',
    position: staff.position ?? '',
  })
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f, v: string) => {
    setDirty(true)
    setF((x) => ({ ...x, [k]: v }))
  }
  const pending = updateStaff.isPending
  /** 이 사람의 역할과 같은 역할의 사람들이 쓰는 팀이 먼저 (팀장님 2026-12-10). */
  const teams = teamLists(staffQuery.data?.items ?? [], staff.roleId)
  const knownPosition = (STAFF_POSITIONS as readonly string[]).includes(staff.position ?? '')
  const label = staff.name?.trim() || staff.mgrId

  const onSubmit = async () => {
    if (!f.name.trim()) {
      setError('이름을 적어 주세요. 발주서·청구서에 찍히는 이름입니다.')
      return
    }
    const input: StaffUpdateInput = {}
    const changed = (a: string, b: string | null | undefined) => a.trim() !== (b ?? '').trim()
    if (changed(f.name, staff.name)) input.name = f.name.trim()
    if (changed(f.nameEng, staff.nameEng)) input.nameEng = f.nameEng.trim() || null
    if (changed(f.email, staff.email)) input.email = f.email.trim() || null
    if (changed(f.phone, staff.phone)) input.phone = f.phone.trim() || null
    if (changed(f.team, staff.team)) input.team = f.team.trim() || null
    if (f.position !== (staff.position ?? '')) input.position = f.position || null
    if (Object.keys(input).length === 0) {
      onClose()
      return
    }
    await updateStaff.mutateAsync({ id: staff.id, input })
    onSaved(`${f.name.trim() || label} 님의 정보를 저장했습니다.`)
    onClose()
  }

  const text = (k: 'name' | 'nameEng' | 'email' | 'phone', title: string, extra: Partial<React.InputHTMLAttributes<HTMLInputElement>> = {}) => (
    <div className={ui.field}>
      <label className={ui.label} htmlFor={`staff-edit-${k}`}>
        {title}
      </label>
      <input
        id={`staff-edit-${k}`}
        className={ui.input}
        value={f[k]}
        autoComplete="off"
        disabled={pending}
        onChange={(e) => set(k, e.target.value)}
        {...extra}
      />
    </div>
  )

  return (
    <Modal
      title={`${label} 님의 정보 수정`}
      onClose={onClose}
      isDirty={dirty && !pending}
      width={560}
      footer={
        <>
          {/* 수정 기록 (팀장님 2026-12-09, db/038) */}
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} style={{ marginRight: 'auto' }} onClick={() => setShowHistory(true)}>
            수정 기록
          </button>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void onSubmit()} disabled={pending}>
            {pending ? '저장 중…' : '저장'}
          </button>
        </>
      }
    >
      <ErrorNotice error={updateStaff.error} />
      {error ? (
        <p className={ui.hint} style={{ color: '#d93025' }} role="alert">
          {error}
        </p>
      ) : null}
      <div className={ui.formGrid}>
        {text('name', '이름 *')}
        {text('nameEng', '영문 이름', { placeholder: '예: Hong Gildong' })}
        {text('email', '이메일', { type: 'email' })}
        {text('phone', '전화', { onBlur: (e) => set('phone', formatPhoneKr(e.target.value)) })}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="staff-edit-team">
            팀
          </label>
          <TeamCombo
            id="staff-edit-team"
            value={f.team}
            lists={teams}
            sameLabel={staff.roleName ? `'${staff.roleName}' 역할의 팀` : '같은 역할의 팀'}
            placeholder="예: PM1팀 · 여러 팀은 쉼표로"
            disabled={pending}
            onChange={(t) => set('team', t)}
          />
          <span className={ui.hint}>여러 팀은 쉼표로 — 예: MICE 1팀, MICE 2팀</span>
        </div>
        <div className={ui.field}>
          <label className={ui.label} htmlFor="staff-edit-position">
            직위
          </label>
          <select id="staff-edit-position" className={ui.select} value={f.position} disabled={pending} onChange={(e) => set('position', e.target.value)}>
            <option value="">(없음)</option>
            {STAFF_POSITIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
            {staff.position && !knownPosition ? <option value={staff.position}>{staff.position} (예전 값 — 다시 골라 주세요)</option> : null}
          </select>
        </div>
      </div>
      <p className={ui.hint} style={{ marginTop: 8 }}>
        바꾼 내용은 수정 기록에 남습니다. 역할·사용 여부는 [권한 변경]에서 바꿉니다.
      </p>
      {showHistory ? <StaffHistoryModal staffId={staff.id} title={label} onClose={() => setShowHistory(false)} /> : null}
    </Modal>
  )
}
