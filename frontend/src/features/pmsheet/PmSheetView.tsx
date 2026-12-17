/**
 * 나의 업무 (개편) — 작업(JOB) 1개 = 1행인 PM 업무 시트.
 *
 * 탭:
 *   * 내 업무  — 내가 인계 받은 작업들의 시트.
 *   * 인계     — 영업 담당이 나에게 넘긴, 아직 받지 않은 작업. 배지 = 건수.
 *   * 데일리리스트 — 영업 업무 워크시트만 (팀장님 2026-12-15): 문의·견적 일지 시트 (features/salesdaily).
 *   * 완료 업무 — 내 업무에서 [아카이빙] 으로 보낸 납품 완료 행 (팀장님 2026-11-26, 읽기 전용).
 *   * 타PM 업무 — 누르면 위로 PM 목록이 펼쳐지고, 고르면 탭 줄 오른쪽에 그 PM 의 [내 업무][인계][완료 업무]
 *     묶음이 생긴다 (팀장님 2026-12-02). 여러 PM 을 함께 열 수 있고 ✕ 로 닫는다. 열어 둔 묶음은 개인 설정
 *     (prefs.view.otherPms)에 남아 새로고침 뒤에도 그대로. 고친 값·인계 받기는 그 PM 의 시트에 저장된다(휴가·대리 처리).
 *
 * 영업 업무 워크시트(`mode="sales"`, 팀장님 2026-12-03)도 이 화면이다 — 탭은 [내 업무][완료 업무][타 영업 업무].
 * 인계 탭은 없고, 타 영업 업무는 다른 영업담당자의 영업 시트(열어 둔 묶음은 prefs.view.otherSales).
 *
 * 'PO 시트(이전)' 탭은 없앴다. PO 한 건이 한 행이던 개편 전 시트이고, 이 시트가 그 일을
 * 대신한다 — 비교할 것이 없어진 뒤로는 같은 일을 하는 화면이 둘 있다는 사실만 남았다.
 */
