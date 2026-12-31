import { useState } from 'react'
import { useUpdateStaff } from '@/apis/queries/neotms.mutation'
import { useRoles, useStaff } from '@/apis/queries/neotms.query'
import { STAFF_POSITIONS, type StaffRow, type StaffUpdateInput } from '@/apis/neotms.types'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { StaffHistoryModal } from './StaffHistoryModal'
import { TeamCombo } from './TeamCombo'
import { teamLists } from './teamSuggest'
import ui from '@/shared/ui/ui.module.css'

interface Props {
  staff: StaffRow
  /** 호출자가 자기 자신을 열었는지. 서버도 막지만, 눌러 보기 전에 알려 주는 쪽이 낫다. */
  isSelf: boolean
  onClose: () => void
  onSaved: (message: string) => void
}

/**
 * 역할 배정.
 *
 * ## 이 모달이 바꾸는 값이 앱의 모든 권한이다
 *
 * `role_id` 는 `sys_role_auth` 를 거쳐 메뉴 x 동작 행렬이 되고, `view_scope` 는 목록 쿼리의
 * WHERE 절이 된다. 이 두 칸 말고는 아무것도 쓰지 않는다 — 이름·메일·전화는 본인이 자기 프로필에서
 * 관리하고, 역할을 배정하는 관리자가 남의 전화번호를 고칠 이유가 없다.
 *
 * ## '역할 없음' 을 고를 수 있게 둔다
 *
 * 비워 두는 것이 가입 요청 상태이고(자가 가입은 `role_id = NULL` 로 시작한다), 계정을 삭제하지
 * 않고 권한만 회수하는 수단이기도 하다 — 그 사람은 계속 로그인되지만 아무것도 할 수 없다.
 * 퇴사자에게는 보통 '사용 중지' 가 맞고, 권한을 다시 검토하는 동안 잠시 멈추는 것이라면 이쪽이
 * 맞다.
 *
 * ## 열람 범위 칸은 **없앴다**
 *
 * 행 단위 열람 제한을 쓰지 않기로 했기 때문이다(서버의 `NeotmsAuthGuard`). 화면을 열 수 있는
 * 사람은 그 화면의 모든 행을 본다 — 무엇을 볼 수 있는지는 역할이 정하고, 누가 담당인지는
 * 정하지 않는다.
 *
 * 고르게 두고 서버가 무시하는 쪽이 더 나빴을 것이다. 저장된 '본인 담당분만' 은 다음 관리자에게
 * **그 사람이 제한되어 있다**는 뜻으로 읽히고, 그 오해는 아무 증상도 내지 않는다. 서버의 수정
 * 스키마에서도 그 칸을 뺐으므로 지금은 보낼 수조차 없다.
 *
 * `staff.view_scope` 컬럼 자체는 남아 있다(레거시 MGR_VIEW 의 값). 되살리는 일은 가드의 한 줄과
 * 이 칸을 되돌리는 일이다.
 */
