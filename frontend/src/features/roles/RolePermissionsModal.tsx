import { useMemo, useState } from 'react'
import { useSetRolePermissions } from '@/apis/queries/neotms.mutation'
import type { RoleAdminRow } from '@/apis/neotms.types'
import { NEOTMS_PERMISSION_ROLE_ADMIN, NEOTMS_PERMISSION_STAFF_UPDATE } from '@/apis/neotms.authorities'
import { PERMISSION_TABS, tabPermissions, type PermissionMenu } from '@/shared/permissionLabels'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

interface Props {
  role: RoleAdminRow
  onClose: () => void
  onSaved: (message: string) => void
}

/**
 * 역할의 권한 편집 (팀장님 2026-12-10 개편).
 *
 * 모양 = 왼쪽 사이드바 그대로: 맨 위 탭 = 메뉴 묶음(대시보드·업무 워크시트·업무…),
 * 그 아래 왼쪽 열 = 그 묶음의 메뉴(체크하면 그 메뉴가 보인다, 전체 선택·해제),
 * 오른쪽 열 = 고른 메뉴 안의 세부 권한(등록·수정·삭제·승인 등).
 *
 * - 메뉴 체크를 풀면 그 메뉴의 세부 권한도 모두 풀린다 (팀장님 결정). 다른 켜진 메뉴가 같이 쓰는
 *   세부 권한(정산 입력 = PO 승인·정산 + 번역가 인보이스)은 남긴다.
 * - 세부 권한을 켜면 그 메뉴도 켠다 — 메뉴가 안 보이는데 세부 권한만 있는 모양을 만들지 않는다.
 * - 저장은 체크된 것 **전체**를 보낸다 (차이가 아니라 저장 후의 상태 — 두 관리자가 동시에 고쳐도
 *   합집합이 남지 않는다).
 */
