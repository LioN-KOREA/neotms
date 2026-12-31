import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { whtChanged } from './whtChanged'
import { Link } from 'react-router'
import { useProfile, usePurchaseOrders } from '@/apis/queries/neotms.query'
import {
  useApprovePurchaseOrder,
  useCreateInvoice,
  useDeletePurchaseOrder,
  useSettlePurchaseOrder,
} from '@/apis/queries/neotms.mutation'
import { fetchPurchaseOrders, fetchTranslator, type PurchaseOrderListQuery } from '@/apis/neotms.api'
import { invoiceAmounts } from '@/features/purchaseorders/poTax'
import {
  MONEY_STATE_PAID,
  MONEY_STATE_PARTIAL,
  MONEY_STATE_UNPAID,
} from '@/apis/neotms.codes'
import type { PurchaseOrderRow } from '@/apis/neotms.types'
import { LIST_PAGE_SIZE } from '@/shared/config'
import { useRowSelection } from '@/shared/hooks/useRowSelection'
import { useUrlFilters } from '@/shared/hooks/useUrlFilters'
import { may } from '@/shared/permissions'
import {
  NEOTMS_PERMISSION_INVOICE_CREATE,
  NEOTMS_PERMISSION_INVOICE_UPDATE,
  NEOTMS_PERMISSION_PAYMENT_PO_APPROVE,
  NEOTMS_PERMISSION_PO_DELETE,
} from '@/apis/neotms.authorities'
import { Amount } from '@/shared/ui/Amount'
import { ErrorNotice, LoadMore, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { ApprovalChip, StatusChip } from '@/shared/ui/StatusChip'
import { describeBulk, runSequential } from '@/shared/utils/bulk'
import { addDays, dateKstOffsetDays, dayOfThisMonthKst, formatDate, todayKst, formatDateShortYear } from '@/shared/utils/format'
import { decimalSum, formatMoneyWithCoin, krwToShow, toDecimalInput } from '@/shared/utils/money'
import { useRecentSearch } from '@/shared/hooks/useRecentSearch'
import { RecentSearchHints } from '@/shared/ui/RecentSearchHints'
import { DateField } from '@/shared/ui/DateField'
import { DateKindToggle, SearchFieldPick } from '@/shared/ui/SearchFieldPick'
import { searchHint } from '@/shared/utils/searchHint'
import ui from '@/shared/ui/ui.module.css'
import { ALL_ALREADY_APPROVED, APPROVAL_LOCKED_NOTICE, approvalPrompt, unapprovableOf, unapprovedOf } from './poBulkApprove'
import { SettlementModal } from './SettlementModal'
import { BulkSettleModal } from './BulkSettleModal'
import type { SettleItem } from './poSettleInput'
import { InvoiceFormModal } from './InvoiceFormModal'
import { GeneratedInvoicesTab } from './InvoicePaymentView'
import { describeSkipped, splitForInvoice, type InvoiceGroup } from './poInvoiceGroups'
import { askConfirmText, showAlert } from '@/shared/ui/dialogs'

/**
 * PO 승인·정산 (팀장님 2026-12-03 개편).
 *
 * 표: PO 코드 / 담당PM / 번역가 / 프로젝트명 / 시작일 / 마감일 / 지급일 / 총액·지급액(둘 다 PO 통화) / 승인 / 승인일 / 지급.
 * 지급 칸을 누르면 그 PO 의 정산 창(자세히 고치기). PO 문서 출력은 업무 > PO 화면에서.
 *
 * 검색 줄은 업무 > PO 화면과 같은 모양:
 *   [시작일|마감일|승인일|지급일] [날짜 ~ 날짜] [승인·지급: 승인|미승인|전체 / 미정산|부분정산|정산완료(중복 선택)]
 *   [검색분류 ▾ / 검색어] [조회][다운로드] — 그 밑에 선택한 행 [승인][미승인][정산][미정산].
 * 기본: 마감일 오늘 ±30일 · 승인 · 지급 상태 셋 다.
 * [다운로드]: 고른 행이 없으면 지금 조건의 표 전체(다음 페이지까지 모두), 고르면 고른 행만 엑셀로.
 */

const FILTER_KEYS = ['field', 'term', 'dateKind', 'from', 'to', 'approved', 'money'] as const

type SearchField = 'all' | 'prjCode' | 'pm' | 'translator'
const SEARCH_FIELDS: { value: SearchField; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'prjCode', label: 'PRCODE' },
  { value: 'pm', label: '담당PM' },
  { value: 'translator', label: '번역가' },
]
const asField = (v: string): SearchField => SEARCH_FIELDS.find((f) => f.value === v)?.value ?? 'all'

type Kind = 'start' | 'due' | 'approved' | 'paid'
const KINDS: Kind[] = ['start', 'due', 'approved', 'paid']
const asKind = (v: string): Kind => (KINDS as string[]).includes(v) ? (v as Kind) : 'due'

/**
 * 지급 상태 토글 — 중복 선택, 셋 다 = 전체 (기본, 주소에서 빈 값).
 * 다 끌 수도 있다 (팀장님 2026-12-03 — 마지막 하나가 안 꺼지면 뻑뻑하다): 주소에 'none', 표는 비우고 안내.
 */