import { SelectionStatSlot } from '@/shared/ui/SelectionStat'
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { useMyPmPrefs, usePendingHandovers, usePmStaff, useSaveOtherPms, useSheetOf } from '@/apis/pmsheet.api'
import { ERROR_HIDE_MS, ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { ArchiveSheet } from './ArchiveSheet'
import { HandoverSheet } from './HandoverSheet'
import { PmSheet } from './PmSheet'
import { SalesDailySheet } from '@/features/salesdaily/SalesDailySheet'
import { useKakaoInbox } from '@/apis/pmKakao.api'
import { KakaoInbox } from '@/features/kakao/KakaoInbox'
import { KakaoSheet } from '@/features/kakao/KakaoSheet'
import css from './PmSheet.module.css'
import type { SheetMode } from './sheetColumns'

type Kind = 'mine' | 'handover' | 'archive' | 'daily' | 'kakao'
/** 지금 보는 시트 — owner 가 null 이면 내 것, 아니면 그 PM 의 것. */
type Tab = { owner: string | null; kind: Kind }

/** PM 이름표 색 — 바탕·글자. 주황(보고 있는 묶음 테두리)·빨강(닫기)은 피했다. */
const TAG_COLORS: [string, string][] = [
  ['#e8f0fe', '#1a56c4'],
  ['#e6f4ea', '#137333'],
  ['#f3e8fd', '#7b2cbf'],
  ['#e0f2f1', '#00796b'],
  ['#fce4ec', '#c2185b'],
  ['#e8eaf6', '#3949ab'],
  ['#f1f8e9', '#558b2f'],
  ['#efebe9', '#6d4c41'],
]

const KINDS: [Kind, string][] = [
  ['mine', '내 업무'],
  ['handover', '인계'],
  // 영업 업무 워크시트만 (팀장님 2026-12-15) — 완료 업무보다 앞 (팀장님 2026-12-17: 영업 탭은 내 업무·데일리리스트·완료 업무 순).
  ['daily', '데일리리스트'],
  ['archive', '완료 업무'],
]

export function PmSheetView({ mode = 'pm' }: { mode?: SheetMode } = {}) {
  const sales = mode === 'sales'
  const kinds = sales ? KINDS.filter(([id]) => id !== 'handover') : KINDS.filter(([id]) => id !== 'daily')
  const [tab, setTab] = useState<Tab>({ owner: null, kind: 'mine' })
  /** 완료 업무에서 옮기거나 복사한 행의 자리 — 내 업무에서 굵은 테두리로 (팀장님 2026-12-15). */
  const [landed, setLanded] = useState<{ owner: string | null; positions?: number[]; jobIds?: string[] } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pickOpen, setPickOpen] = useState(false)
  const pending = usePendingHandovers(null)
  const kakaoInbox = useKakaoInbox(!sales)
  const pendingCount = (pending.data?.length ?? 0) + (kakaoInbox.data?.items.length ?? 0)
  const staff = usePmStaff(true, mode)
  const me = useSheetOf(mode, null)
  const myId = me.data?.staff.id
  const prefs = useMyPmPrefs()
  const saveOthers = useSaveOtherPms(sales ? 'otherSales' : 'otherPms')
  const saveHiddenDaily = useSaveOtherPms('hiddenDaily')
  /** 데일리리스트 탭을 숨긴 묶음 ('me' = 내 묶음) — 우클릭으로 숨기고 다시 보인다 (팀장님 2026-12-17). */
  const hiddenDaily = prefs.data?.view?.hiddenDaily ?? []
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; owner: string | null } | null>(null)
  const dailyHidden = (owner: string | null) => hiddenDaily.includes(owner ?? 'me')
  const kindsOf = (owner: string | null) => (dailyHidden(owner) ? kinds.filter(([id]) => id !== 'daily') : kinds)
  const toggleDaily = (owner: string | null) => {
    const key = owner ?? 'me'
    const hide = !hiddenDaily.includes(key)
    saveHiddenDaily.mutate(hide ? [...hiddenDaily, key] : hiddenDaily.filter((x) => x !== key))
    if (hide && tab.owner === owner && tab.kind === 'daily') setTab({ owner, kind: 'mine' })
    setTabMenu(null)
  }
  const others = (staff.data ?? []).filter((s) => s.id !== myId)
  // 열어 둔 묶음 — 직원 목록에 있는 사람만 (그만둔 사람은 저절로 빠진다).
  const opened = ((sales ? prefs.data?.view?.otherSales : prefs.data?.view?.otherPms) ?? []).filter((id) => others.some((s) => s.id === id))
  const openedKey = opened.join(',')
  const nameOf = (id: string) => others.find((s) => s.id === id)?.name ?? ''
  // 직원 목록 순서로 색을 붙인다 — 같은 사람은 늘 같은 색.
  const tagOf = (id: string) => TAG_COLORS[Math.max(0, others.findIndex((s) => s.id === id)) % TAG_COLORS.length]

  const show = (m: string) => {
    setError(null)
    setNotice(m)
    window.setTimeout(() => setNotice((n) => (n === m ? null : n)), 5000)
  }
  /** 오류 알림은 늘 저절로 사라진다 — 기본 2초 (팀장님 2026-12-03: 'not allowed by a data rule' 알림이 남아 있었다). */
  const fail = (m: string, hideMs = ERROR_HIDE_MS) => {
    setNotice(null)
    setError(m)
    window.setTimeout(() => setError((e) => (e === m ? null : e)), hideMs)
  }

  const openPm = (id: string) => {
    setPickOpen(false)
    if (!opened.includes(id)) saveOthers.mutate([...opened, id])
    setTab({ owner: id, kind: 'mine' })
  }
  const closePm = (id: string) => {
    saveOthers.mutate(opened.filter((x) => x !== id))
    if (tab.owner === id) setTab({ owner: null, kind: 'mine' })
  }
  // 지금 보던 묶음이 목록에서 사라지면(다른 창에서 닫음 등) 내 업무로 — 그리는 중에 정한다.
  const gone = !!tab.owner && !!staff.data && !!prefs.data && !openedKey.split(',').includes(tab.owner)
  const view: Tab = gone ? { owner: null, kind: 'mine' } : tab

  const openTabMenu = (e: ReactMouseEvent, owner: string | null) => {
    e.preventDefault()
    setTabMenu({ x: e.clientX, y: e.clientY, owner })
  }
  const tabs = (
    <div className={css.bottomTabs} role="tablist">
      {kindsOf(null).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={view.owner === null && view.kind === id}
          className={`${css.bottomTab} ${view.owner === null && view.kind === id ? css.bottomTabOn : ''}`}
          onClick={() => setTab({ owner: null, kind: id })}
          onContextMenu={sales ? (e) => openTabMenu(e, null) : undefined}
        >
          {label}
          {id === 'handover' && pendingCount > 0 ? <span className={css.badge}>{pendingCount}</span> : null}
        </button>
      ))}
      <OthersPicker sales={sales} open={pickOpen} setOpen={setPickOpen} loading={staff.isLoading} list={others} opened={opened} onPick={openPm} />
      {opened.map((id) => (
        <PmGroupTabs key={id} kinds={kindsOf(id)} sales={sales} staffId={id} name={nameOf(id)} tag={tagOf(id)} tab={view} onTab={setTab} onClose={() => closePm(id)} onMenu={sales ? (e) => openTabMenu(e, id) : undefined} />
      ))}
      {!sales ? (
        <button
          type="button"
          role="tab"
          aria-selected={view.kind === 'kakao'}
          className={`${css.bottomTab} ${view.kind === 'kakao' ? css.bottomTabOn : ''}`}
          onClick={() => setTab({ owner: null, kind: 'kakao' })}
          title="PM 공용시트"
        >
          카카오
        </button>
      ) : null}
      <SelectionStatSlot />
    </div>
  )

  /*
   * 화면을 꽉 채운다 (팀장님 2026-11-25): 제목·경로 줄 없이 머리줄 바로 밑부터 시트, 탭은 구글 시트처럼
   * 맨 아래. 알림은 시트를 밀어내지 않게 위에 떠 있다가 사라진다.
   */
  const owner = view.owner
  return (
    <div className={css.fullPage}>
      {/* 알림은 공용 떠 있는 알림 (팀장님 2026-12-10). */}
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
      {error ? <ErrorNotice error={new Error(error)} onDone={() => setError(null)} /> : null}

      <div className={css.fullBody}>
        {view.kind === 'mine' ? (
          <SheetPane
            key={owner ?? 'me'}
            mode={mode}
            staffId={owner}
            onNotice={show}
            onError={fail}
            toolbarStart={owner ? <OwnerBadge name={nameOf(owner)} /> : undefined}
            landed={landed && landed.owner === owner ? landed : undefined}
            onLandedSeen={() => setLanded(null)}
          />
        ) : null}
        {view.kind === 'handover' && !sales ? (
          <div className={css.handoverPane} key={owner ?? 'me'}>
            {owner ? (
              <p className={css.ownerNote}>
                <OwnerBadge name={nameOf(owner)} /> 앞으로 온 인계입니다. 여기서 받으면 {nameOf(owner)} 님의 시트로 들어갑니다.
              </p>
            ) : null}
            {!owner ? (
              <KakaoInbox
                onNotice={show}
                onError={fail}
                onAccepted={(positions) => {
                  setLanded({ owner: null, positions })
                  setTab({ owner: null, kind: 'mine' })
                }}
              />
            ) : null}
            <HandoverSheet
              staffId={owner}
              onNotice={show}
              onError={fail}
              onAccepted={(jobId) => {
                // 인계 받기 → 내 업무로 넘어가 들어온 행을 강조 (팀장님 2026-12-15).
                setLanded({ owner, jobIds: [jobId] })
                setTab({ owner, kind: 'mine' })
              }}
            />
          </div>
        ) : null}
        {view.kind === 'archive' ? <ArchiveSheet
            key={owner ?? 'me'}
            mode={mode}
            staffId={owner}
            onNotice={show}
            onError={fail}
            onLanded={(positions) => {
              setLanded({ owner, positions })
              setTab({ owner, kind: 'mine' })
            }}
          /> : null}
        {view.kind === 'kakao' && !sales ? <KakaoSheet /> : null}
        {view.kind === 'daily' && sales ? (
          <div key={owner ?? 'me'} style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
            {owner ? (
              <p className={css.ownerNote}>
                <OwnerBadge name={nameOf(owner)} /> 님의 데일리리스트입니다.
              </p>
            ) : null}
            <SalesDailySheet staffId={owner} />
          </div>
        ) : null}
      </div>

      {tabs}
      {tabMenu ? <TabMenu x={tabMenu.x} y={tabMenu.y} hidden={dailyHidden(tabMenu.owner)} onToggle={() => toggleDaily(tabMenu.owner)} onClose={() => setTabMenu(null)} /> : null}
    </div>
  )
}

