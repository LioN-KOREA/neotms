import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { useProfile } from '@/apis/queries/neotms.query'
import { useAuthContext } from '@/auth/AuthContextProvider'
import { rememberReturnPath } from '@/auth/return-path'
import { SERVICE_ORG_NAME, SERVICE_PRODUCT_NAME } from '@/shared/config'
import { activeNavItem, readableNav, readableNavGroups } from '@/shared/permissions'
import {
  AccessDeniedView,
  AuthErrorView,
  BootstrapView,
  LoginView,
  NoMenusView,
  PendingApprovalView,
} from '@/features/auth/AuthGate'
import { SignupView } from '@/features/auth/SignupView'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { NoticeBell } from '@/features/pmsheet/NoticeBell'
import { SheetKindSwitcher } from '@/features/pmsheet/SheetKindSwitcher'
import { isSheetAdmin } from '@/shared/sheetKinds'
import { useMenuBadges } from '@/apis/badges.api'
import { badgeForGroup, badgeForPath, badgeText, badgeTitle } from '@/shared/menuBadges'
import { Icon } from '@/shared/ui/Icon'
import { ActAsDialog } from '@/features/staff/ActAsDialog'
import { forgetActAs, readActAs, switchBack } from '@/shared/actAs'
import { ErrorReportButton } from '@/shared/errorReport/ErrorReport'
import { ModalHeaderExtra } from '@/shared/ui/modalHeader'
import { logAction } from '@/shared/errorReport/actionLog'
import { installActionLog } from '@/shared/errorReport/actionLogDom'
import ui from '@/shared/ui/ui.module.css'
import styles from './NeotmsApp.module.css'

/**
 * 콘솔 셸.
 *
 * 두 가지만 한다: 인증 상태에 따라 무엇을 그릴지 정하고, 로그인 이후에는 좌측 두 단 +
 * `<Outlet/>` 을 그린다. 화면 전환은 React Router 가 한다.
 *
 * ## 라우터를 쓰는 이유 (관리 콘솔은 탭 상태였다)
 *
 * 관리 콘솔은 화면이 여섯 개이고 전부 목록이라 탭 상태로 충분했다. 여기는 다르다 — 프로젝트
 * 상세가 있고, 그 상세를 **메신저로 공유한다**. 레거시에서 담당자들이 화면 캡처를 주고받던
 * 이유가 그것이고(§분석), 주소가 화면을 가리키지 않는 앱에서는 그 습관을 고칠 수 없다.
 */

export default function NeotmsApp() {
  const { authState, login, logout, retryBootstrap } = useAuthContext()
  const queryClient = useQueryClient()
  const location = useLocation()

  const isAuthenticated = authState.status === 'authenticated'

  /*
   * 로그인 상태를 벗어나면 쿼리 캐시를 비운다.
   *
   * 로그아웃 화면에서도 비우지만(LogoutView 주석) 그 화면을 지나지 않는 경로가 있다 — 세션
   * 만료, 갱신 실패, 다른 탭에서의 로그아웃. 캐시 키에 사용자 구분이 없으므로, 비우지 않으면
   * 다음 로그인의 첫 렌더에 이전 사용자의 금액이 잠깐 보인다.
   */
  useEffect(() => {
    if (!isAuthenticated) queryClient.clear()
  }, [isAuthenticated, queryClient])

  /** 로그인하러 떠나기 전에 지금 보던 주소를 기억한다. 돌아올 곳은 `/` 가 아니다. */
  const startLogin = () => {
    rememberReturnPath(`${location.pathname}${location.search}`)
    login()
  }

  if (authState.status === 'bootstrapping') return <BootstrapView />
  if (authState.status === 'login_required') return <LoginView onLogin={startLogin} />
  if (authState.status === 'no_access') {
    return <AccessDeniedView email={authState.user?.email ?? null} onLogout={() => void logout()} />
  }
  if (authState.status === 'error') {
    return (
      <AuthErrorView
        message={authState.errorMessage}
        onRetry={retryBootstrap}
        onLogin={startLogin}
      />
    )
  }

  return <Shell onLogout={() => void logout()} />
}

/**
 * 로그인 이후의 셸.
 *
 * `useProfile` 은 로그인한 뒤에만 부를 수 있어서 별도 컴포넌트다(훅은 조건부로 부를 수 없다).
 */