const MONEY_ALL = [MONEY_STATE_UNPAID, MONEY_STATE_PARTIAL, MONEY_STATE_PAID] as const
const MONEY_NONE = 'none'
/* 처음 화면(주소에 값 없음)은 정산완료를 뺀 미정산·부분정산 (팀장님 2026-12-21). 정산완료까지 보려면 직접 켠다 — 그 값은 주소에 남는다. */
const MONEY_DEFAULT: string[] = [MONEY_STATE_UNPAID, MONEY_STATE_PARTIAL]
const parseMoney = (v: string): string[] => {
  if (v === MONEY_NONE) return []
  const picked = MONEY_ALL.filter((m) => v.split(',').includes(m))
  return picked.length === 0 ? [...MONEY_DEFAULT] : picked
}
const MONEY_ON_CLASS: Record<string, string> = {
  [MONEY_STATE_UNPAID]: ui.moneyUnpaidOn,
  [MONEY_STATE_PARTIAL]: ui.moneyPartialOn,
  [MONEY_STATE_PAID]: ui.moneyPaidOn,
}
const moneyOf = (row: PurchaseOrderRow) => row.poMoneyState?.trim() || MONEY_STATE_UNPAID

/** 표 열 폭 — 날짜 셋 · 금액 둘 · 상태 둘이 각각 같은 폭. */
const COL_DATE = { width: 92, minWidth: 92 } as const
const COL_MONEY = { width: 140, minWidth: 140 } as const
const COL_STATE = { width: 88, minWidth: 88 } as const
const COL_APPROVED = { width: 108, minWidth: 108 } as const

const DEFAULT_FROM = dateKstOffsetDays(-30)
const DEFAULT_TO = dateKstOffsetDays(30)
const plusSeven = (v: string) => addDays(v || todayKst(), 7)

const rangeFor = (kind: Kind, from: string, to: string): Partial<PurchaseOrderListQuery> =>
  kind === 'start'
    ? { startFrom: from || undefined, startTo: to || undefined }
    : kind === 'approved'
      ? { approvedFrom: from || undefined, approvedTo: to || undefined }
      : kind === 'paid'
      ? { paidFrom: from || undefined, paidTo: to || undefined }
      : { dueFrom: from || undefined, dueTo: to || undefined }

