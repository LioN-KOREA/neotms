import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useProfile, usePurchaseOrders } from '@/apis/queries/neotms.query'
import { useApprovePurchaseOrder, useCreatePurchaseOrder, useDeletePurchaseOrder } from '@/apis/queries/neotms.mutation'
import { duplicatePurchaseOrderInput } from './poDuplicate'
import { downloadPurchaseOrders } from '@/features/payment/print/downloadPos'
import { useRowSelection } from '@/shared/hooks/useRowSelection'
import { describeBulk, runSequential } from '@/shared/utils/bulk'
import { ALL_ALREADY_APPROVED, approvalPrompt, unapprovedOf } from '@/features/payment/poBulkApprove'
import { codeOptions, INVOICE_STATES, MONEY_STATES, PO_STATE_CANCELLED, PO_STATES } from '@/apis/neotms.codes'
import type { PurchaseOrderRow } from '@/apis/neotms.types'
import { LIST_PAGE_SIZE } from '@/shared/config'
import { useUrlFilters } from '@/shared/hooks/useUrlFilters'
import { isFinanceView, isPmUser as checkPmUser, may } from '@/shared/permissions'
import {
  NEOTMS_PERMISSION_PO_APPROVE,
  NEOTMS_PERMISSION_PO_CREATE,
  NEOTMS_PERMISSION_PO_DELETE,
  NEOTMS_PERMISSION_PO_EMAIL,
  NEOTMS_PERMISSION_PO_UPDATE,
} from '@/apis/neotms.authorities'
import { Amount } from '@/shared/ui/Amount'
import { ErrorNotice, LoadMore, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import { StatusChip } from '@/shared/ui/StatusChip'
import { addDays, dayOfThisMonthKst, formatDate, formatTime, isOverdue, todayKst } from '@/shared/utils/format'
import { tidyNumber } from '@/features/projects/handoverState'
import { decimalSum, krwToShow } from '@/shared/utils/money'
import { InlinePickerCell } from '@/shared/ui/InlineEditCell'
import { useRecentSearch } from '@/shared/hooks/useRecentSearch'
import { DateField } from '@/shared/ui/DateField'
import { DateKindToggle, SearchFieldPick } from '@/shared/ui/SearchFieldPick'
import { searchHint } from '@/shared/utils/searchHint'
import { PoRequestMailModal } from './PoRequestMailModal'
import { ExpenseDocumentModal } from './ExpenseDocumentModal'
import { PoApprovalModal } from './PoApprovalModal'
import { RecentSearchHints } from '@/shared/ui/RecentSearchHints'
import ui from '@/shared/ui/ui.module.css'
import { PoDocButtons, type PoPrintRequest } from '@/features/payment/print/PoDocButtons'
import { PoPrintModal } from '@/features/payment/print/PoPrintModal'
import { PurchaseOrderFormModal } from './PurchaseOrderFormModal'
import { askConfirm, askConfirmText, showAlert } from '@/shared/ui/dialogs'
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

// 검색 분류 — '전체' 가 기본(모든 칸에서 찾기, 팀장님 2026-12-01).
type SearchField = 'all' | 'prjCode' | 'pm' | 'translator'
const SEARCH_FIELDS: { value: SearchField; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'prjCode', label: 'PRCODE' },
  { value: 'pm', label: '담당PM' },
  { value: 'translator', label: '번역가' },
]
const asField = (v: string): SearchField => SEARCH_FIELDS.find((f) => f.value === v)?.value ?? 'all'

/** 날짜 칸 아래 단추 (팀장님 2026-12-02) — 부터: 오늘 · +1 · 1일 · 16일 / 까지: 오늘 · +1 · 15일 · 말일. n일은 이번 달. */
const plusOne = (v: string) => addDays(v || todayKst(), 1)