export function RolePermissionsModal({ role, onClose, onSaved }: Props) {
  const setPermissions = useSetRolePermissions()
  const pending = setPermissions.isPending

  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(role.permissions))
  const [dirty, setDirty] = useState(false)
  const [tabId, setTabId] = useState(PERMISSION_TABS[0]!.id)
  const tab = PERMISSION_TABS.find((t) => t.id === tabId) ?? PERMISSION_TABS[0]!
  const [menuName, setMenuName] = useState<string | null>(null)
  const menu: PermissionMenu = tab.menus.find((m) => m.read.name === menuName) ?? tab.menus[0]!

  const edit = (fn: (next: Set<string>) => void) => {
    setDirty(true)
    setPicked((prev) => {
      const next = new Set(prev)
      fn(next)
      return next
    })
  }

  /** 메뉴를 끌 때 같이 풀 세부 권한 — 아직 켜져 있는 다른 메뉴가 쓰는 것은 남긴다. */
  const turnOff = (next: Set<string>, m: PermissionMenu) => {
    next.delete(m.read.name)
    const stillUsed = new Set(
      PERMISSION_TABS.flatMap((t) => t.menus)
        .filter((o) => o !== m && next.has(o.read.name))
        .flatMap((o) => o.details.map((d) => d.name)),
    )
    for (const d of m.details) if (!stillUsed.has(d.name)) next.delete(d.name)
  }

  const toggleMenu = (m: PermissionMenu) =>
    edit((next) => {
      if (next.has(m.read.name)) turnOff(next, m)
      else next.add(m.read.name)
    })

  const toggleDetail = (m: PermissionMenu, name: string) =>
    edit((next) => {
      if (next.has(name)) next.delete(name)
      else {
        next.add(name)
        next.add(m.read.name)
      }
    })

  const setTabMenus = (on: boolean) =>
    edit((next) => {
      for (const m of tab.menus) {
        if (on) next.add(m.read.name)
        else turnOff(next, m)
      }
    })

  const setMenuDetails = (on: boolean) =>
    edit((next) => {
      for (const d of menu.details) {
        if (on) next.add(d.name)
        else next.delete(d.name)
      }
      if (on) next.add(menu.read.name)
    })

  const label = role.roleName || role.roleCode

  /*
   * 서버가 거절할 저장을 미리 알려 준다 — 마지막 STAFF_UPDATE 를 거두면 아무도 역할을 배정할 수 없다.
   * 다른 역할이 그 권한을 갖고 있는지는 서버만 알므로 문구는 '확인한다' 로.
   */
  const removingStaffUpdate =
    role.permissions.includes(NEOTMS_PERMISSION_STAFF_UPDATE) && !picked.has(NEOTMS_PERMISSION_STAFF_UPDATE)
  const givingRoleAdmin =
    !role.permissions.includes(NEOTMS_PERMISSION_ROLE_ADMIN) && picked.has(NEOTMS_PERMISSION_ROLE_ADMIN)

  const changed = useMemo(() => {
    const before = new Set(role.permissions)
    if (before.size !== picked.size) return true
    for (const name of picked) if (!before.has(name)) return true
    return false
  }, [picked, role.permissions])

  const onSubmit = async () => {
    await setPermissions.mutateAsync({ id: role.id, input: { permissions: [...picked].sort() } })
    onSaved(`'${label}' 역할의 권한을 저장했습니다. 보유자 ${String(role.staffCount)}명에게 적용됩니다.`)
    onClose()
  }

  const menusOn = tab.menus.filter((m) => picked.has(m.read.name)).length
  const detailsOn = menu.details.filter((d) => picked.has(d.name)).length

  return (
    <Modal
      title={`권한 편집 — ${label}`}
      onClose={onClose}
      isDirty={dirty && !pending}
      width={880}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => void onSubmit()}
            disabled={pending || !changed}
          >
            {pending ? '저장 중…' : `저장 (${String(picked.size)}개)`}
          </button>
        </>
      }
    >
      <ErrorNotice error={setPermissions.error} />

      <div className={`${ui.alert} ${ui.alertInfo}`}>
        이 역할을 가진 <b>{role.staffCount}명</b>의 권한이 저장과 동시에 바뀝니다. 당사자에게 알림은 가지 않고,
        각자의 화면에 반영되기까지 최대 1분 정도 걸립니다.
        {role.holders > role.staffCount ? <> (퇴사 처리된 {role.holders - role.staffCount}명도 이 역할을 들고 있습니다.)</> : null}
      </div>

      {removingStaffUpdate ? (
        <div className={`${ui.alert} ${ui.alertWarn}`} role="alert">
          <b>사용자 관리 &gt; 역할 배정·정보 수정</b> 권한을 거두고 있습니다. 이 권한을 가진 사람이 아무도 남지 않으면
          누구도 역할을 배정할 수 없게 됩니다. 서버가 다른 경로가 남아 있는지 확인하고, 없으면 저장을 거절합니다.
        </div>
      ) : null}
      {givingRoleAdmin ? (
        <div className={`${ui.alert} ${ui.alertWarn}`} role="alert">
          <b>역할 관리</b> 권한을 주고 있습니다. 이 역할의 사람들은 이 화면에 들어와 어느 역할에든 모든 권한을 줄 수 있게 됩니다.
        </div>
      ) : null}

      <div className={ui.permTabs} role="tablist" aria-label="메뉴 묶음">
        {PERMISSION_TABS.map((t) => {
          const names = tabPermissions(t)
          const on = names.filter((n) => picked.has(n)).length
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === tab.id}
              className={`${ui.permTab} ${t.id === tab.id ? ui.permTabOn : ''}`}
              onClick={() => {
                setTabId(t.id)
                setMenuName(null)
              }}
            >
              {t.label}
              <small className={on > 0 ? ui.permCountOn : ui.permCount}>{on}/{names.length}</small>
            </button>
          )
        })}
      </div>

      <div className={ui.permCols}>
        <div className={ui.permCol}>
          <div className={ui.permColHead}>
            <b>메뉴</b> <small>{menusOn}/{tab.menus.length}</small>
            <span className={ui.permColActions}>
              <button type="button" className={ui.btnGhost} onClick={() => setTabMenus(true)} disabled={pending || menusOn === tab.menus.length}>
                전체 선택
              </button>
              <button type="button" className={ui.btnGhost} onClick={() => setTabMenus(false)} disabled={pending || menusOn === 0}>
                전체 해제
              </button>
            </span>
          </div>
          {tab.menus.map((m) => (
            <div
              key={m.read.name}
              className={`${ui.permMenu} ${m === menu ? ui.permMenuOn : ''}`}
              onClick={() => setMenuName(m.read.name)}
            >
              <input
                type="checkbox"
                checked={picked.has(m.read.name)}
                onChange={() => toggleMenu(m)}
                onClick={(e) => e.stopPropagation()}
                disabled={pending}
                aria-label={`${m.read.label} 메뉴`}
              />
              <span className={ui.checkText}>
                <span className={ui.checkLabel}>
                  {m.read.label}
                  {m.read.sensitive ? <span className={`${ui.badge} ${ui.badgeWarn}`}>주의</span> : null}
                  {m.details.length > 0 ? (
                    <small className={ui.permCount}>
                      세부 {m.details.filter((d) => picked.has(d.name)).length}/{m.details.length}
                    </small>
                  ) : null}
                </span>
                <span className={ui.checkDesc}>{m.read.hint}</span>
              </span>
              {m.details.length > 0 ? <span className={ui.permArrow}>›</span> : null}
            </div>
          ))}
        </div>

        <div className={ui.permCol}>
          <div className={ui.permColHead}>
            <b>{menu.read.label}</b> <small>세부 권한</small>
            {menu.details.length > 0 ? (
              <span className={ui.permColActions}>
                <button type="button" className={ui.btnGhost} onClick={() => setMenuDetails(true)} disabled={pending || detailsOn === menu.details.length}>
                  전체 선택
                </button>
                <button type="button" className={ui.btnGhost} onClick={() => setMenuDetails(false)} disabled={pending || detailsOn === 0}>
                  전체 해제
                </button>
              </span>
            ) : null}
          </div>
          {menu.details.length === 0 ? (
            <div className={ui.permEmpty}>이 메뉴는 따로 정할 세부 권한이 없습니다. 메뉴를 켜면 화면을 쓸 수 있습니다.</div>
          ) : (
            menu.details.map((d) => (
              <label className={ui.check} key={d.name}>
                <input type="checkbox" checked={picked.has(d.name)} onChange={() => toggleDetail(menu, d.name)} disabled={pending} />
                <span className={ui.checkText}>
                  <span className={ui.checkLabel}>
                    {d.label}
                    {d.sensitive ? <span className={`${ui.badge} ${ui.badgeWarn}`}>주의</span> : null}
                  </span>
                  <span className={ui.checkDesc}>{d.hint}</span>
                </span>
              </label>
            ))
          )}
        </div>
      </div>
    </Modal>
  )
}