function PoListTab() {
  const { data: profile } = useProfile()
  const { filters, setFilters, resetFilters, activeCount } = useUrlFilters(FILTER_KEYS)

  /** 금액 승인 권한. */
  const mayWrite = may(profile, NEOTMS_PERMISSION_PAYMENT_PO_APPROVE)
  /** 정산(지급 기록)은 승인과 다른 권한 — 서버의 PO settlement 길과 같다. 경지부처럼 승인 없이 정산만 하는 역할이 있다. */
  const maySettle = may(profile, NEOTMS_PERMISSION_INVOICE_UPDATE)
  const mayDelete = may(profile, NEOTMS_PERMISSION_PO_DELETE)
  /*
   * 인보이스 발행은 PO 승인과 **다른 권한**이다 (팀장님 2026-12-16). 이 화면에 올 수 있다고 해서
   * 번역가에게 보낼 청구 문서를 만들 수 있는 것은 아니다 — 번역가 인보이스 화면이 묻는 것과 같은
   * 질문을 여기서도 묻는다. 서버도 같은 권한으로 막는다(POST /api/v0/invoices).
   */
  const mayIssueInvoice = may(profile, NEOTMS_PERMISSION_INVOICE_CREATE)

  const pristine = activeCount === 0
  const dateKind = asKind(filters.dateKind)
  const from = pristine ? DEFAULT_FROM : filters.from
  const to = pristine ? DEFAULT_TO : filters.to
  const approved = filters.approved || 'true'
  const money = parseMoney(filters.money)
  const moneyParam = money.length === MONEY_ALL.length ? '' : money.join(',')

  const [draft, setDraft] = useState({ field: asField(filters.field), term: filters.term, from, to })
  const [settling, setSettling] = useState<PurchaseOrderRow | null>(null)
  const [bulkSettle, setBulkSettle] = useState<{
    targets: PurchaseOrderRow[]
    rates: Record<string, string | null>
    skipped: { unapproved: number; paid: number }
  } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [bulkError, setBulkError] = useState<unknown>(null)

  /*
   * 인보이스 발행 (팀장님 2026-12-16). 고른 PO 를 번역가별로 나눠 **차례로** 발행창을 연다.
   *
   * 인보이스는 번역가 한 명짜리 문서이므로 여러 번역가를 고르면 문서도 여러 장이다. 한 장씩
   * 창을 띄우는 이유는 인쇄되는 금액이 실제로 지급될 금액이기 때문이다 — 사람이 한 번은 보고
   * 넘겨야 한다. 저장하면 다음 번역가로 넘어가고, 창을 닫으면 **거기서 멈춘다**(이미 발행된
   * 것은 그대로 남는다 — 발행은 각각 독립된 문서다).
   */
  const [invoiceQueue, setInvoiceQueue] = useState<{ groups: InvoiceGroup[]; at: number } | null>(null)
  const [invoiceDone, setInvoiceDone] = useState<string[]>([])
  /* 정산과 함께 발행할 때만 쓴다 — 창을 거치는 발행은 `InvoiceFormModal` 이 자기 뮤테이션을 쓴다. */
  const createInvoice = useCreateInvoice()
  const [downloading, setDownloading] = useState(false)

  const query: PurchaseOrderListQuery = {
    searchField: filters.term ? asField(filters.field) : undefined,
    searchTerm: filters.term || undefined,
    approved: approved === 'all' ? undefined : approved,
    moneyStates: moneyParam || undefined,
    ...rangeFor(dateKind, from, to),
  }
  const noMoney = money.length === 0
  const posQuery = usePurchaseOrders({ limit: LIST_PAGE_SIZE, ...query }, !noMoney)
  const approve = useApprovePurchaseOrder()
  const settle = useSettlePurchaseOrder()
  const deletePo = useDeletePurchaseOrder()

  const rows = useMemo(() => posQuery.data?.pages.flatMap((p) => p.items) ?? [], [posQuery.data])
  const sel = useRowSelection(rows)
  const busy = approve.isPending || deletePo.isPending || settle.isPending

  const cost = useMemo(() => decimalSum(rows.map((r) => krwToShow(r.poPriceKrw, r.poPriceKsum))), [rows])

  const recent = useRecentSearch('payment/purchase-orders')

  /** 조건을 바꿀 때 — 처음 화면(기본 날짜)에서 바꾸면 기본 날짜를 주소에 함께 남겨 날짜 조건이 풀리지 않게. */
  const applyFilters = (patch: Partial<Record<(typeof FILTER_KEYS)[number], string>>) =>
    setFilters({ ...(pristine ? { from: DEFAULT_FROM, to: DEFAULT_TO } : {}), ...patch })

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    recent.record(draft.term)
    applyFilters({ field: draft.field === 'all' ? '' : draft.field, term: draft.term, from: draft.from, to: draft.to })
  }

  const onReset = () => {
    setDraft({ field: 'all', term: '', from: DEFAULT_FROM, to: DEFAULT_TO })
    resetFilters()
  }

  const toggleMoney = (m: string) => {
    const next = money.includes(m) ? money.filter((x) => x !== m) : [...money, m]
    const ordered = MONEY_ALL.filter((x) => next.includes(x))
    const isDefault = ordered.length === MONEY_DEFAULT.length && ordered.every((x) => MONEY_DEFAULT.includes(x))
    applyFilters({ money: ordered.length === 0 ? MONEY_NONE : isDefault ? '' : ordered.join(',') })
  }

  /* 날짜 단추 — 업무 > PO 화면과 같다. 반달 단추는 짝 칸도 채운다. */
  /* 1일·16일·15일·말일은 누른 칸에 들어 있는 날짜의 달 기준, 비어 있으면 오늘의 달 (팀장님 2026-12-07). */
  const half = (first: boolean, base: string) => {
    const b = /^\d{4}-\d{2}-\d{2}$/.test(base) ? base : todayKst()
    return { from: dayOfThisMonthKst(first ? 1 : 16, b), to: dayOfThisMonthKst(first ? 15 : 'last', b) }
  }
  /* 반달 단추를 누르면 짝(1일↔15일, 16일↔말일)을 두 칸 모두 잠깐 같은 색으로 — 업무 > PO 화면과 같다 (팀장님 2026-12-21). 새로 누를 때마다 시간을 다시 잰다. */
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
    { label: '+7', pick: plusSeven },
    { label: '1일', pick: pairTo(true) },
    { label: '16일', pick: pairTo(false) },
  ]
  const toQuick = [
    { label: '오늘', pick: () => todayKst() },
    { label: '+7', pick: plusSeven },
    { label: '15일', pick: pairFrom(true) },
    { label: '말일', pick: pairFrom(false) },
  ]

  const needPick = async (verb: string) => {
    if (sel.selected.length > 0) return false
    await showAlert({ title: verb, message: `${verb}할 PO 를 먼저 선택해 주세요.`, detail: '표 왼쪽의 선택 칸에서 하나 또는 여러 개를 고를 수 있습니다.' })
    return true
  }

  /** 선택한 PO 승인 / 미승인 — 업무 > PO 화면과 같다. */
  const onBulkApproval = async (next: boolean) => {
    const verb = next ? '승인' : '미승인'
    if (await needPick(verb)) return
    const chosen = next ? unapprovedOf(sel.selected) : unapprovableOf(sel.selected)
    if (chosen.length === 0) {
      setNotice(
        next
          ? ALL_ALREADY_APPROVED
          : sel.selected.some((r) => r.poApproved)
            ? APPROVAL_LOCKED_NOTICE
            : '선택한 PO 는 모두 이미 미승인 상태입니다.',
      )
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

  /** 선택한 PO 정산 — 지급일을 고르는 창을 띄운다. */
  const onBulkSettle = async () => {
    if (await needPick('정산')) return
    const approvedRows = sel.selected.filter((r) => r.poApproved)
    const unapproved = { length: sel.selected.length - approvedRows.length }
    const paid = approvedRows.filter((r) => moneyOf(r) === MONEY_STATE_PAID)
    const targets = approvedRows.filter((r) => moneyOf(r) !== MONEY_STATE_PAID)
    if (targets.length === 0) {
      await showAlert({
        title: '정산',
        message: '정산완료로 바꿀 PO 가 없습니다.',
        detail: '승인되지 않았거나 이미 정산완료된 PO 만 골랐습니다. 정산은 승인된 PO 만 할 수 있습니다.',
      })
      return
    }
    /* PO 에 세율이 없는 번역 PO 는 번역가 세율로 지급액을 낸다. 못 읽으면 지급액을 비워 직접 적게 한다. */
    const rates: Record<string, string | null> = {}
    const ids = targets.filter((r) => r.poType !== 'IMC' && r.poType !== 'MICE' && !r.poTax && r.translatorId).map((r) => r.translatorId!)
    await Promise.all(
      [...new Set(ids)].map(async (id) => {
        try {
          rates[id] = (await fetchTranslator(id)).tranIctax ?? null
        } catch {
          /* 조회 실패 — 비워 둔다. */
        }
      }),
    )
    setBulkSettle({ targets, rates, skipped: { unapproved: unapproved.length, paid: paid.length } })
  }

  const runBulkSettle = async (day: string, alsoInvoice: boolean, items: SettleItem[]) => {
    const targets = bulkSettle?.targets ?? []
    setBulkSettle(null)
    setBulkError(null)
    /* PO 별 지급일·지급액 (팀장님 2026-12-21) — 지급액이 총액에 못 미치면 부분정산. 창이 이미 PO 별 기본값을 채워 보낸다. */
    const byId = new Map(items.map((i) => [i.id, i]))
    let rerated = 0
    /* 저장된 세액·지급일 — 함께 발행하는 인보이스가 PO 와 같은 금액이 되게. */
    const settledValues = new Map<string, Partial<PurchaseOrderRow>>()
    const result = await runSequential(targets, async (row) => {
      const it = byId.get(row.id)
      const saved = await settle.mutateAsync({
        id: row.id,
        input: {
          poMoneyState: it?.state ?? MONEY_STATE_PAID,
          poMoneyDay: it?.day ?? day,
          // 기본 지급액 = 실제 보내는 돈, PO 통화로 (팀장님 2026-12-31). 창이 채워 보낸다.
          poMoneyPrice: it?.price ? toDecimalInput(it.price) : null,
        },
      })
      if (whtChanged(row, saved)) rerated++
      const { poTax, poTaxPrice, poTaxSum, poPriceSum, poMoneyState, poMoneyDay } = saved
      settledValues.set(row.id, { poTax, poTaxPrice, poTaxSum, poPriceSum, poMoneyState, poMoneyDay })
      return saved
    })
    setBulkError(result.firstError)
    let message = describeBulk(result, targets.length, '정산')
    if (rerated > 0) message = `${message} 원천징수 ${String(rerated)}건은 지급일 세율로 다시 계산했습니다.`

    /*
     * 정산과 함께 발행 (팀장님 2026-12-16). **정산이 끝난 뒤**에만 한다.
     *
     * 정산이 끝난 뒤에만 발행한다 — 정산에 실패한 PO 는 **빼고** 발행한다: 지급되지 않은 건을 청구서에 올리면 번역가에게 받지 못할 돈을
     * 청구한 문서가 간다.
     */
    if (alsoInvoice) {
      /* 부분정산인 PO 는 아직 다 지급한 것이 아니므로 '지급완료' 인보이스에서 뺀다 (팀장님 2026-12-21). */
      const settled = targets.filter((row) => !result.failedItems.includes(row) && (byId.get(row.id)?.state ?? MONEY_STATE_PAID) === MONEY_STATE_PAID)
      const issued = await issueInvoicesFor(settled.map((row) => ({ ...row, ...settledValues.get(row.id) })), day)
      if (issued) message = `${message} ${issued}`
    }
    setNotice(message)
    sel.clear()
  }

  /**
   * 정산한 PO 로 번역가별 인보이스를 **창 없이** 발행한다 (팀장님 2026-12-16).
   *
   * 발행일과 지급일이 모두 정산일이고 입금 상태는 지급완료다 — 이 흐름은 "돈이 이미 나갔다" 를
   * 기록하는 것이므로, 미입금으로 두면 방금 지급한 건을 누군가 다시 지급 처리해야 한다.
   *
   * 금액은 통화가 하나인 묶음에서만 채운다(`splitForInvoice`). 섞여 있으면 인보이스는 만들되
   * 금액 칸을 비워 두고 누가 적어야 하는지 알린다 — 환산해서 만든 숫자는 지급하기로 한 금액이
   * 아니다.
   */
  const issueInvoicesFor = async (rows: readonly PurchaseOrderRow[], day: string): Promise<string> => {
    /* 정산이 방금 상태를 바꿨으므로, 손에 든 옛 상태로 거르지 않는다 — `assumeInvoiceable` 주석. */
    const split = splitForInvoice(rows, { assumeInvoiceable: true })
    if (split.groups.length === 0) {
      const note = describeSkipped(split.skipped)
      return note ? `인보이스는 발행하지 않았습니다 (${note}).` : ''
    }

    const made: string[] = []
    const blank: string[] = []
    let failed = 0
    for (const group of split.groups) {
      try {
        /* Total = 세전 합 − 번역가 공제 종류의 세액 (poTax.ts). 세율을 알 수 없으면 금액을 비워 둔다. */
        const rate = (await fetchTranslator(group.translatorId)).tranIctax
        const money = invoiceAmounts(group.rows, rate, group.coinCode, day)
        const invoice = await createInvoice.mutateAsync({
          translatorId: group.translatorId,
          poIds: group.rows.map((r) => r.id),
          invDay: day,
          coinCode: group.coinCode,
          invSum: money.total,
          invTax: money.tax,
          invMoDay: day,
          invMoSum: money.total,
          invMoTax: money.tax,
          invMoState: MONEY_STATE_PAID,
          invState: '발행',
        })
        made.push(invoice.invTranCode)
        if (!money.total) blank.push(group.translatorName)
      } catch (err) {
        failed += 1
        setBulkError(err)
      }
    }

    const parts = [
      made.length > 0 ? `인보이스 ${String(made.length)}건 발행 (${made.join(', ')}).` : '',
      failed > 0 ? `${String(failed)}명은 발행하지 못했습니다.` : '',
      blank.length > 0 ? `금액을 비워 둔 인보이스: ${blank.join(', ')} — 통화가 섞였거나 금액이 없는 PO 가 있거나 세율을 알 수 없어 합계를 만들지 못했습니다. 금액을 적어 주세요.` : '',
      describeSkipped(split.skipped) ? `제외: ${describeSkipped(split.skipped)}.` : '',
    ].filter(Boolean)
    return parts.join(' ')
  }

  /**
   * 선택한 PO 로 인보이스 발행 (팀장님 2026-12-16).
   *
   * 고른 것을 번역가별로 나누고, 뺀 것이 있으면 무엇을 왜 뺐는지 먼저 알린 뒤 첫 창을 연다.
   * 아무것도 남지 않으면 창을 열지 않는다 — 빈 발행창은 "고장" 으로 읽힌다.
   */
  const onBulkInvoice = async () => {
    if (await needPick('인보이스 발행')) return
    const split = splitForInvoice(sel.selected)
    const note = describeSkipped(split.skipped)
    if (split.groups.length === 0) {
      await showAlert({
        title: '인보이스 발행',
        message: '인보이스를 발행할 수 있는 PO 가 없습니다.',
        detail: note ? `${note} 은(는) 발행할 수 없습니다.` : '납품 또는 완료 상태이면서 아직 청구되지 않은 PO 를 골라 주세요.',
      })
      return
    }
    if (note) {
      const ok = await askConfirmText(
        [
          `번역가 ${String(split.groups.length)}명에게 인보이스 ${String(split.groups.length)}건을 발행합니다.`,
          '',
          `${note} 은(는) 제외합니다.`,
        ].join('\n'),
        { title: '인보이스 발행', confirmLabel: '계속' },
      )
      if (!ok) return
    }
    setInvoiceDone([])
    setInvoiceQueue({ groups: split.groups, at: 0 })
  }

  /** 한 장 저장했거나 창을 닫았을 때 — 다음 번역가로 넘기거나, 결과를 알리고 끝낸다. */
  const advanceInvoice = (saved: string | null) => {
    const queue = invoiceQueue
    if (!queue) return
    const done = saved ? [...invoiceDone, saved] : invoiceDone
    setInvoiceDone(done)
    const next = saved ? queue.at + 1 : queue.groups.length
    if (next < queue.groups.length) {
      setInvoiceQueue({ ...queue, at: next })
      return
    }
    setInvoiceQueue(null)
    if (done.length > 0) {
      const stopped = queue.groups.length - done.length
      setNotice(
        `인보이스 ${String(done.length)}건을 발행했습니다 — ${done.join(', ')}.` +
          (stopped > 0 ? ` 남은 ${String(stopped)}명은 발행하지 않았습니다.` : ''),
      )
      sel.clear()
    }
  }

  /** 선택한 PO 미정산 — 정산완료·부분정산이 있으면 경고하고 확인을 받는다. */
  const onBulkUnsettle = async () => {
    if (await needPick('미정산')) return
    const targets = sel.selected.filter((r) => r.poApproved && moneyOf(r) !== MONEY_STATE_UNPAID)
    if (targets.length === 0) {
      await showAlert({
        title: '미정산',
        message: '미정산으로 되돌릴 PO 가 없습니다.',
        detail: '이미 미정산이거나, 승인되지 않은 PO 만 골랐습니다.',
      })
      return
    }
    const paidN = targets.filter((r) => moneyOf(r) === MONEY_STATE_PAID).length
    const partialN = targets.filter((r) => moneyOf(r) === MONEY_STATE_PARTIAL).length
    const skipped = sel.selected.length - targets.length
    const ok = await askConfirmText(
      [
        `선택한 PO ${String(targets.length)}건을 미정산으로 되돌릴까요?`,
        `정산완료 ${String(paidN)}건${partialN > 0 ? ` · 부분정산 ${String(partialN)}건` : ''}이 포함되어 있습니다. 이미 지급한 기록입니다.`,
        '되돌리면 지급일·지급액이 지워집니다.',
        skipped > 0 ? `이미 미정산이거나 승인 안 된 ${String(skipped)}건은 그대로 둡니다.` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      { title: '선택 미정산', confirmLabel: '미정산으로 되돌리기', tone: 'warn' },
    )
    if (!ok) return
    setBulkError(null)
    const result = await runSequential(targets, (row) =>
      settle.mutateAsync({
        id: row.id,
        input: {
          poMoneyState: MONEY_STATE_UNPAID,
          poMoneyDay: null,
          poMoneyPrice: null,
        },
      }),
    )
    setBulkError(result.firstError)
    setNotice(describeBulk(result, targets.length, '미정산으로 변경'))
    sel.clear()
  }

  /** 엑셀 — 고른 행만, 없으면 지금 조건의 전체(다음 페이지까지). */
  const onDownload = async () => {
    setDownloading(true)
    setBulkError(null)
    try {
      let list: readonly PurchaseOrderRow[] = sel.selected
      if (list.length === 0 && !noMoney) {
        const all: PurchaseOrderRow[] = []
        let cursor: string | null = null
        for (let page = 0; page < 200; page += 1) {
          const res = await fetchPurchaseOrders({ ...query, limit: 100, cursor })
          all.push(...res.items)
          cursor = res.cursor && res.cursor.length > 0 ? res.cursor : null
          if (!cursor) break
        }
        list = all
      }
      if (list.length === 0) {
        await showAlert({ title: '다운로드', message: '내려받을 PO 가 없습니다.' })
        return
      }
      const { buildPoPaymentXlsx } = await import('./poPaymentXlsx')
      const { downloadBlob } = await import('@/features/quotes/quoteXlsx')
      downloadBlob(await buildPoPaymentXlsx(list), `PO 승인·정산_${todayKst()}.xlsx`)
      setNotice(`${String(list.length)}건을 엑셀로 내려받았습니다.${sel.selected.length > 0 ? ' (선택한 행)' : ''}`)
    } catch (err) {
      setBulkError(err)
    } finally {
      setDownloading(false)
    }
  }

  const onBulkDelete = async () => {
    if (await needPick('삭제')) return
    const chosen = sel.selected
    const ok = await askConfirmText(
      `선택한 PO ${String(chosen.length)}건을 삭제할까요?\n이 PO들의 원가가 집계에서 빠지고, 그만큼 마진이 올라갑니다. 이미 정산된 PO를 지우면 지급 기록도 함께 사라집니다.`,
      { title: '선택한 PO 삭제', confirmLabel: '삭제', tone: 'danger' },
    )
    if (!ok) return
    setBulkError(null)
    const result = await runSequential(chosen, (row) => deletePo.mutateAsync(row.id))
    setBulkError(result.firstError)
    setNotice(describeBulk(result, chosen.length, '삭제'))
    sel.clear()
  }

  const n = sel.selected.length
  const countSuffix = n > 0 ? ` (${String(n)})` : ''

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          PO 금액을 <b>승인</b>하고 지급을 기록합니다. 승인되지 않은 PO는 출력도 발송도 정산도 되지 않습니다.
          <br />
          처음 열면{' '}
          <b>마감일이 오늘 앞뒤 30일 안이고 승인된 PO</b>만 보여 줍니다.
        </p>
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      <ErrorNotice error={approve.error} />
      <ErrorNotice error={bulkError} />

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>{rows.length}건 표시</span>
          {n > 0 ? <span className={ui.badge}>{n}건 선택</span> : null}
          {n > 0 && mayDelete ? (
            <button type="button" className={`${ui.btn} ${ui.btnDanger} ${ui.btnSm}`} onClick={() => void onBulkDelete()} disabled={busy}>
              선택 삭제
            </button>
          ) : null}
          <span className={ui.spacer} />
          <span className={ui.hint}>
            표시된 {cost.counted}건 원가 합계 <Amount value={cost.total} kind="cost" />
            {cost.skipped > 0 ? ` · 금액 미입력 ${cost.skipped}건 제외` : ''}
          </span>
        </div>

        <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
          <DateKindToggle<Kind>
            kinds={KINDS}
            value={dateKind}
            onChange={(k) => applyFilters({ dateKind: k === 'due' ? '' : k })}
            onReset={onReset}
            resetTitle={activeCount > 0 ? `걸린 조건 ${String(activeCount)}개를 모두 풉니다` : '검색 조건을 처음 상태로'}
          />

          <div className={ui.poDateRange}>
            <DateField id="pay-from" label="날짜 범위" value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} quick={fromQuick} flash={flash ? (flash.first ? '1일' : '16일') : null} />
            <DateField id="pay-to" label="까지" quietLabel value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} quick={toQuick} flash={flash ? (flash.first ? '15일' : '말일') : null} />
          </div>

          <div className={ui.filterField}>
            <span className={ui.label}>승인·지급</span>
            <span className={ui.payToggles}>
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
                    onClick={() => applyFilters({ approved: value === 'true' ? '' : value })}
                  >
                    {name}
                  </button>
                ))}
              </span>
              {/* 지급 상태 — 누를 때마다 켜고 끈다, 여러 개 (셋 다 = 전체, 기본). */}
              <span className={ui.jobTabs} role="group" aria-label="지급 상태 (여러 개 선택)">
                {MONEY_ALL.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`${ui.jobTab} ${money.includes(m) ? `${ui.jobTabOn} ${MONEY_ON_CLASS[m]}` : ''}`}
                    aria-pressed={money.includes(m)}
                    title="눌러서 켜기·끄기 (여러 개 선택)"
                    onClick={() => toggleMoney(m)}
                  >
                    {m}
                  </button>
                ))}
              </span>
            </span>
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="pay-field">
              검색분류·검색어
            </label>
            {/* 분류 드롭다운과 검색어 칸을 같은 폭으로 (팀장님 2026-12-03 — [내 PO] 없음). */}
            <div className={ui.searchStack}>
              <SearchFieldPick id="pay-field" value={draft.field} fields={SEARCH_FIELDS} onChange={(v) => setDraft((p) => ({ ...p, field: v }))} />
              <input
                id="pay-q"
                aria-label="검색어"
                className={`${ui.input} ${ui.searchInput}`}
                type="search"
                placeholder={searchHint(SEARCH_FIELDS, draft.field)}
                value={draft.term}
                onChange={(e) => setDraft((p) => ({ ...p, term: e.target.value }))}
                list="pay-q-recent"
                autoComplete="off"
              />
              <RecentSearchHints id="pay-q-recent" recent={recent} clearable={false} />
            </div>
          </div>

          <div className={ui.spacer} />

          <div className={ui.payActions}>
            <div className={`${ui.payActionsTop} ${ui.payTopPo}`}>
              {/* [인보이스 발행] — 조회 왼쪽, 조회와 같은 높이·폭, 색칠 (팀장님 2026-12-18) */}
              {mayIssueInvoice ? (
                <button type="button" className={`${ui.btn} ${ui.btnInvoice}`} disabled={busy} onClick={() => void onBulkInvoice()} title="고른 PO 로 번역가별 인보이스를 발행합니다">
                  인보이스 발행{countSuffix}
                </button>
              ) : null}
              <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
                조회
              </button>
              <button
                type="button"
                className={ui.btn}
                disabled={downloading}
                onClick={() => void onDownload()}
                title={n > 0 ? `선택한 ${String(n)}건을 엑셀로` : '지금 조건의 표 전체를 엑셀로'}
              >
                {downloading ? '만드는 중…' : `다운로드${countSuffix}`}
              </button>
            </div>
            {/* 일괄 상태 변경 (팀장님 2026-12-17) — [인보이스 발행] 왼쪽, 승인·미승인은 조회 버튼 폭, 정산·미정산은 다운로드 버튼 폭 */}
            {mayWrite || maySettle ? (
              <div className={`${ui.payActionsBulk} ${ui.payBulkPo}`}>
                <div className={ui.payBulkCol}>
                  {mayWrite ? (
                    <>
                      <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} onClick={() => void onBulkApproval(true)} title="선택한 PO 를 승인합니다">
                        승인{countSuffix}
                      </button>
                      <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} onClick={() => void onBulkApproval(false)} title="선택한 PO 의 승인을 해제합니다">
                        미승인{countSuffix}
                      </button>
                    </>
                  ) : null}
                </div>
                <div className={ui.payBulkCol}>
                  {maySettle ? (
                    <>
                      <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} onClick={() => void onBulkSettle()} title="선택한 PO 를 정산완료로 (지급일을 고릅니다)">
                        정산{countSuffix}
                      </button>
                      <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} onClick={() => void onBulkUnsettle()} title="선택한 PO 를 미정산으로 되돌립니다">
                        미정산{countSuffix}
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </form>

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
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
                <th>PO 코드</th>
                <th>법인</th>
                <th>담당PM</th>
                <th>번역가</th>
                <th>프로젝트명</th>
                {/* 같은 종류의 열은 같은 폭 (팀장님 2026-12-03) — 날짜 셋 · 금액 둘 · 상태 둘. */}
                <th style={COL_DATE}>시작일</th>
                <th style={COL_DATE}>마감일</th>
                <th style={COL_DATE}>지급일</th>
                <th style={{ ...COL_MONEY, textAlign: 'right' }}>총액</th>
                <th style={{ ...COL_MONEY, textAlign: 'right' }}>지급액</th>
                <th style={COL_STATE}>승인</th>
                <th style={COL_APPROVED}>승인일</th>
                <th style={COL_STATE}>지급</th>
                <th style={COL_STATE}>인보이스</th>
              </tr>
            </thead>
            <tbody>
              <TableState
                isLoading={posQuery.isLoading}
                error={posQuery.error}
                isEmpty={rows.length === 0}
                emptyText={noMoney ? '지급 상태(미정산·부분정산·정산완료)를 하나 이상 켜 주세요.' : pristine ? '마감일이 오늘 앞뒤 30일 안인 승인된 PO가 없습니다. 날짜 범위나 승인 여부를 바꿔 보세요.' : '조건에 맞는 PO가 없습니다.'}
                colSpan={15}
              />
              {rows.map((row) => (
                <tr key={row.id} className={sel.isSelected(row.id) ? ui.rowSelected : ''}>
                  <td className={ui.cellCheck}>
                    <input type="checkbox" aria-label={`${row.poCode} 선택`} checked={sel.isSelected(row.id)} onChange={() => sel.toggle(row.id)} />
                  </td>
                  <td className={ui.cellMono}>{row.poCode}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{row.corpName || '-'}</td>
                  <td>{row.poPmName || '-'}</td>
                  <td>{row.poTranName ? row.poTranName : <span className={`${ui.badge} ${ui.badgeWarn}`}>미지정</span>}</td>
                  <td>
                    <Link className={ui.btnLink} to={`/projects/${row.projectId}`}>
                      {row.prjName || row.prjCode || '프로젝트'}
                    </Link>
                  </td>
                  <td className={ui.cellMuted}>{formatDate(row.poSday)}</td>
                  <td className={ui.cellMuted}>{formatDate(row.poEday)}</td>
                  <td className={ui.cellMuted}>{row.poMoneyDay ? formatDate(row.poMoneyDay) : '-'}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatMoneyWithCoin(row.poPriceSum, row.poCoinCode?.trim() || 'KRW')}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatMoneyWithCoin(row.poMoneyPrice, row.poCoinCode?.trim() || 'KRW')}</td>
                  <td>
                    <ApprovalChip approved={row.poApproved} />
                  </td>
                  <td className={ui.cellMuted} style={{ whiteSpace: 'nowrap' }}>{row.poApproved ? formatDateShortYear(row.poApprovedAt) : '-'}</td>
                  <td>
                    {maySettle && row.poApproved ? (
                      <button type="button" className={ui.btnLink} title="눌러서 정산 내용 자세히 고치기" onClick={() => setSettling(row)}>
                        <StatusChip value={moneyOf(row)} />
                      </button>
                    ) : (
                      <StatusChip value={moneyOf(row)} />
                    )}
                  </td>
                  {/* 인보이스가 발행된 PO 는 '발행' 표시 (팀장님 2026-12-18) */}
                  <td>
                    {row.invoiceTranslatorId ? (
                      <span className={`${ui.badge} ${ui.badgeInvoiced}`} title={row.invCode ? `인보이스 ${row.invCode}` : '인보이스 발행됨'}>
                        발행
                      </span>
                    ) : (
                      <span className={ui.cellMuted}>-</span>
                    )}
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

      {settling ? <SettlementModal purchaseOrder={settling} onClose={() => setSettling(null)} onSaved={setNotice} /> : null}

      {bulkSettle ? (
        <BulkSettleModal
          count={bulkSettle.targets.length}
          targets={bulkSettle.targets}
          rates={bulkSettle.rates}
          skipped={bulkSettle.skipped}
          invoicePreview={mayIssueInvoice ? splitForInvoice(bulkSettle.targets, { assumeInvoiceable: true }) : null}
          onClose={() => setBulkSettle(null)}
          onConfirm={(day, alsoInvoice, items) => void runBulkSettle(day, alsoInvoice, items)}
        />
      ) : null}

      {invoiceQueue ? (
        <InvoiceFormModal
          /*
           * `key` 가 번역가다. 없으면 다음 번역가로 넘어갈 때 React 가 같은 컴포넌트로 보고
           * 상태를 그대로 둔다 — 앞 사람의 체크와 금액이 그대로 남은 창이 열린다.
           */
          key={invoiceQueue.groups[invoiceQueue.at]!.translatorId}
          invoice={null}
          preset={{
            translator: {
              id: invoiceQueue.groups[invoiceQueue.at]!.translatorId,
              title: invoiceQueue.groups[invoiceQueue.at]!.translatorName,
            },
            rows: invoiceQueue.groups[invoiceQueue.at]!.rows,
            coinCode: invoiceQueue.groups[invoiceQueue.at]!.coinCode,
            step: { index: invoiceQueue.at + 1, total: invoiceQueue.groups.length },
          }}
          onClose={() => advanceInvoice(null)}
          onSaved={(_message, created) => advanceInvoice(created?.invTranCode ?? null)}
        />
      ) : null}
    </div>
  )
}

/** 결제 > PO 승인·정산 — 위쪽 탭 둘: [PO 목록] (기존 표) · [인보이스 생성] (예전 번역가 인보이스의 내부 생성 인보이스 표, 팀장님 2026-12-18). */
type PaymentTab = 'pos' | 'invoices'
const PAYMENT_TABS: { value: PaymentTab; label: string }[] = [
  { value: 'pos', label: 'PO 목록' },
  { value: 'invoices', label: '인보이스 생성' },
]

export function PoPaymentView() {
  const [tab, setTab] = useState<PaymentTab>('pos')
  return (
    <>
      <div className={ui.page} style={{ paddingBottom: 0 }}>
        <div className={ui.pageTabBar}>
          <span className={ui.pageTabs} role="tablist" aria-label="PO 승인·정산 탭">
            {PAYMENT_TABS.map((t) => (
              <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} className={`${ui.pageTab} ${tab === t.value ? ui.pageTabOn : ''}`} onClick={() => setTab(t.value)}>
                {t.label}
              </button>
            ))}
          </span>
        </div>
      </div>
      {tab === 'pos' ? <PoListTab /> : <GeneratedInvoicesTab />}
    </>
  )
}
