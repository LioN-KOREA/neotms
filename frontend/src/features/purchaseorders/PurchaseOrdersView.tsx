import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useProfile, usePurchaseOrders } from '@/apis/queries/neotms.query'
import { useDeletePurchaseOrder } from '@/apis/queries/neotms.mutation'
import { codeOptions, INVOICE_STATES, MONEY_STATES, PO_STATES } from '@/apis/neotms.codes'
import type { PurchaseOrderRow } from '@/apis/neotms.types'
import { LIST_PAGE_SIZE } from '@/shared/config'
import { useUrlFilters } from '@/shared/hooks/useUrlFilters'
import { hasAttribute, may } from '@/shared/permissions'
import {
  NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT,
  NEOTMS_USER_ATTRIBUTE_PM,
  NEOTMS_USER_ATTRIBUTE_SUPERUSER,
  NEOTMS_PERMISSION_PO_CREATE,
  NEOTMS_PERMISSION_PO_DELETE,
  NEOTMS_PERMISSION_PO_EMAIL,
  NEOTMS_PERMISSION_PO_UPDATE,
} from '@/apis/neotms.authorities'
import { Amount } from '@/shared/ui/Amount'
import { ErrorNotice, LoadMore, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import { StatusChip } from '@/shared/ui/StatusChip'
import { formatDate, formatTime, groupDigits, isOverdue } from '@/shared/utils/format'
import { decimalSum, krwToShow } from '@/shared/utils/money'
import { InlinePickerCell } from '@/shared/ui/InlineEditCell'
import { useRecentSearch } from '@/shared/hooks/useRecentSearch'
import { DateField } from '@/shared/ui/DateField'
import { PoRequestMailModal } from './PoRequestMailModal'
import { RecentSearchHints } from '@/shared/ui/RecentSearchHints'
import ui from '@/shared/ui/ui.module.css'
import { PoDocButtons, type PoPrintRequest } from '@/features/payment/print/PoDocButtons'
import { PoPrintModal } from '@/features/payment/print/PoPrintModal'
import { PurchaseOrderFormModal } from './PurchaseOrderFormModal'
import { tidyWordVolume } from '@/features/jobs/targetPricing'
import {
  mayChangeTranslator,
  translatorLockReason,
  TranslatorSwapModal,
} from './TranslatorSwapModal'

/**
 * 발주 목록. **이 화면의 금액이 원가다.**
 *
 * ## 지급 상태가 이 화면의 존재 이유다
 *
 * 번역가는 외부 거래처이고, 지급이 늦으면 다음 일을 받아 주지 않는다. 레거시에서 지급 누락을
 * 찾는 방법은 엑셀로 내려서 필터를 거는 것이었다 — 그래서 지급 상태·지급일 열을 세우고,
 * 미정산을 경고색으로 칠한다.
 *
 * ## 번역가가 비어 있는 발주를 드러낸다
 *
 * 번역가 없이 발주를 만들 수 있다(단가 협의 중인 상태). 그 상태로 잊히면 원가는 잡혀 있는데
 * 지급 대상이 없는 행이 남으므로, 목록에서 바로 보이게 한다.
 *
 * ## 번역가 칸만 제자리에서 고친다
 *
 * 이 화면에서 두 번 눌러 고칠 수 있는 칸은 **번역가 하나**다. 그 칸이 선택된 이유는 위 문단과
 * 같다 — 미지정 발주를 찾아 주는 화면에서 그걸 고치려면 수정 모달을 열어야 한다는 것은, 찾는
 * 일과 고치는 일을 다른 화면에 둔다는 뜻이다. 그 모달에는 환산 금액과 환율이 함께 열린다.
 *
 * 나머지 칸(납기·진행)이 프로젝트 상세에서는 제자리 수정이 되고 여기서는 아닌 것은
 * 의도다. 저쪽은 **한 프로젝트의 발주 열몇 건**을 훑으며 손보는 화면이고, 여기는 **전체 발주를
 * 조건으로 걸러 보는** 화면이다. 거른 결과를 고치면 그 행이 조건에서 빠져 눈앞에서 사라지므로
 * (진행을 '완료' 로 바꾸면 진행=진행중 필터에서 빠진다), 여기서의 제자리 수정은 "방금 무엇을
 * 고쳤는지" 를 화면에서 지운다. 번역가는 필터 대상이 아니므로 그 문제가 없다.
 */

/*
 * 검색 줄 (팀장님 2026-11-30):
 *   [시작일|마감일] [날짜 ~ 날짜] [승인|미승인|전체] [‹ PRCODE ▾ ›] [찾을 말] [검색]  (+ 진행·계산서·지급)
 *   * PM 유저(담당PM 속성)는 기본으로 **내가 발행한 PO**(PO 담당PM = 나)만, 'PO 전체 보기' 토글로 전체.
 *   * 승인 기본값: 모두 '미승인', 경영지원부는 '승인'.
 *   * PM 유저에게는 계산서·지급 조건과 지급 열을 숨긴다 (경영지원부·시스템관리자를 겸하면 보인다).
 * 빈 값('')은 '기본값' 이다 — 주소에 아무것도 없을 때 위 기본값을 쓰고, 고른 것만 주소에 남는다.
 */
const FILTER_KEYS = ['field', 'term', 'dateKind', 'from', 'to', 'approved', 'scope', 'state', 'invoiceState', 'moneyState'] as const

type SearchField = 'prjCode' | 'pm' | 'translator'
const SEARCH_FIELDS: { value: SearchField; label: string }[] = [
  { value: 'prjCode', label: 'PRCODE' },
  { value: 'pm', label: '담당PM' },
  { value: 'translator', label: '번역가' },
]
const asField = (v: string): SearchField => (v === 'pm' || v === 'translator' ? v : 'prjCode')
/** 시작일·마감일 토글 색 — 서로 다르게 (팀장님 2026-11-30). */
const DATE_KIND_COLOR = { start: '#1a73e8', due: '#EC9820' } as const

export function PurchaseOrdersView() {
  const { data: profile } = useProfile()
  const { filters, setFilters, resetFilters, activeCount } = useUrlFilters(FILTER_KEYS)

  const isFinance = hasAttribute(profile, NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT) || hasAttribute(profile, NEOTMS_USER_ATTRIBUTE_SUPERUSER)
  /** 시스템관리자 역할 — 지급 열·계산서·지급 조건을 본다 (팀장님 2026-11-30, 속성이 아니라 역할). */
  const isAdminRole = profile?.roleCode === 'NEOTMS_SYSADMIN'
  /** PM 유저 — 담당PM 속성이 있고 경영지원부·시스템관리자(속성·역할)가 아닌 사람. */
  const isPmUser = hasAttribute(profile, NEOTMS_USER_ATTRIBUTE_PM) && !isFinance && !isAdminRole
  const approvedDefault = isFinance ? 'true' : 'false'
  const approved = filters.approved || approvedDefault
  /** 내 PO만 볼지 — PM 유저의 기본값. */
  const mineOnly = isPmUser && !!profile?.staffId && filters.scope !== 'all'
  const dateKind = filters.dateKind === 'start' ? 'start' : 'due'

  const [draft, setDraft] = useState({
    field: asField(filters.field),
    term: filters.term,
    from: filters.from,
    to: filters.to,
    state: filters.state,
    invoiceState: filters.invoiceState,
    moneyState: filters.moneyState,
  })
  const [editing, setEditing] = useState<PurchaseOrderRow | null | undefined>(undefined)
  const [notice, setNotice] = useState<string | null>(null)
  /** 지금 뽑으려는 PO 문서와 그 서식. 모달은 화면 밑단에 하나만 둔다 — `PoDocButtons` 주석. */
  const [printing, setPrinting] = useState<PoPrintRequest | null>(null)
  /** 번역가를 바꾸려고 연 발주. `printing` 과 같은 이유로 행이 아니라 화면이 들고 있다. */
  const [swapping, setSwapping] = useState<PurchaseOrderRow | null>(null)

  const posQuery = usePurchaseOrders({
    limit: LIST_PAGE_SIZE,
    searchField: filters.term ? asField(filters.field) : undefined,
    searchTerm: filters.term || undefined,
    approved: approved === 'all' ? undefined : approved,
    pmId: mineOnly ? profile?.staffId : undefined,
    ...(dateKind === 'start'
      ? { startFrom: filters.from || undefined, startTo: filters.to || undefined }
      : { dueFrom: filters.from || undefined, dueTo: filters.to || undefined }),
    state: filters.state || undefined,
    invoiceState: isPmUser ? undefined : filters.invoiceState || undefined,
    moneyState: isPmUser ? undefined : filters.moneyState || undefined,
  })
  const deletePo = useDeletePurchaseOrder()

  const rows = useMemo(() => posQuery.data?.pages.flatMap((p) => p.items) ?? [], [posQuery.data])

  /**
   * 화면에 올라온 행들의 원화 환산 원가 합계. 전체 합계가 아니라는 사실을 라벨에 쓴다.
   *
   * 저장된 금액이 아니라 **지금 시점의 가치**를 더한다 — 이유는 `krwToShow` 에 적혀 있다.
   */
  const cost = useMemo(
    () => decimalSum(rows.map((r) => krwToShow(r.poPriceKrw, r.poPriceKsum))),
    [rows],
  )

  const mayCreate = may(profile, NEOTMS_PERMISSION_PO_CREATE)
  const mayUpdate = may(profile, NEOTMS_PERMISSION_PO_UPDATE)
  const mayDelete = may(profile, NEOTMS_PERMISSION_PO_DELETE)

  // 이 화면의 최근 검색어. scope 는 이 화면의 라우트 경로다.
  const recent = useRecentSearch('purchase-orders')
  const [mailing, setMailing] = useState<PurchaseOrderRow | null>(null)
  /*
   * 의뢰 메일을 보낼 수 있는가. 수정 권한과 별개다 — 발주서를 고치는 일과 회사 밖으로 파일을
   * 내보내는 일은 다른 결정이고, 그래서 `NEOTMS_PERMISSION_PO_EMAIL` 이 따로 있다. 이 권한은
   * 기능이 없던 동안 아무에게도 부여되지 않았으므로, 처음 쓰려면 역할 관리에서 켜야 한다.
   */
  const mayMail = may(profile, NEOTMS_PERMISSION_PO_EMAIL)

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    // 제출이 곧 '이 말로 검색하겠다' 다. 입력 중에 기록하면 한 단어의 접두사들이
    // 다섯 칸을 모두 차지한다 — useRecentSearch 의 주석 참고.
    recent.record(draft.term)
    setFilters({ ...draft, field: draft.field === 'prjCode' ? '' : draft.field })
  }

  const onReset = () => {
    setDraft({ field: 'prjCode', term: '', from: '', to: '', state: '', invoiceState: '', moneyState: '' })
    resetFilters()
  }

  /** 찾을 칸 ‹ › — PRCODE → 담당PM → 번역가 → PRCODE. */
  const cycleField = (dir: 1 | -1) =>
    setDraft((p) => {
      const i = SEARCH_FIELDS.findIndex((f) => f.value === p.field)
      return { ...p, field: SEARCH_FIELDS[(i + dir + SEARCH_FIELDS.length) % SEARCH_FIELDS.length]!.value }
    })
  /** 토글은 바로 적용한다 (날짜·찾을 말은 [검색] 으로). 기본값이면 주소에서 지운다. */
  const setToggle = (key: 'approved' | 'scope' | 'dateKind', value: string, fallback: string) =>
    setFilters({ [key]: value === fallback ? '' : value })

  const onDelete = async (row: PurchaseOrderRow) => {
    // PO명 은 화면에서 빠졌으므로 코드가 그 PO를 가리키는 유일한 이름이다.
    const label = row.poCode
    if (
      !window.confirm(
        `${label} PO를 삭제할까요?`,
      )
    ) {
      return
    }
    await deletePo.mutateAsync(row.id)
    setNotice(`PO [${label}]를 삭제했습니다.`)
  }

  return (
    <div className={ui.page}>
      {/* 제목은 셸의 경로 표시줄이 들고 있다 — NeotmsApp.module.css 의 `.crumb` 주석. */}
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          작업을 번역가에게 맡긴 건입니다. 원화 환산 합계가 이 시스템의 <b>원가</b>입니다.
        </p>
        {mayCreate ? (
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => setEditing(null)}
          >
            <Icon name="plus" size={13} />
            PO 등록
          </button>
        ) : null}
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      <ErrorNotice error={deletePo.error} />

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>{rows.length}건 표시{mineOnly ? ' · 내가 발행한 PO' : ''}</span>
          {isPmUser && profile?.staffId ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnSm} ${mineOnly ? ui.btnGhost : ui.btnPrimary}`}
              aria-pressed={!mineOnly}
              title={mineOnly ? '모든 PO 를 봅니다 (볼 권한이 있는 것)' : '내가 발행한 PO(PO 담당PM = 나)만 봅니다'}
              onClick={() => setToggle('scope', mineOnly ? 'all' : 'mine', 'mine')}
            >
              PO 전체 보기 {mineOnly ? 'OFF' : 'ON'}
            </button>
          ) : null}
          <span className={ui.spacer} />
          <span className={ui.hint}>
            표시된 {cost.counted}건 원가 합계 <Amount value={cost.total} kind="cost" />
            {cost.skipped > 0 ? ` · 금액 미입력 ${cost.skipped}건 제외` : ''}
          </span>
        </div>

        <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
          {/* 시작일 / 마감일 — 색이 다른 토글 */}
          <div className={ui.filterField}>
            <span className={ui.label}>기준</span>
            <span className={ui.jobTabs} role="group" aria-label="날짜 기준">
              {(['start', 'due'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`${ui.jobTab} ${dateKind === k ? ui.jobTabOn : ''}`}
                  style={dateKind === k ? { background: DATE_KIND_COLOR[k], color: '#fff' } : { color: DATE_KIND_COLOR[k] }}
                  aria-pressed={dateKind === k}
                  onClick={() => setToggle('dateKind', k, 'due')}
                >
                  {k === 'start' ? '시작일' : '마감일'}
                </button>
              ))}
            </span>
          </div>

          <div className={ui.poDateRange}>
            <DateField id="of-from" label={`${dateKind === 'start' ? '시작일' : '마감일'} 부터`} value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} />
            <DateField id="of-to" label="까지" value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} />
          </div>

          <div className={ui.filterField}>
            <span className={ui.label}>승인</span>
            <span className={ui.jobTabs} role="group" aria-label="승인 여부">
              {(
                [
                  ['true', '승인'],
                  ['false', '미승인'],
                  ['all', '전체'],
                ] as const
              ).map(([value, name]) => (
                <button
                  key={value}
                  type="button"
                  className={`${ui.jobTab} ${approved === value ? ui.jobTabOn : ''}`}
                  aria-pressed={approved === value}
                  onClick={() => setToggle('approved', value, approvedDefault)}
                >
                  {name}
                </button>
              ))}
            </span>
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="of-field">
              찾을 칸
            </label>
            {/* ‹ › 는 드롭다운 칸 안에 — 업무 시트 진행 상태 칸처럼 (팀장님 2026-12-01). */}
            <span className={ui.poFieldPick}>
              <select
                id="of-field"
                className={`${ui.select} ${ui.poFieldSelect}`}
                value={draft.field}
                onChange={(e) => setDraft((p) => ({ ...p, field: asField(e.target.value) }))}
              >
                {SEARCH_FIELDS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
              <button type="button" className={`${ui.poFieldStep} ${ui.poFieldPrev}`} title="이전 칸" aria-label="이전 칸" onClick={() => cycleField(-1)}>
                ‹
              </button>
              <button type="button" className={`${ui.poFieldStep} ${ui.poFieldNext}`} title="다음 칸" aria-label="다음 칸" onClick={() => cycleField(1)}>
                ›
              </button>
            </span>
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="of-q">
              검색어
            </label>
            <input
              id="of-q"
              className={`${ui.input} ${ui.searchInput}`}
              type="search"
              placeholder={`${SEARCH_FIELDS.find((f) => f.value === draft.field)?.label ?? ''} 일부`}
              value={draft.term}
              onChange={(e) => setDraft((p) => ({ ...p, term: e.target.value }))}
              list="of-q-recent"
              autoComplete="off"
            />
            <RecentSearchHints id="of-q-recent" recent={recent} clearable={false} />
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="of-state">
              진행 상태
            </label>
            <select
              id="of-state"
              className={ui.select}
              value={draft.state}
              onChange={(e) => setDraft((p) => ({ ...p, state: e.target.value }))}
            >
              <option value="">전체</option>
              {codeOptions(PO_STATES, draft.state).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {isPmUser ? null : (
          <>
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="of-invoice">
              계산서
            </label>
            <select
              id="of-invoice"
              className={ui.select}
              value={draft.invoiceState}
              onChange={(e) => setDraft((p) => ({ ...p, invoiceState: e.target.value }))}
            >
              <option value="">전체</option>
              {codeOptions(INVOICE_STATES, draft.invoiceState).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="of-money">
              지급
            </label>
            <select
              id="of-money"
              className={ui.select}
              value={draft.moneyState}
              onChange={(e) => setDraft((p) => ({ ...p, moneyState: e.target.value }))}
            >
              <option value="">전체</option>
              {codeOptions(MONEY_STATES, draft.moneyState).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          </>
          )}

          <div className={ui.spacer} />

          {/* 검색 옆에 늘 [초기화] (팀장님 2026-12-01) — 날짜·찾을 칸·검색어·상태와 토글을 기본값으로. */}
          <div className={ui.poSearchActions}>
            <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
              검색
            </button>
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost}`}
              onClick={onReset}
              title={activeCount > 0 ? `걸린 조건 ${String(activeCount)}개를 모두 풉니다` : '검색 조건을 처음 상태로'}
            >
              초기화
            </button>
          </div>
        </form>

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                {/* 열 순서 (팀장님 2026-12-01): PO코드 / 작업코드 / 담당PM / 번역가 / 프로젝트명 / 시작일 / 마감일 / 물량 / 단가 / 총액 / 상태 / 승인 날짜. 지급 열은 뺐다. */}
                <th>PO코드</th>
                <th>작업코드</th>
                <th>담당PM</th>
                <th>번역가</th>
                <th>프로젝트명</th>
                <th>시작일</th>
                <th>마감일</th>
                <th>물량</th>
                <th>단가</th>
                <th>총액</th>
                <th>상태</th>
                <th>승인 날짜</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <TableState
                isLoading={posQuery.isLoading}
                error={posQuery.error}
                isEmpty={rows.length === 0}
                emptyText={
                  activeCount > 0
                    ? '조건에 맞는 PO가 없습니다.'
                    : '등록된 PO가 없습니다.'
                }
                colSpan={13}
              />
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className={ui.cellMono}>{row.poCode}</td>
                  <td className={ui.cellMono} title={row.jobName ?? undefined}>{row.jobCode || '-'}</td>
                  <td>{row.poPmName || '-'}</td>
                  {/*
                   * 두 번 눌러 번역가를 바꾼다. 비활성 조건과 그 이유는 `TranslatorSwapModal` 이
                   * 들고 있다 — 이 칸과 대화상자가 **같은 함수**로 판단해야 "눌리는데 저장이
                   * 안 된다" 가 생기지 않는다.
                   */}
                  <InlinePickerCell
                    editable={mayUpdate && !deletePo.isPending && mayChangeTranslator(row)}
                    title={translatorLockReason(row) ?? '두 번 눌러 번역가 변경'}
                    onOpen={() => setSwapping(row)}
                  >
                    {row.poTranName ? (
                      row.poTranName
                    ) : (
                      // 지급 대상이 없는 발주. 위 주석 참고.
                      <span className={`${ui.badge} ${ui.badgeWarn}`}>미지정</span>
                    )}
                  </InlinePickerCell>
                  <td>
                    <Link className={ui.btnLink} to={`/projects/${row.projectId}`} title={row.prjCode ?? undefined}>
                      {row.prjName || row.prjCode || '프로젝트'}
                    </Link>
                  </td>
                  <td className={ui.cellMuted}>
                    {formatDate(row.poSday)}
                    {row.poSdayTime ? <div>{formatTime(row.poSdayTime)}</div> : null}
                  </td>
                  <td
                    className={
                      isOverdue(row.poEday) && row.poState !== '완료' && row.poState !== '취소'
                        ? ui.amountNeg
                        : ui.cellMuted
                    }
                  >
                    {formatDate(row.poEday)}
                    {row.poEdayTime ? <div>{formatTime(row.poEdayTime)}</div> : null}
                  </td>
                  {/*
                   * 물량/단가. **비언어 발주에서는 두 줄 모두 `-` 다.** 분기를 쓰지 않은 것이
                   * 아니라, 분기가 필요 없다 — 네 값 모두 `po_detail_linguistic` 의 컬럼이므로
                   * (db/012_job_pricing.sql) MICE·IMC 발주에는 그 행이 없고 서버가 null 을
                   * 돌려준다. 그 발주의 금액은 다음 열(원가)에 있다.
                   */}
                  <td className={ui.cellMuted}>
                    {/* 단위가 단어면 끝자리 .00 을 뺀다 (팀장님 2026-11-30). */}
                    {row.poVolume ? `${groupDigits(tidyWordVolume(row.poVolume, row.poUnitCode ?? ''))} ${row.poUnitCode ?? ''}` : '-'}
                  </td>
                  <td className={ui.cellMuted}>
                    <Amount value={row.poPrice} coinCode={row.poCoinCode} />
                  </td>
                  {/* 총액: 원화(위 합계와 같은 값). 외화 발주면 그 통화 합계를 아래 작게. */}
                  <td>
                    <Amount value={krwToShow(row.poPriceKrw, row.poPriceKsum)} kind="cost" />
                    {row.poCoinCode && row.poCoinCode !== 'KRW' && row.poPriceSum ? (
                      <div className={ui.cellMuted}>
                        <Amount value={row.poPriceSum} coinCode={row.poCoinCode} />
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <StatusChip value={row.poState} />
                  </td>
                  <td className={ui.cellMuted}>
                    {row.poApproved ? formatDate(row.poApprovedAt) : <span className={`${ui.badge} ${ui.badgeWarn}`}>미승인</span>}
                  </td>
                  <td>
                    <div className={ui.rowActions}>
                      {/*
                       * 국 / 영 두 버튼. 레거시 PO 목록의 두 링크를 되돌린 것이고, 미승인
                       * PO 에서 비활성인 이유까지 전부 `PoDocButtons` 에 적혀 있다.
                       */}
                      <PoDocButtons po={row} onPick={setPrinting} />
                      {mayMail ? (
                        <button
                          type="button"
                          className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                          onClick={() => setMailing(row)}
                          /*
                           * 미승인 PO 에서는 누를 수 없다. 출력 버튼과 같은 규칙이고
                           * (`PoDocButtons`), 이유도 같다 — 승인이 금액을 확정하는 행위이고,
                           * 이 메일은 그 금액의 일을 시작하라고 번역가에게 알리는 것이다.
                           */
                          disabled={!row.poApproved}
                          title={
                            row.poApproved
                              ? '번역가에게 의뢰 메일을 보냅니다.'
                              : '승인된 PO 만 의뢰 메일을 보낼 수 있습니다.'
                          }
                        >
                          의뢰메일
                        </button>
                      ) : null}
                      {mayUpdate ? (
                        <button
                          type="button"
                          className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                          onClick={() => setEditing(row)}
                        >
                          수정
                        </button>
                      ) : null}
                      {mayDelete ? (
                        <button
                          type="button"
                          className={`${ui.btn} ${ui.btnDanger} ${ui.btnSm}`}
                          onClick={() => void onDelete(row)}
                          disabled={deletePo.isPending}
                        >
                          삭제
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <LoadMore
          hasNextPage={!!posQuery.hasNextPage}
          isFetchingNextPage={posQuery.isFetchingNextPage}
          onClick={() => void posQuery.fetchNextPage()}
        />
      </div>

      {editing !== undefined ? (
        <PurchaseOrderFormModal
          purchaseOrder={editing}
          onClose={() => setEditing(undefined)}
          onSaved={setNotice}
        />
      ) : null}

      {mailing ? (
        <PoRequestMailModal
          po={mailing}
          onClose={() => setMailing(null)}
          onSent={setNotice}
        />
      ) : null}

      {printing ? (
        <PoPrintModal
          po={printing.po}
          lang={printing.lang}
          onClose={() => setPrinting(null)}
        />
      ) : null}

      {swapping ? (
        <TranslatorSwapModal
          purchaseOrder={swapping}
          onClose={() => setSwapping(null)}
          onSaved={setNotice}
        />
      ) : null}
    </div>
  )
}