function Shell({ onLogout }: { onLogout: () => void }) {
  const profileQuery = useProfile()
  const location = useLocation()
  const profile = profileQuery.data
  const nav = readableNav(profile)
  const groups = readableNavGroups(profile)
  const queryClient = useQueryClient()
  /* 계정 전환 (팀장님 2026-12-08) — 시스템관리자만. 전환 중에는 [계정 복귀]. */
  const [actAsOpen, setActAsOpen] = useState(false)
  /* 메뉴 숫자 배지 (팀장님 2026-12-10) — 가입 승인을 받은 뒤에만 센다. */
  const badges = useMenuBadges(profile?.registration === 'active' && nav.length > 0).data
  /* 오류 보고용 행동 기록 (팀장님 2026-12-15) — 처음 한 번 깔고, 화면 이동마다 적는다. 아래 이른 return 보다 앞. */
  const whereItem = activeNavItem(profile, location.pathname)
  const where = whereItem ? `${groups.find((g) => g.id === whereItem.group)?.label ?? ''} › ${whereItem.label}` : ''
  useEffect(() => {
    installActionLog()
  }, [])
  useEffect(() => {
    logAction('화면 이동', `${where ? `${where} ` : ''}(${location.pathname}${location.search})`)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 주소가 바뀔 때만
  }, [location.pathname, location.search])
  const actingAs = profile?.actingAs ?? null
  const refused = profile?.actAsRefused ?? null
  // 서버가 전환을 거절했으면(그 계정이 사용 중지됨 등) 저장을 지우고 원래 계정으로 다시 읽는다.
  useEffect(() => {
    if (refused && readActAs()) {
      forgetActAs()
      void queryClient.invalidateQueries()
    }
  }, [refused, queryClient])

  /*
   * 권한 정보가 오기 전에는 좌측을 그리지 않는다.
   *
   * 빈 메뉴를 먼저 그리면 한 번의 왕복 동안 "메뉴가 없는 화면" 이 보였다가 채워진다. 그건
   * 바로 아래의 NoMenusView(권한이 정말 없는 상태)와 눈으로 구분되지 않는다.
   */
  if (profileQuery.isLoading) return <BootstrapView />

  if (profileQuery.error) {
    /*
     * 셸 바깥의 오류 화면이라 `ui.page` 로만 감싼다.
     *
     * 여기서 셸 레이아웃(.shell/.rail/.nav)을 그리지 않는 것은 그릴 수가 없기 때문이다 —
     * 좌측 두 단의 내용이 전부 `profile` 에서 나오고, 그 `profile` 을 못 받은 상태가 바로
     * 이 분기다. 빈 레일과 빈 패널을 세워 두면 "메뉴가 사라졌다" 로 읽힌다.
     */
    return (
      <div className={ui.page}>
        <ErrorNotice error={profileQuery.error} sticky />
        <button type="button" className={ui.btn} onClick={() => void profileQuery.refetch()}>
          다시 시도
        </button>
      </div>
    )
  }

  /*
   * 등록 상태가 셋이고, 그중 둘은 애플리케이션이 아니라 한 장짜리 화면이다.
   *
   * 순서가 중요하다. 이 분기가 아래 `nav.length === 0` **앞에** 있어야 한다 — 등록 전과 승인
   * 대기 상태에서는 `menus` 가 `[]` 이므로 `nav` 도 비어 있고, 순서를 바꾸면 아직 가입하지도
   * 않은 사람이 "사용할 수 있는 메뉴가 없습니다. 시스템 담당자에게 역할 권한 설정을 요청해
   * 주세요" 를 보게 된다. 그건 회원가입이라는 할 수 있는 일을 숨기고, 할 수 없는 일을 하라고
   * 안내하는 화면이다. 레거시가 이 상태에 403 하나만 돌려줘서 생긴 교착이 바로 그것이고,
   * `/api/v0/me` 를 `account` 티어로 옮긴 이유 전체가 여기 쓸 분기 하나를 얻기 위한 것이다.
   *
   * 비활성 계정은 여기 없다. 서버가 `/api/v0/me` 에 403 을 주므로 위의 `profileQuery.error`
   * 가 먼저 받고, 그 본문("관리자에게 문의하십시오")이 그대로 보인다.
   */
  if (profile?.registration === 'unregistered') {
    return (
      <SignupView
        prefill={profile.prefill}
        bootstrapAdmin={profile.bootstrapAdmin === true}
        onLogout={onLogout}
      />
    )
  }
  if (profile?.registration === 'pending') {
    /*
     * 이름은 접수된 `staff` 행의 것(`profile.name`)을 먼저 쓰고 `prefill` 로 떨어진다. 둘이
     * 다를 수 있다 — 가입할 때 SSO 이름을 고쳐서 냈다면 접수된 쪽이 그 사람이 낸 이름이고,
     * 승인 전에 확인하고 싶은 것도 그쪽이다.
     */
    return (
      <PendingApprovalView
        name={profile.name ?? profile.prefill.name}
        email={profile.email ?? profile.prefill.email}
        onLogout={onLogout}
      />
    )
  }

  /*
   * 최초 1회 정보 입력 (팀장님 2026-12-31) — **이미 승인된** 사람에게 가입 화면을 한 번 더 보인다.
   *
   * ETL 시절에 만들어진 계정들은 본인이 가입 폼을 거친 적이 없어서 이름·연락처·Hiworks 가
   * 비어 있다. 그 칸들은 PO 문서와 청구서에 찍히므로, 비었을 때 망가지는 것은 화면이 아니라
   * 거래처에게 나가는 서류다. 그래서 한 번은 묻는다.
   *
   * 위치가 중요하다 — `pending` **뒤**에 와야 한다. 승인 대기중인 사람은 서버가 이 플래그를
   * 주지 않지만(`getProfile` 에서 `approved` 로 걸러 낸다), 순서로도 한 번 더 막아 둔다. 반대로
   * `nav.length === 0` **앞**에 와야 하는 이유는 없다 — 이 사람들은 메뉴가 있다 — 지만 메뉴가
   * 하나도 없는 상태라면 정보를 채워도 들어갈 곳이 없으므로, 그쪽 안내가 먼저다.
   *
   * `prefill` 은 셔이 지금 가지고 있는 값을 넣는다 — LPX `/userInfo` 가 아니라 `staff` 행에
   * 저장된 이름·이메일이 먼저다. 둘이 다를 때 고쳐야 하는 것은 **저장된 쪽**이고, 그것을
   * 보여 주지 않으면 사람은 자기 행이 어떻게 들어가 있는지를 모른 채 덧쓴다.
   */
  if (profile?.profileSetup === true && nav.length > 0) {
    return (
      <SignupView
        prefill={{
          name: profile.name ?? profile.prefill.name,
          email: profile.email ?? profile.prefill.email,
        }}
        bootstrapAdmin={false}
        onboarding={{
          nameEng: profile.nameEng ?? null,
          phone: profile.phone ?? null,
          position: profile.position ?? null,
        }}
        onLogout={onLogout}
      />
    )
  }

  if (nav.length === 0) return <NoMenusView onLogout={onLogout} />

  /*
   * 지금 열려 있는 메뉴와 그것이 속한 묶음.
   *
   * 둘 다 **주소에서만** 계산한다. 레일에 "선택된 묶음" 상태를 따로 두지 않은 것은 그 상태가
   * 주소와 어긋날 수 있기 때문이다 — 뒤로 가기, 북마크, 상세 화면에서 온 링크. 어긋나면 레일은
   * '거래처' 를 켜 두고 본문은 프로젝트를 보여 주는, 고치기 어려운 종류의 버그가 된다.
   *
   * 주소가 어느 메뉴에도 닿지 않을 때(404, `/`)는 첫 묶음을 펼친다. `groups` 는 비어 있지
   * 않다 — 위의 `nav.length === 0` 이 그 경우를 이미 걸러냈고, 묶음은 메뉴가 하나라도 있을
   * 때만 만들어진다(`readableNavGroups`).
   */
  const current = activeNavItem(profile, location.pathname)
  const activeGroup = groups.find((g) => g.id === current?.group) ?? groups[0]!
  /** 업무 워크시트는 화면을 꽉 채운다 — 2차 메뉴 판·경로 줄 없이 머리줄 바로 밑부터 시트 (팀장님 2026-11-25). */
  const full = location.pathname.startsWith('/workspace')

  const name = profile?.name || '—'

  /* 창이 열려 있으면 머리줄 단추가 배경에 가리므로 창 머리줄에도 [오류 보고] (팀장님 2026-12-16). */
  const reportInModal = (title: string) =>
    profile ? <ErrorReportButton className={`${ui.btn} ${ui.btnSm}`} locationLabel={where} windowTitle={title} /> : null

  return (
    <ModalHeaderExtra.Provider value={reportInModal}>
    <div className={styles.shell}>
      {/*
       * 아이콘 레일.
       *
       * 레일 항목을 누르면 그 묶음의 **첫 메뉴로 이동한다**. 패널만 펼치고 본문은 그대로 두는
       * 방식도 있지만, 그러면 "레일에서 고른 묶음" 과 "주소가 가리키는 묶음" 이 달라지는 상태가
       * 생긴다. 한 번 누르면 바로 일할 수 있는 화면이 나오는 쪽이 클릭도 적다.
       */}
      <nav className={styles.rail} aria-label="메뉴 묶음">
        <Link to={activeGroup.items[0]!.path} className={styles.brandmark} aria-label="처음으로">
          TMS
        </Link>

        {groups.map((group) => (
          <Link
            key={group.id}
            to={group.items[0]!.path}
            className={`${styles.railItem} ${group.id === activeGroup.id ? styles.railItemActive : ''}`}
            aria-current={group.id === activeGroup.id ? 'true' : undefined}
          >
            <Icon name={group.icon} size={20} />
            {group.label}
            <MenuBadge n={badgeForGroup(badges, group.items.map((i) => i.path))} rail />
          </Link>
        ))}

        {/* 계정 전환 — 내 정보 밑 (팀장님 2026-12-08). 전환 중에는 계정 복귀. */}
        {actingAs ? (
          <button type="button" className={`${styles.railItem} ${styles.railActAs}`} onClick={switchBack} title={`${actingAs.name} 계정으로 돌아갑니다`}>
            <Icon name="logout" size={20} />
            계정 복귀
          </button>
        ) : profile?.mayActAs ? (
          <button type="button" className={styles.railItem} onClick={() => setActAsOpen(true)} title="다른 사용자 계정으로 화면을 써 봅니다">
            <Icon name="users" size={20} />
            계정 전환
          </button>
        ) : null}
        {actAsOpen ? <ActAsDialog selfId={profile?.staffId} onClose={() => setActAsOpen(false)} /> : null}

        <div className={styles.railMe}>
          {/* 아바타는 장식이라 `aria-hidden` 이다 — 바로 아래에 이름이 글자로 있다. */}
          <div className={styles.railAvatar} aria-hidden="true">
            {name.slice(0, 1)}
          </div>
          <span className={styles.railMeName} title={name}>
            {name}
          </span>
          <span className={styles.railMeRole} title={profile?.email ?? ''}>
            {profile?.roleName || profile?.mgrId || ''}
          </span>
        </div>
      </nav>

      {/* 2차 메뉴 패널 — 열려 있는 묶음의 메뉴만. 꽉 찬 화면(업무 워크시트)과 리포트(팀장님 2026-12-18)에서는 없다. */}
      {full || activeGroup.id === 'insight' ? null : (
      <div className={styles.nav}>
        <div className={styles.navGroupLabel}>{activeGroup.label}</div>

        <ul className={styles.navList}>
          {/*
           * 키는 `path` 다. 지금은 `menuId` 도 유일하지만(대시보드 둘이 메뉴를 하나씩 가졌다),
           * `NeotmsNavItem` 에서 유일함이 **보장되는** 쪽은 경로다 — 두 항목이 한 메뉴 권한을
           * 공유하는 일은 실제로 한 번 있었고(대시보드가 둘 다 PROJECT 에 걸려 있던 동안) 또
           * 생길 수 있다. 그때 `menuId` 를 키로 두면 React 가 두 항목을 한 항목으로 보고, 둘 중
           * 하나가 사라지거나 라벨이 서로 바뀐다 — 타입도 테스트도 잡지 못하는 고장이다.
           */}
          {activeGroup.items.map((item) => (
            <li key={item.path}>
              {/* NavLink 가 활성 상태를 직접 계산한다 — 현재 경로를 따로 비교하면 상세
                  화면(/projects/123)에서 상위 메뉴의 강조가 꺼진다. */}
              <NavLink
                to={item.path}
                className={({ isActive }) =>
                  `${styles.navLink} ${isActive ? styles.navLinkActive : ''}`
                }
              >
                <span className={styles.navLabel}>
                  {item.label}
                  <MenuBadge n={badgeForPath(badges, item.path)} title={badgeTitle(badges, item.path)} />
                </span>
                <span className={styles.navHint}>{item.hint}</span>
              </NavLink>
            </li>
          ))}
        </ul>

        {/*
         * 전체 행을 보지 못하는 계정에는 그 사실을 말해 준다.
         *
         * 화면이 행을 걸러내는 것이 아니다 — 서버가 애초에 담당분만 보낸다. 그래서 이 안내가
         * 없으면 담당자는 자기 화면의 합계를 회사 전체 합계로 읽는다. 보고서에서 가장 비싼
         * 착각이다.
         */}
        {profile && !profile.seesEveryRow ? (
          <p className={styles.scopeHint}>
            <b>조회 범위</b>
            담당하는 건만 표시됩니다. 합계는 회사 전체 값이 아닙니다.
          </p>
        ) : null}
      </div>
      )}

      {/* 업무 워크시트 종류 고르기 — 시스템관리자에게만, 레일과 시트 사이에 빼꼼 (팀장님 2026-12-03). */}
      {full && isSheetAdmin(profile) ? <SheetKindSwitcher /> : null}

      <div className={styles.mainCol}>
        <header className={styles.top}>
          <span className={styles.topBrand}>
            {SERVICE_PRODUCT_NAME}
            {/* 함께 쓰는 법인 이름을 나란히 (팀장님 2026-12-29). 로그인 화면·탭 제목은 그대로. */}
            <em>{SERVICE_ORG_NAME} | 워드캣 | 제이제이커뮤니케이션즈</em>
          </span>

          <div className={styles.topRight}>
            {actingAs ? (
              <span className={styles.actAsBanner} role="status">
                계정 전환 중 — 원래 {actingAs.name}
                <button type="button" onClick={switchBack}>
                  계정 복귀
                </button>
              </span>
            ) : null}
            <span className={styles.topWho}>
              <b>{name}</b>
              {profile?.email ? ` · ${profile.email}` : ''}
            </span>
            {profile?.roleName ? <span className={styles.topPill}>{profile.roleName}</span> : null}
            {profile ? <NoticeBell className={styles.topBtn} /> : null}
            {/* 오류 보고 (팀장님 2026-12-15) — 로그아웃 왼쪽. */}
            {profile ? <ErrorReportButton className={styles.topBtn} locationLabel={where} /> : null}
            <button type="button" className={styles.topBtn} onClick={onLogout}>
              <Icon name="logout" size={14} />
              로그아웃
            </button>
          </div>
        </header>

        {/*
         * 경로 표시줄이 화면 제목을 대신한다.
         *
         * 큰 제목을 없앤 자리다. 제목이 말해 주던 것("프로젝트")은 좌측 패널에서 이미 강조되어
         * 있으므로, 같은 말을 20px 로 한 번 더 적는 대신 32px 한 줄로 '묶음 › 메뉴' 를 적는다.
         * 본문은 그만큼 위로 올라오고, 표가 한 화면에 더 들어온다.
         *
         * `aria-label` 을 붙인 `nav` 인 것은 스크린 리더 때문이다 — 지금 위치를 읽어 주는
         * 영역이라는 사실이 글자만으로는 전달되지 않는다.
         */}
        {full ? null : (
        <nav className={styles.crumb} aria-label="현재 위치">
          <span>{activeGroup.label}</span>
          {current ? (
            <>
              <span className={styles.crumbSep} aria-hidden="true">
                <Icon name="chevronRight" size={12} />
              </span>
              <span className={styles.crumbCurrent}>{current.label}</span>
            </>
          ) : null}
        </nav>
        )}

        <main className={`${styles.body} ${full ? styles.bodyFull : ''}`}>
          <Outlet />
        </main>
      </div>
    </div>
    </ModalHeaderExtra.Provider>
  )
}

/** 메뉴 숫자 배지 — 빨간 동그라미, 0 이면 없음, 99 넘으면 99+ (팀장님 2026-12-10). */
function MenuBadge({ n, rail = false, title }: { n: number; rail?: boolean; title?: string }) {
  const text = badgeText(n)
  if (!text) return null
  return (
    <span className={rail ? styles.railBadge : styles.navBadge} title={title ?? `할 일 ${n.toLocaleString('ko-KR')}건`} aria-label={`할 일 ${n}건`}>
      {text}
    </span>
  )
}