export function PurchaseOrdersView() {
  const { data: profile } = useProfile()
  const { filters, setFilters, resetFilters, activeCount } = useUrlFilters(FILTER_KEYS)

  const isFinance = isFinanceView(profile)
  /** PM 유저 — 세부 권한 'PM 화면' 이 있고 경영지원부 화면 권한자·시스템관리자가 아닌 사람 (db/051). */
  const isPmUser = checkPmUser(profile)
  const approvedDefault = isFinance ? 'true' : 'false'
  const approved = filters.approved || approvedDefault
  /** 내 PO만 볼지 — PM 유저의 기본값. */
  const mineOnly = isPmUser && !!profile?.staffId && filters.scope !== 'all'
  // 기본은 시작일 (팀장님 2026-12-02) — 주소에 dateKind=due 가 있을 때만 마감일.
  const dateKind = filters.dateKind === 'due' ? 'due' : 'start'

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
  const approve = useApprovePurchaseOrder()
  const createPo = useCreatePurchaseOrder()
  const [downloading, setDownloading] = useState(false)
  /** [다운로드] — 고른 PO 를 PDF 로(여러 건은 zip) 받는다 (팀장님 2026-12-17). */
  const onDownload = async () => {
    if (sel.selected.length === 0) {
      await showAlert({ title: '다운로드', message: '다운로드할 PO 를 먼저 선택해 주세요.', detail: '목록 왼쪽의 선택 칸에서 하나 또는 여러 개를 고를 수 있습니다.' })
      return
    }
    setDownloading(true)
    try {
      const name = await downloadPurchaseOrders(sel.selected)
      setNotice(`PO ${String(sel.selected.length)}건을 내려받았습니다 — ${name}`)
    } catch (e) {
      setBulkError(e)
    } finally {
      setDownloading(false)
    }
  }
  /** [복사] — 같은 내용에 PO 코드만 새로 만든 PO 한 건 (팀장님 2026-12-17). 승인·세금계산서·지급 기록은 복사되지 않는다. */
  const onCopy = async (row: PurchaseOrderRow) => {
    if (!(await askConfirmText(`PO [${row.poCode}] 를 복사할까요?\n새 PO 코드로 같은 내용의 PO 가 하나 더 생깁니다. 승인·지급 기록은 복사되지 않고, 새 PO 는 미승인으로 시작합니다.`, { title: 'PO 복사', confirmLabel: '복사' }))) return
    const made = await createPo.mutateAsync(duplicatePurchaseOrderInput(row))
    setNotice(`PO [${row.poCode}] 를 복사했습니다 — 새 PO ${made.poCode}`)
  }

  const rows = useMemo(() => posQuery.data?.pages.flatMap((p) => p.items) ?? [], [posQuery.data])
  /** 선택 열 (팀장님 2026-12-02) — 하나 또는 여럿. 승인/미승인 단추가 이것을 쓴다. */
  const sel = useRowSelection(rows)
  const [bulkError, setBulkError] = useState<unknown>(null)
  /* 품의 올리기(2026-12-10) — 결제 화면과 같은 기능, 같은 창. PO 한 건이든 여러 건이든 문서 하나다. */
  const [expenseDoc, setExpenseDoc] = useState<readonly PurchaseOrderRow[] | null>(null)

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
  /** 금액 승인 권한 — 승인·정산 화면과 같은 권한. */
  const mayApprove = may(profile, NEOTMS_PERMISSION_PO_APPROVE)

  // 이 화면의 최근 검색어. scope 는 이 화면의 라우트 경로다.
  const recent = useRecentSearch('purchase-orders')
  const [mailing, setMailing] = useState<PurchaseOrderRow | null>(null)
  /** 품의 기안 (팀장님 2026-12-14) — 줄의 [품의]. 언어 및 통번역은 품의서(1431), IMC·MICE 는 품의서(지출/예산). */
  const [approvalOf, setApprovalOf] = useState<string | null>(null)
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
    setFilters({ ...draft, field: draft.field === 'all' ? '' : draft.field })
  }

  const onReset = () => {
    setDraft({ field: 'all', term: '', from: '', to: '', state: '', invoiceState: '', moneyState: '' })
    resetFilters()
  }

  /*
   * 날짜 단추 (팀장님 2026-12-02). 반달 단추는 짝을 함께 채운다 — 부터 1일 ↔ 까지 15일, 부터 16일 ↔ 까지 말일.
   * `pick` 은 누른 칸의 값을 돌려주고, 짝 칸은 여기서 바로 채운다.
   */
  /* 1일·16일·15일·말일은 누른 칸에 들어 있는 날짜의 달 기준, 비어 있으면 오늘의 달 (팀장님 2026-12-07). */
  const half = (first: boolean, base: string) => {
    const b = /^\d{4}-\d{2}-\d{2}$/.test(base) ? base : todayKst()
    return { from: dayOfThisMonthKst(first ? 1 : 16, b), to: dayOfThisMonthKst(first ? 15 : 'last', b) }
  }
  /* 반달 단추를 누르면 짝(1일↔15일, 16일↔말일)을 두 칸 모두 잠깐 같은 색으로 (팀장님 2026-12-16). 새로 누를 때마다 시간을 다시 잰다. */
  const [flash, setFlash] = useState<{ first: boolean } | null>(null)
  useEffect(() => {
    if (!flash) return
    const t = window.setTimeout(() => setFlash(null), 800)
    return () => window.clearTimeout(t)
  }, [flash])
  const pairTo = (first: boolean) => (v: string) => {
    setFlash({ first })
    const h = half(first, v)
    setDraft((p) => ({ ...p, to: h.to }))
    return h.from
  }
  const pairFrom = (first: boolean) => (v: string) => {
    setFlash({ first })
    const h = half(first, v)
    setDraft((p) => ({ ...p, from: h.from }))
    return h.to
  }
  const fromQuick = [
    { label: '오늘', pick: () => todayKst() },
    { label: '+1', pick: plusOne },
    { label: '1일', pick: pairTo(true) },
    { label: '16일', pick: pairTo(false) },
  ]
  const toQuick = [
    { label: '오늘', pick: () => todayKst() },
    { label: '+1', pick: plusOne },
    { label: '15일', pick: pairFrom(true) },
    { label: '말일', pick: pairFrom(false) },
  ]

  /** [내 PO] — 검색분류 '담당PM', 검색어 = 내 이름으로 바로 검색 (팀장님 2026-12-02). */
  const myName = profile?.name?.trim() ?? ''
  const onMine = () => {
    if (!myName) return
    const next = { ...draft, field: 'pm' as SearchField, term: myName }
    setDraft(next)
    setFilters({ ...next })
  }

  /*
   * 선택한 PO 승인 / 미승인 (팀장님 2026-12-02). 고른 것이 없으면 안내 창.
   * 이미 그 상태인 PO 는 건너뛴다 — 확인 창의 건수가 실제로 바뀌는 건수다.
   * 미승인은 이미 번역가에게 보낸 PO 문서를 무효로 만들 수 있어 경고 창으로 한 번 더 묻는다.
   */
  const onBulkApproval = async (next: boolean) => {
    const verb = next ? '승인' : '미승인'
    if (sel.selected.length === 0) {
      await showAlert({ title: verb, message: `${verb}할 PO 를 먼저 선택해 주세요.`, detail: '목록 왼쪽의 선택 칸에서 하나 또는 여러 개를 고를 수 있습니다.' })
      return
    }
    const chosen = next ? unapprovedOf(sel.selected) : sel.selected.filter((r) => r.poApproved)
    if (chosen.length === 0) {
      setNotice(next ? ALL_ALREADY_APPROVED : '선택한 PO 는 모두 이미 미승인 상태입니다.')
      return
    }
    const skipped = sel.selected.length - chosen.length
    const ok = next
      ? await askConfirmText(approvalPrompt(chosen, sel.selected.length), { title: '선택 승인', confirmLabel: '승인' })
      : await askConfirmText(
          [
            `선택한 PO ${String(chosen.length)}건의 승인을 해제할까요?`,
            skipped > 0 ? `이미 미승인인 ${String(skipped)}건은 그대로 둡니다.` : '',
            '이미 번역가에게 발송된 PO 문서라면, 해제한 사실을 따로 알려야 합니다. 해제된 PO는 출력도 정산도 할 수 없습니다.',
          ]
            .filter(Boolean)
            .join('\n'),
          { title: '선택 미승인', confirmLabel: '미승인', tone: 'warn' },
        )
    if (!ok) return
    setBulkError(null)
    const result = await runSequential(chosen, (row) => approve.mutateAsync({ id: row.id, input: { approved: next } }))
    setBulkError(result.firstError)
    setNotice(describeBulk(result, chosen.length, verb))
    sel.clear()
  }

  /** 토글은 바로 적용한다 (날짜·찾을 말은 [검색] 으로). 기본값이면 주소에서 지운다. */
  const setToggle = (key: 'approved' | 'scope' | 'dateKind', value: string, fallback: string) =>
    setFilters({ [key]: value === fallback ? '' : value })

  const onDelete = async (row: PurchaseOrderRow) => {
    // PO명 은 화면에서 빠졌으므로 코드가 그 PO를 가리키는 유일한 이름이다.
    const label = row.poCode
    if (
      !(await askConfirm({ title: 'PO 삭제', message: `${label} PO를 삭제할까요?`, confirmLabel: '삭제', tone: 'danger' }))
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
      <ErrorNotice error={bulkError} />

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
          {/* 시작일 / 마감일 토글 + 밑에 [검색 조건 초기화] (팀장님 2026-12-02) */}
          <DateKindToggle value={dateKind} onChange={(k) => setToggle('dateKind', k, 'start')} onReset={onReset} resetTitle={activeCount > 0 ? `걸린 조건 ${String(activeCount)}개를 모두 풉니다` : '검색 조건을 처음 상태로'} />

          <div className={ui.poDateRange}>
            <DateField id="of-from" label="날짜 범위" value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} quick={fromQuick} flash={flash ? (flash.first ? '1일' : '16일') : null} />
            <DateField id="of-to" label="까지" quietLabel value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} quick={toQuick} flash={flash ? (flash.first ? '15일' : '말일') : null} />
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
            {/* 검색 분류 위, 검색어 아래로 한 칸에 쌓는다 (팀장님 2026-12-01). */}
            <label className={ui.label} htmlFor="of-field">
              검색분류·검색어
            </label>
            <div className={`${ui.searchStack} ${ui.searchStackPo}`}>
              {/* 분류 드롭다운 60% + [내 PO] — 둘을 합친 폭 = 검색어 칸 폭 (팀장님 2026-12-02) */}
              <div className={ui.searchPickRow}>
                <SearchFieldPick id="of-field" value={draft.field} fields={SEARCH_FIELDS} onChange={(v) => setDraft((p) => ({ ...p, field: v }))} />
                <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.myPoBtn}`} onClick={onMine} disabled={!myName} title={myName ? `담당PM '${myName}' 으로 검색합니다` : '내 이름을 알 수 없습니다'}>
                  내 PO
                </button>
              </div>
              <input
                id="of-q"
                aria-label="검색어"
                className={`${ui.input} ${ui.searchInput}`}
                type="search"
                placeholder={searchHint(SEARCH_FIELDS, draft.field)}
                value={draft.term}
                onChange={(e) => setDraft((p) => ({ ...p, term: e.target.value }))}
                list="of-q-recent"
                autoComplete="off"
              />
              <RecentSearchHints id="of-q-recent" recent={recent} clearable={false} />
            </div>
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

          {/* 검색 옆에 늘 [초기화] (팀장님 2026-12-01) — 날짜·검색 분류·검색어·상태와 토글을 기본값으로. */}
          {/* [검색] 오른쪽에 선택한 PO [승인][미승인] (팀장님 2026-12-02) — 금액 승인 권한이 있을 때. */}
          <div className={ui.poSearchActions}>
            <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
              조회
            </button>
            <button type="button" className={ui.btn} disabled={downloading} onClick={() => void onDownload()} title="선택한 PO 를 PDF 로 받습니다 (여러 건은 zip 하나로)">
              {downloading ? '만드는 중…' : '다운로드'}
              {!downloading && sel.selected.length > 0 ? ` (${String(sel.selected.length)})` : ''}
            </button>
            {mayApprove ? (
              <>
                <button type="button" className={ui.btn} disabled={approve.isPending} onClick={() => void onBulkApproval(true)} title="선택한 PO 를 모두 승인합니다">
                  승인{sel.selected.length > 0 ? ` (${String(sel.selected.length)})` : ''}
                </button>
                <button type="button" className={ui.btn} disabled={approve.isPending} onClick={() => void onBulkApproval(false)} title="선택한 PO 의 승인을 모두 해제합니다">
                  미승인{sel.selected.length > 0 ? ` (${String(sel.selected.length)})` : ''}
                </button>
                <button
                  type="button"
                  className={ui.btn}
                  disabled={approve.isPending || sel.selected.length === 0}
                  onClick={() => setExpenseDoc(sel.selected)}
                  title="선택한 PO 로 지출결의서 품의를 올립니다"
                >
                  품의 올리기{sel.selected.length > 0 ? ` (${String(sel.selected.length)})` : ''}
                </button>
              </>
            ) : null}
          </div>
        </form>

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                {/* 열 순서 (팀장님 2026-12-01): PO코드 / 작업코드 / 담당PM / 번역가 / 프로젝트명 / 시작일 / 마감일 / 물량 / 단가 / 총액 / 상태 / 승인 날짜. 지급 열은 뺐다. */}
                <th className={ui.cellCheck}>
                  <input
                    type="checkbox"
                    aria-label="PO 전체 선택"
                    checked={sel.allSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = sel.someSelected
                    }}
                    onChange={sel.toggleAll}
                  />
                </th>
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
                colSpan={14}
              />
              {rows.map((row) => (
                <tr key={row.id} className={sel.isSelected(row.id) ? ui.rowSelected : ''}>
                  <td className={ui.cellCheck}>
                    <input type="checkbox" aria-label={`${row.poCode} 선택`} checked={sel.isSelected(row.id)} onChange={() => sel.toggle(row.id)} />
                  </td>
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
                    {row.poVolume ? `${tidyNumber(row.poVolume)} ${row.poUnitCode ?? ''}` : '-'}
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
                          // 미승인 PO 도 보낼 수 있다 (팀장님 2026-12-01).
                          title="번역가에게 의뢰메일을 보냅니다."
                        >
                          의뢰메일
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                        onClick={() => setApprovalOf(row.id)}
                        title="이 PO 로 하이웍스 품의를 올립니다 — 미리보기에서 확인·수정 후 제출"
                      >
                        품의
                      </button>
                      {mayCreate ? (
                        <button
                          type="button"
                          className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                          onClick={() => void onCopy(row)}
                          disabled={createPo.isPending}
                          title="같은 내용의 PO 를 새 PO 코드로 하나 더 만듭니다"
                        >
                          복사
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

      {expenseDoc ? (
        <ExpenseDocumentModal
          pos={expenseDoc}
          onClose={() => setExpenseDoc(null)}
          onDone={setNotice}
        />
      ) : null}

      {approvalOf ? (
        <PoApprovalModal poIds={[approvalOf]} onClose={() => setApprovalOf(null)} onDone={(message) => setNotice(message)} />
      ) : null}

      {mailing ? (
        <PoRequestMailModal
          pos={[mailing]}
          onClose={() => setMailing(null)}
          onSent={setNotice}
        />
      ) : null}

      {printing ? (
        <PoPrintModal
          po={printing.po}
          lang={printing.lang}
          onClose={() => setPrinting(null)}
          onMailSent={setNotice}
          onApprove={
            mayApprove && !printing.po.poApproved && printing.po.poState !== PO_STATE_CANCELLED
              ? () => {
                  const target = printing.po
                  void (async () => {
                    if (!(await askConfirmText(approvalPrompt([target], 1), { title: 'PO 승인', confirmLabel: '승인' }))) return
                    setPrinting(null)
                    setBulkError(null)
                    const result = await runSequential([target], (row) => approve.mutateAsync({ id: row.id, input: { approved: true } }))
                    setBulkError(result.firstError)
                    setNotice(describeBulk(result, 1, '승인'))
                  })()
                }
              : undefined
          }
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