/** 아래 탭 우클릭 — 그 묶음의 데일리리스트 탭 숨기기·다시 보이기 (팀장님 2026-12-17, 영업 시트). */
function TabMenu(props: { x: number; y: number; hidden: boolean; onToggle: () => void; onClose: () => void }) {
  const { onClose } = props
  useEffect(() => {
    const down = () => onClose()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', key)
    }
  }, [onClose])
  return (
    <div className={css.ctxMenu} style={{ left: Math.min(props.x, window.innerWidth - 200), top: Math.max(6, props.y - 44) }} role="menu" onMouseDown={(e) => e.stopPropagation()}>
      <button type="button" className={css.ctxItem} onClick={props.onToggle}>
        {props.hidden ? '데일리리스트 탭 보이기' : '데일리리스트 탭 숨기기'}
      </button>
    </div>
  )
}

/** 남의 시트임을 늘 알 수 있게 — 도구막대 맨 왼쪽 이름표. */
function OwnerBadge(props: { name: string }) {
  return (
    <span
      className={css.pmPick}
      style={{ display: 'inline-flex', alignItems: 'center', padding: '0 8px' }}
      title={`${props.name} 님의 시트 — 여기서 고친 값·서식은 ${props.name} 님의 시트에 저장됩니다.`}
    >
      {props.name} 님
    </span>
  )
}