export function StaffRoleModal({ staff, isSelf, onClose, onSaved }: Props) {
  const rolesQuery = useRoles()
  const updateStaff = useUpdateStaff()
  const [showHistory, setShowHistory] = useState(false)
  const pending = updateStaff.isPending

  const [roleId, setRoleId] = useState<string>(staff.roleId ?? '')
  const [active, setActive] = useState<boolean>(staff.active)
  // 팀·직위 (팀장님 2026-12-08, db/033). 직위는 IMC 시트의 '팀장 이상' 권한을 정해서 관리자만 바꾼다.
  const [team, setTeam] = useState<string>(staff.team ?? '')
  const [position, setPosition] = useState<string>(staff.position ?? '')
  const [dirty, setDirty] = useState(false)
  const staffQuery = useStaff()
  /** 이미 쓰인 팀 — 지금 고른 역할의 사람들이 쓰는 팀이 먼저 (팀장님 2026-12-10). */
  const teams = teamLists(staffQuery.data?.items ?? [], roleId || null)
  const knownPosition = (STAFF_POSITIONS as readonly string[]).includes(staff.position ?? '')

  const roles = rolesQuery.data?.items ?? []
  const roleName = roles.find((r) => r.id === roleId)?.roleName || (roleId && roleId === staff.roleId ? staff.roleName : '') || ''
  const label = staff.name?.trim() || staff.mgrId

  /*
   * 바뀐 칸만 보낸다.
   *
   * 서버 스키마가 `v.partial` 이라 생략된 키는 "건드리지 않음" 이고, 명시적 `null` 은 "회수" 다.
   * 세 칸을 늘 전부 보내면 두 관리자가 같은 사람을 동시에 열었을 때 나중에 저장한 쪽이 앞사람의
   * 변경을 자기 화면의 옛 값으로 덮어쓴다 — 역할만 바꾸려던 사람이 열람 범위까지 되돌리는 식이다.
   */
  const onSubmit = async () => {
    const input: StaffUpdateInput = {}
    const nextRoleId = roleId === '' ? null : roleId
    if (nextRoleId !== staff.roleId) input.roleId = nextRoleId
    if (active !== staff.active) input.active = active
    if (team.trim() !== (staff.team ?? '').trim()) input.team = team.trim() || null
    if (position !== (staff.position ?? '')) input.position = position || null

    if (Object.keys(input).length === 0) {
      onClose()
      return
    }

    await updateStaff.mutateAsync({ id: staff.id, input })

    const roleLabel =
      nextRoleId === null
        ? '역할 없음'
        : roles.find((r) => r.id === nextRoleId)?.roleName ?? '변경된 역할'
    onSaved(`${label} 님의 권한·팀·직위를 저장했습니다. (${roleLabel})`)
    onClose()
  }

  return (
    <Modal
      title={`${label} 님의 권한·팀·직위`}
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
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => void onSubmit()}
            disabled={pending}
          >
            {pending ? '저장 중…' : '저장'}
          </button>
        </>
      }
    >
      {/* 서버의 409(자기 역할 회수·자기 비활성화)와 23503(없는 역할)이 그대로 보여야 한다. */}
      <ErrorNotice error={updateStaff.error} />

      {isSelf ? (
        <div className={`${ui.alert} ${ui.alertWarn}`} role="alert">
          내 계정입니다. 자신의 계정을 비활성화하거나 역할을 박탈하는 것은 허용되지 않습니다.
        </div>
      ) : null}

      {staff.roleId === null ? (
        <div className={`${ui.alert} ${ui.alertInfo}`} role="alert">
          승인 및 역할 배정이 필요한 사용자입니다.
          해당 사용자는 현재 가입요청을 신청하셨으나, 아직 승인이 이뤄지지 않아 시스템을 사용할 수 없습니다.
          해당 요청을 검토 후, 조치 진행 부탁드립니다.
        </div>
      ) : null}

      <div className={ui.formGrid}>
        <div className={ui.fieldWide}>
          <label className={ui.label} htmlFor="staff-role">
            역할
          </label>
          <select
            id="staff-role"
            className={ui.select}
            value={roleId}
            onChange={(e) => {
              setDirty(true)
              setRoleId(e.target.value)
            }}
            disabled={rolesQuery.isLoading}
          >
            <option value="">(역할없음 : 가입 후, 승인 및 역할배정 대기 상태입니다.)</option>
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {/*
                  No code in brackets beside the name. A minted code is `ROLE_` plus a UUID and
                  means nothing, so in a dropdown it is noise. Only rows carried over from legacy
                  have no name, and those are the one case where the code is the only clue.
                */}
                {role.roleName || role.roleCode}
              </option>
            ))}
            {/*
             * 지금 역할이 목록에 없을 때를 위한 항목. 역할이 '사용 중지' 되면 배정 목록에서는
             * 빠지지만 이미 그 역할을 가진 사람은 계속 갖고 있다. 이 항목이 없으면 `<select>` 가
             * 첫 option('역할 없음')을 선택된 것처럼 보여 주고, 열람 범위만 고치려고 열었다가
             * 저장하는 순간 그 사람의 역할이 조용히 사라진다.
             */}
            {staff.roleId && !roles.some((r) => r.id === staff.roleId) ? (
              <option value={staff.roleId}>
                {staff.roleName || staff.roleCode || '현재 역할'} (사용 중지된 역할)
              </option>
            ) : null}
          </select>
          <span className={ui.hint}>
            역할이 메뉴별로 조회·등록·수정·삭제·내보내기 권한을 결정합니다. 역할 자체의 권한
            구성은 이 화면에서 바꿀 수 없습니다.
          </span>
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="staff-team">
            팀
          </label>
          <TeamCombo
            id="staff-team"
            value={team}
            lists={teams}
            sameLabel={roleName ? `'${roleName}' 역할의 팀` : '같은 역할의 팀'}
            placeholder="예: PM1팀 · 여러 팀은 쉼표로"
            onChange={(t) => {
              setDirty(true)
              setTeam(t)
            }}
          />
          <span className={ui.hint}>회색 글씨가 보이면 Tab 으로 완성 · ▾ 로 팀 목록 · 여러 팀은 쉼표로(예: MICE 1팀, MICE 2팀)</span>
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="staff-position">
            직위
          </label>
          <select
            id="staff-position"
            className={ui.select}
            value={position}
            onChange={(e) => {
              setDirty(true)
              setPosition(e.target.value)
            }}
          >
            <option value="">(없음)</option>
            {STAFF_POSITIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
            {staff.position && !knownPosition ? <option value={staff.position}>{staff.position} (예전 값 — 다시 골라 주세요)</option> : null}
          </select>
          <span className={ui.hint}>팀장 이상은 다른 IMC 직원의 IMC 업무 워크시트도 고칠 수 있습니다.</span>
        </div>

        <div className={ui.fieldWide}>
          <label className={ui.check}>
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => {
                setDirty(true)
                setActive(e.target.checked)
              }}
              disabled={isSelf}
            />
            <span className={ui.checkText}>
              <span className={ui.checkLabel}>사용 중</span>
              <span className={ui.checkDesc}>
                해제하면 이 분은 로그인할 수 없습니다. 퇴사자를 처리하는 올바른 방법입니다 —
                계정을 지우지 않으므로 이 분이 만든 프로젝트·작업·PO 의 담당자 기록이 그대로
                남습니다.
              </span>
            </span>
          </label>
        </div>
      </div>
      {showHistory ? <StaffHistoryModal staffId={staff.id} title={label} onClose={() => setShowHistory(false)} /> : null}
    </Modal>
  )
}