/** [타PM 업무 ▴] — 누르면 위로 PM 목록이 펼쳐진다. */
function OthersPicker(props: {
  /** 영업 시트 — '타 영업 업무', 다른 영업담당자 목록. */
  sales?: boolean
  open: boolean
  setOpen: (open: boolean) => void
  loading: boolean
  list: { id: string; name: string; rows: number | string }[]
  opened: string[]
  onPick: (id: string) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const { open, setOpen } = props
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, setOpen])
  return (
    <div ref={box} className={css.pmDropWrap}>
      <button
        type="button"
        className={`${css.bottomTab} ${open ? css.bottomTabOpen : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={props.sales ? '영업담당자를 고르면 탭 줄 오른쪽에 그 사람의 영업 시트 묶음이 열립니다' : 'PM 을 고르면 탭 줄 오른쪽에 그 PM 의 시트 묶음이 열립니다'}
        onClick={() => setOpen(!open)}
      >
        {props.sales ? '타 영업 업무' : '타PM 업무'} <span style={{ fontSize: 10 }}>▴</span>
      </button>
      {open ? (
        <div className={css.pmDrop} role="menu">
          {props.loading ? <div className={css.pmDropEmpty}>직원 목록을 불러오는 중…</div> : null}
          {!props.loading && props.list.length === 0 ? <div className={css.pmDropEmpty}>{props.sales ? '다른 영업담당자가 없습니다.' : '다른 PM 이 없습니다.'}</div> : null}
          {props.list.map((s) => (
            <button key={s.id} type="button" role="menuitem" className={css.pmDropItem} onClick={() => props.onPick(s.id)}>
              <span>{s.name}</span>
              <span className={css.small}>
                {props.opened.includes(s.id) ? '열림 · ' : ''}
                {String(s.rows)}행
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** 탭 줄 오른쪽의 PM 묶음 — 이름 [내 업무][인계][완료 업무] ✕ */
function PmGroupTabs(props: {
  kinds: [Kind, string][]
  sales: boolean
  staffId: string
  name: string
  tag: [string, string]
  tab: Tab
  onTab: (t: Tab) => void
  onClose: () => void
  onMenu?: (e: ReactMouseEvent) => void
}) {
  const pending = usePendingHandovers(props.staffId)
  const count = props.sales ? 0 : (pending.data?.length ?? 0)
  const active = props.tab.owner === props.staffId
  return (
    <div className={`${css.pmGroup} ${active ? css.pmGroupOn : ''}`}>
      <span className={css.pmGroupName} style={{ background: props.tag[0], color: props.tag[1] }} onContextMenu={props.onMenu}>
        {props.name}
      </span>
      {props.kinds.map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={active && props.tab.kind === id}
          className={`${css.bottomTab} ${active && props.tab.kind === id ? css.bottomTabOn : ''}`}
          onClick={() => props.onTab({ owner: props.staffId, kind: id })}
          onContextMenu={props.onMenu}
        >
          {label}
          {id === 'handover' && count > 0 ? <span className={css.badge}>{count}</span> : null}
        </button>
      ))}
      <button
        type="button"
        className={css.pmGroupClose}
        title={`${props.name} 님 시트 묶음 닫기 (데이터는 그대로)`}
        aria-label={`${props.name} 님 시트 묶음 닫기`}
        onClick={props.onClose}
      >
        ✕
      </button>
    </div>
  )
}

/** 아래 탭 줄 높이 + 1 — 시트가 그 위에서 끝나게. */
const TAB_BAR_GAP = 35

function SheetPane(props: {
  mode: SheetMode
  staffId: string | null
  onNotice: (m: string) => void
  onError: (m: string) => void
  toolbarStart?: ReactNode
  landed?: { positions?: number[]; jobIds?: string[] }
  onLandedSeen?: () => void
}) {
  const q = useSheetOf(props.mode, props.staffId)
  if (q.isLoading) return <p style={{ padding: 16 }}>시트를 불러오는 중…</p>
  if (q.error || !q.data) return <ErrorNotice error={q.error ?? new Error('시트를 불러오지 못했습니다.')} sticky />
  return (
    <div className={css.sheetFrame}>
      <PmSheet
        key={props.staffId ?? 'me'}
        sheet={q.data}
        mode={props.mode}
        ownerId={props.staffId ?? undefined}
        onNotice={props.onNotice}
        onError={props.onError}
        toolbarStart={props.toolbarStart}
        bottomGap={TAB_BAR_GAP}
        landed={props.landed}
        onLandedSeen={props.onLandedSeen}
      />
    </div>
  )
}
