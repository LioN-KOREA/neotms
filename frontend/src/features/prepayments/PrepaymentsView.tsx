/*
 * 결제 > 선결제 (팀장님 2026-11-30, db/018).
 *
 * 미리 받은 돈을 작업 매출(공급가 + 세액)로 소진해 나간다. 선결제 연결은 작업 등록창·그룹 수정창에서 한다.
 *   * 목록: 코드 / 업체명 / 담당자명 / 선결제 이름 / 생성일 / 입금일 / 선결제액 / 소진액·소진율 / 진행 상태 / 비고 [보기] / 장부 [보기] / 관리 [수정][삭제]
 *     (진행 상태 = 등록·소진 중·소진완료, 소진액으로 자동 — 2026-12-03)
 *   * 소진액은 선결제액까지만, 넘친 만큼은 빨간 '초과' 로 따로 (그 금액은 프로젝트에서 추가 정산).
 *   * 생성·수정·삭제는 영업·경영지원부·MICE·IMC·관리자만 (mayWritePrepayment, 서버도 같은 기준).
 */
import { useMemo, useState, type FormEvent } from 'react'
import { useProfile } from '@/apis/queries/neotms.query'
import type { PrepaymentDetail, PrepaymentInput, PrepaymentRow } from '@/apis/neotms.types'
import { CustomerPicker } from '@/features/customers/CustomerPicker'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { mayWritePrepayment } from '@/shared/permissions'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import { Modal } from '@/shared/ui/Modal'
import { NumberInput } from '@/shared/ui/NumberInput'
import type { PickerOption } from '@/shared/ui/RecordPicker'
import ui from '@/shared/ui/ui.module.css'
import { addDays, dayOfThisMonthKst, formatDateFull, toDateInputValue, todayKst } from '@/shared/utils/format'
import { downloadXlsx } from '@/shared/utils/downloadXlsx'
import type { XlsxSheet } from '@/shared/utils/xlsx'
import { useUrlFilters } from '@/shared/hooks/useUrlFilters'
import { useRecentSearch } from '@/shared/hooks/useRecentSearch'
import { RecentSearchHints } from '@/shared/ui/RecentSearchHints'
import { DateKindToggle, SearchFieldPick } from '@/shared/ui/SearchFieldPick'
import { searchHint } from '@/shared/utils/searchHint'
import { useDeletePrepayment, usePrepayment, usePrepayments, useSavePrepayment } from './prepay.queries'
import { PREPAY_STATES, prepayBalance, prepayRate, prepayState, vatOf, won, type PrepayState } from './prepayMath'
import { LEDGER_HEADERS, ledgerFileName, ledgerSheet, ledgerTable } from './prepayLedger'
import css from './Prepayments.module.css'
import { askConfirm } from '@/shared/ui/dialogs'

/** 결제 방식 (서버 PAY_METHODS 와 같다). */
const PAY_METHODS = ['세금계산서', '카드결제', '현금영수증'] as const

/*
 * 검색 줄 (팀장님 2026-12-03 — 다른 창 준용, PO 승인·정산과 같은 모양):
 *   [생성일|입금일]+[검색 조건 초기화] [날짜 범위 ~] [진행 상태: 등록|소진 중|소진완료 (여러 개)]
 *   [검색분류·검색어] [조회][다운로드]
 * 선결제는 수가 적고 오래 쓰므로 기본은 날짜 조건 없음 · 진행 상태 셋 다. 거르기는 화면에서 한다
 * (서버는 최근 1000건까지 준다 — 서버·DB 는 바꾸지 않았다).
 */
const FILTER_KEYS = ['field', 'term', 'dateKind', 'from', 'to', 'state'] as const

type SearchField = 'all' | 'code' | 'customer' | 'contact' | 'name'
const SEARCH_FIELDS: { value: SearchField; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'code', label: '선결제 코드' },
  { value: 'customer', label: '업체명' },
  { value: 'contact', label: '담당자명' },
  { value: 'name', label: '선결제 이름' },
]
const asField = (v: string): SearchField => SEARCH_FIELDS.find((f) => f.value === v)?.value ?? 'all'

type Kind = 'created' | 'deposit'
const KINDS: Kind[] = ['created', 'deposit']
const asKind = (v: string): Kind => (v === 'deposit' ? 'deposit' : 'created')

/** 진행 상태 토글 — 여러 개, 셋 다 = 전체(주소에서 빈 값), 다 끄면 'none'. */
const STATE_NONE = 'none'
const parseStates = (v: string): PrepayState[] => {
  if (v === STATE_NONE) return []
  const picked = PREPAY_STATES.filter((s) => v.split(',').includes(s))
  return picked.length === 0 ? [...PREPAY_STATES] : picked
}
const STATE_CLASS: Record<PrepayState, string> = {
  등록: css.stateNew,
  '소진 중': css.stateUsing,
  소진완료: css.stateDone,
}

const plusSeven = (v: string) => addDays(v || todayKst(), 7)

function matchesTerm(r: PrepaymentRow, field: SearchField, term: string): boolean {
  const t = term.trim().toLowerCase()
  if (!t) return true
  const pick: Record<Exclude<SearchField, 'all'>, string | null> = {
    code: r.prepayCode,
    customer: r.customerName,
    contact: r.contactName,
    name: r.prepayName,
  }
  const values = field === 'all' ? Object.values(pick) : [pick[field]]
  return values.some((v) => (v ?? '').toLowerCase().includes(t))
}

export function PrepaymentsView() {
  const profileQuery = useProfile()
  const mayWrite = mayWritePrepayment(profileQuery.data)
  const { filters, setFilters, resetFilters, activeCount } = useUrlFilters(FILTER_KEYS)
  const dateKind = asKind(filters.dateKind)
  const states = parseStates(filters.state)
  const [draft, setDraft] = useState({ field: asField(filters.field), term: filters.term, from: filters.from, to: filters.to })
  const recent = useRecentSearch('payment/prepayments')

  const listQuery = usePrepayments('')
  const allRows = listQuery.data
  const rows = useMemo(() => {
    const field = asField(filters.field)
    return (allRows ?? []).filter((r) => {
      if (!states.includes(prepayState(r))) return false
      if (!matchesTerm(r, field, filters.term)) return false
      const day = dateKind === 'deposit' ? r.paidDay ?? '' : toDateInputValue(r.createdAt)
      if (filters.from && (!day || day < filters.from)) return false
      if (filters.to && (!day || day > filters.to)) return false
      return true
    })
  }, [allRows, states, filters.field, filters.term, filters.from, filters.to, dateKind])

  const [editing, setEditing] = useState<PrepaymentRow | null | undefined>(undefined)
  const [memoOf, setMemoOf] = useState<PrepaymentRow | null>(null)
  const [ledgerOf, setLedgerOf] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** 관리 열의 [삭제] — 확인 창을 거친다 (팀장님 2026-12-01). */
  const [deleting, setDeleting] = useState<PrepaymentRow | null>(null)
  const remove = useDeletePrepayment()

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    recent.record(draft.term)
    setFilters({ field: draft.field === 'all' ? '' : draft.field, term: draft.term.trim(), from: draft.from, to: draft.to })
  }

  const onReset = () => {
    setDraft({ field: 'all', term: '', from: '', to: '' })
    resetFilters()
  }

  const toggleState = (s: PrepayState) => {
    const next = states.includes(s) ? states.filter((x) => x !== s) : [...states, s]
    const ordered = PREPAY_STATES.filter((x) => next.includes(x))
    setFilters({ state: ordered.length === 0 ? STATE_NONE : ordered.length === PREPAY_STATES.length ? '' : ordered.join(',') })
  }

  /* 날짜 단추 — 다른 목록과 같다. 반달 단추는 짝 칸도 채운다. */
  /* 1일·16일·15일·말일은 누른 칸에 들어 있는 날짜의 달 기준, 비어 있으면 오늘의 달 (팀장님 2026-12-07). */
  const half = (first: boolean, base: string) => {
    const b = /^\d{4}-\d{2}-\d{2}$/.test(base) ? base : todayKst()
    return { from: dayOfThisMonthKst(first ? 1 : 16, b), to: dayOfThisMonthKst(first ? 15 : 'last', b) }
  }
  const pairTo = (first: boolean) => (v: string) => {
    const h = half(first, v)
    setDraft((p) => ({ ...p, to: h.to }))
    return h.from
  }
  const pairFrom = (first: boolean) => (v: string) => {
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

  /** [다운로드] — 지금 조건으로 보이는 표 그대로. */
  const onDownload = () => {
    const sheet: XlsxSheet = {
      name: '선결제',
      widths: [14, 20, 12, 28, 12, 12, 14, 14, 10, 14, 10, 40],
      rows: [
        ['선결제 코드', '업체명', '담당자명', '선결제 이름', '생성일', '입금일', '선결제액', '소진액', '소진율(%)', '잔액', '진행 상태', '비고'].map((v) => ({ v, bold: true })),
        ...rows.map((r) => [
          r.prepayCode,
          r.customerName ?? '',
          r.contactName ?? '',
          r.prepayName,
          toDateInputValue(r.createdAt),
          r.paidDay ?? '',
          Number(r.totalAmount),
          Number(r.usedAmount),
          prepayRate(r),
          prepayBalance(r),
          prepayState(r),
          r.memo ?? '',
        ]),
      ],
    }
    downloadXlsx(`선결제_${todayKst()}`, sheet)
  }

  const noState = states.length === 0
  const colSpan = mayWrite ? 12 : 11

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          미리 받은 금액(원화)을 <b>작업 매출(공급가 + 세액)</b>로 소진합니다. 선결제 연결은 <b>작업 등록창·그룹 수정창</b>의
          '선결제 소진' 칸에서 하고, 먼저 연결한 작업부터 잔액에서 빠집니다. <b>진행 상태</b>는 소진액에 따라 저절로 바뀝니다.
        </p>
        {mayWrite ? (
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => setEditing(null)}>
            <Icon name="plus" size={13} />
            선결제 생성
          </button>
        ) : null}
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      {remove.error && !deleting ? <ErrorNotice error={remove.error} /> : null}

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>{rows.length}건 표시</span>
          <span className={ui.spacer} />
        </div>

        <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
          <DateKindToggle<Kind>
            kinds={KINDS}
            value={dateKind}
            onChange={(k) => setFilters({ dateKind: k === 'created' ? '' : k })}
            onReset={onReset}
            resetTitle={activeCount > 0 ? `걸린 조건 ${String(activeCount)}개를 모두 풉니다` : '검색 조건을 처음 상태로'}
          />

          <div className={ui.poDateRange}>
            <DateField id="pp-from" label="날짜 범위" value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} quick={fromQuick} />
            <DateField id="pp-to" label="까지" quietLabel value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} quick={toQuick} />
          </div>

          <div className={ui.filterField}>
            <span className={ui.label}>진행 상태</span>
            <span className={ui.payToggles}>
              <span className={ui.jobTabs} role="group" aria-label="진행 상태 (여러 개 선택)">
                {PREPAY_STATES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`${ui.jobTab} ${states.includes(s) ? `${ui.jobTabOn} ${STATE_CLASS[s]}` : ''}`}
                    aria-pressed={states.includes(s)}
                    title="눌러서 켜기·끄기 (여러 개 선택)"
                    onClick={() => toggleState(s)}
                  >
                    {s}
                  </button>
                ))}
              </span>
            </span>
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="pp-field">
              검색분류·검색어
            </label>
            <div className={ui.searchStack}>
              <SearchFieldPick id="pp-field" value={draft.field} fields={SEARCH_FIELDS} onChange={(v) => setDraft((p) => ({ ...p, field: v }))} />
              <input
                id="pp-q"
                aria-label="검색어"
                className={`${ui.input} ${ui.searchInput}`}
                type="search"
                placeholder={searchHint(SEARCH_FIELDS, draft.field)}
                value={draft.term}
                onChange={(e) => setDraft((p) => ({ ...p, term: e.target.value }))}
                list="pp-q-recent"
                autoComplete="off"
              />
              <RecentSearchHints id="pp-q-recent" recent={recent} clearable={false} />
            </div>
          </div>

          <div className={ui.spacer} />

          <div className={ui.payActions}>
            <div className={ui.payActionsTop}>
              <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
                조회
              </button>
              <button type="button" className={ui.btn} disabled={rows.length === 0} onClick={onDownload} title="지금 조건의 표를 엑셀로">
                다운로드
              </button>
            </div>
          </div>
        </form>

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>선결제 코드</th>
                <th>업체명</th>
                <th>담당자명</th>
                <th>선결제 이름</th>
                <th>생성일</th>
                <th>입금일</th>
                <th className={css.num}>선결제액</th>
                <th>소진액 · 소진율</th>
                <th className={css.stateCol}>진행 상태</th>
                <th>비고</th>
                <th>장부</th>
                {mayWrite ? <th>관리</th> : null}
              </tr>
            </thead>
            <tbody>
              <TableState
                isLoading={listQuery.isLoading}
                error={listQuery.error}
                isEmpty={rows.length === 0}
                emptyText={
                  noState
                    ? '진행 상태(등록·소진 중·소진완료)를 하나 이상 켜 주세요.'
                    : activeCount > 0
                      ? '조건에 맞는 선결제가 없습니다.'
                      : '등록된 선결제가 없습니다.'
                }
                colSpan={colSpan}
              />
              {rows.map((r) => {
                const rate = prepayRate(r)
                const over = Number(r.overAmount)
                const state = prepayState(r)
                return (
                  <tr
                    key={r.id}
                    className={mayWrite ? css.clickRow : undefined}
                    onClick={mayWrite ? () => setEditing(r) : undefined}
                    title={mayWrite ? '눌러서 수정' : undefined}
                  >
                    <td className={ui.cellMono}>{r.prepayCode}</td>
                    <td>{r.customerName || <span className={ui.cellMuted}>-</span>}</td>
                    <td>{r.contactName || <span className={ui.cellMuted}>-</span>}</td>
                    <td>{r.prepayName}</td>
                    <td>{r.createdAt ? formatDateFull(r.createdAt) : '-'}</td>
                    <td>{r.paidDay || <span className={ui.cellMuted}>미입금</span>}</td>
                    <td className={css.num}>{won(r.totalAmount)}</td>
                    <td>
                      <div className={css.useCell}>
                        <span className={css.num}>{won(r.usedAmount)}</span>
                        <span className={css.rate}>{rate}%</span>
                        <span className={css.bar} aria-hidden>
                          <span style={{ width: `${rate}%` }} />
                        </span>
                      </div>
                      <div className={css.sub}>
                        잔액 {won(prepayBalance(r))} · 작업 {r.jobCount}건
                        {over > 0 ? <b className={css.over}> · 초과 {won(over)}</b> : null}
                      </div>
                    </td>
                    <td className={css.stateCol}>
                      {/* 소진액으로 저절로 정해진다 — 누르는 단추가 아니다. */}
                      <span className={`${css.stateChip} ${STATE_CLASS[state]}`} title="소진액에 따라 자동으로 정해집니다">
                        {state}
                      </span>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {r.memo ? (
                        <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} onClick={() => setMemoOf(r)}>
                          보기
                        </button>
                      ) : (
                        <span className={ui.cellMuted}>-</span>
                      )}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} onClick={() => setLedgerOf(r.id)}>
                        보기
                      </button>
                    </td>
                    {mayWrite ? (
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className={ui.rowActions}>
                          <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} onClick={() => setEditing(r)}>
                            수정
                          </button>
                          <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnDanger}`} onClick={() => setDeleting(r)}>
                            삭제
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {editing !== undefined ? (
        <PrepaymentFormModal
          row={editing}
          onClose={() => setEditing(undefined)}
          onSaved={(msg) => {
            setEditing(undefined)
            setNotice(msg)
          }}
        />
      ) : null}
      {memoOf ? (
        <Modal title={`비고 — ${memoOf.prepayCode} ${memoOf.prepayName}`} onClose={() => setMemoOf(null)} width={440}>
          <div className={css.memo}>{memoOf.memo}</div>
        </Modal>
      ) : null}
      {ledgerOf ? <LedgerModal id={ledgerOf} onClose={() => setLedgerOf(null)} /> : null}
      {deleting ? (
        <ConfirmDialog
          title="선결제 삭제"
          message={`${deleting.prepayCode} ${deleting.prepayName} 선결제를 지울까요?`}
          detail={Number(deleting.jobCount) > 0 ? `연결된 작업이 ${String(deleting.jobCount)}건 있습니다. 연결을 먼저 풀어야 지울 수 있습니다.` : undefined}
          confirmLabel="삭제"
          pending={remove.isPending}
          onConfirm={() =>
            remove.mutate(deleting.id, {
              onSuccess: () => {
                setNotice(`${deleting.prepayCode} 을(를) 지웠습니다.`)
                setDeleting(null)
              },
              onError: () => setDeleting(null),
            })
          }
          onCancel={() => setDeleting(null)}
        />
      ) : null}
    </div>
  )
}

const digits = (s: string): string => s.replace(/[^\d.]/g, '')

function PrepaymentFormModal({
  row,
  onClose,
  onSaved,
}: {
  row: PrepaymentRow | null
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const save = useSavePrepayment()
  const remove = useDeletePrepayment()
  const [dirty, setDirty] = useState(false)
  const [customer, setCustomer] = useState<PickerOption | null>(
    row?.customerId ? { id: row.customerId, title: row.customerName ?? row.customerId } : null,
  )
  const [contact, setContact] = useState(row?.contactName ?? '')
  const [name, setName] = useState(row?.prepayName ?? '')
  const [supply, setSupply] = useState(row ? String(Number(row.supplyAmount)) : '')
  const [vat, setVat] = useState(row ? String(Number(row.vatAmount)) : '')
  const [vatTouched, setVatTouched] = useState(!!row)
  const [paidDay, setPaidDay] = useState(row?.paidDay ?? '')
  const [memo, setMemo] = useState(row?.memo ?? '')
  /** 결제 방식과 발행일 (팀장님 2026-12-01, db/019). */
  const [payMethod, setPayMethod] = useState(row?.payMethod ?? '')
  const [taxInvoiceDay, setTaxInvoiceDay] = useState(row?.taxInvoiceDay ?? '')
  const [cashReceiptDay, setCashReceiptDay] = useState(row?.cashReceiptDay ?? '')
  const pending = save.isPending || remove.isPending
  const total = (Number(supply) || 0) + (Number(vat) || 0)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    const input: PrepaymentInput = {
      customerId: customer?.id ?? null,
      contactName: contact.trim() || null,
      prepayName: name.trim(),
      supplyAmount: supply || '0',
      vatAmount: vat || '0',
      paidDay: paidDay || null,
      payMethod: payMethod || null,
      // 결제 방식에 맞는 발행일만 남긴다 — 방식을 바꾸면 다른 쪽 날짜는 비운다.
      taxInvoiceDay: payMethod === '세금계산서' ? taxInvoiceDay || null : null,
      cashReceiptDay: payMethod === '현금영수증' ? cashReceiptDay || null : null,
      memo: memo.trim() || null,
    }
    save.mutate(
      { id: row?.id ?? null, input },
      { onSuccess: (saved) => onSaved(row ? `${saved.prepayCode} 을(를) 저장했습니다.` : `${saved.prepayCode} 선결제를 만들었습니다.`) },
    )
  }

  const onDelete = async () => {
    if (!row) return
    if (!(await askConfirm({ title: '선결제 삭제', message: `${row.prepayCode} ${row.prepayName} 선결제를 지울까요?`, confirmLabel: '삭제', tone: 'danger' }))) return
    remove.mutate(row.id, { onSuccess: () => onSaved(`${row.prepayCode} 을(를) 지웠습니다.`) })
  }

  return (
    <Modal
      title={row ? `선결제 수정 — ${row.prepayCode}` : '선결제 생성'}
      onClose={onClose}
      isDirty={dirty}
      width={620}
      footer={
        <>
          {row ? (
            <button type="button" className={`${ui.btn} ${ui.btnDanger}`} onClick={onDelete} disabled={pending || row.jobCount > 0}
              title={row.jobCount > 0 ? '연결된 작업이 있어 지울 수 없습니다' : undefined}>
              삭제
            </button>
          ) : null}
          <span className={ui.spacer} />
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
          <button type="submit" form="prepay-form" className={`${ui.btn} ${ui.btnPrimary}`} disabled={pending || !name.trim()}>
            {row ? '저장' : '만들기'}
          </button>
        </>
      }
    >
      <form id="prepay-form" className={ui.formGrid} onSubmit={submit} onChange={() => setDirty(true)}>
        <ErrorNotice error={save.error ?? remove.error} />
        <div className={ui.field}>
          <CustomerPicker
            suggest
            label="업체"
            value={customer}
            onChange={(o) => {
              setDirty(true)
              setCustomer(o)
            }}
            disabled={pending}
          />
        </div>
        <div className={ui.field}>
          <label className={ui.label} htmlFor="pp-contact">
            담당자명 (업체 쪽)
          </label>
          <input id="pp-contact" className={ui.input} value={contact} onChange={(e) => setContact(e.target.value)} maxLength={200} disabled={pending} />
        </div>
        <div className={`${ui.field} ${ui.fieldWide}`}>
          <label className={ui.label} htmlFor="pp-name">
            선결제 이름 *
          </label>
          <input id="pp-name" className={ui.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} required disabled={pending} />
        </div>
        <div className={`${ui.formRow} ${css.moneyRow}`}>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="pp-supply">
              공급가 (원)
            </label>
            {/* 세 자리 쉼표 (팀장님 2026-12-01) — 화면엔 12,000, 저장은 쉼표 없이. */}
            <NumberInput
              id="pp-supply"
              className={css.numInput}
              value={supply}
              onValueChange={(raw) => {
                const v = digits(raw)
                setSupply(v)
                if (!vatTouched) setVat(vatOf(v))
              }}
              disabled={pending}
            />
          </div>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="pp-vat">
              세액 (원)
            </label>
            <NumberInput
              id="pp-vat"
              className={css.numInput}
              value={vat}
              onValueChange={(raw) => {
                setVatTouched(true)
                setVat(digits(raw))
              }}
              disabled={pending}
            />
          </div>
          <div className={ui.field}>
            <span className={ui.label}>합계 (원)</span>
            <div className={css.totalBox}>{won(total)}</div>
          </div>
        </div>
        {/* 다른 창의 날짜 칸과 같은 모양 — 글자칸 + 달력 아이콘 + 오늘·+N (팀장님 2026-12-01). */}
        <DateField
          id="pp-paid"
          label="선결제액 입금일"
          value={paidDay}
          onChange={(v) => {
            setDirty(true)
            setPaidDay(v)
          }}
          disabled={pending}
        />
        <div className={ui.field}>
          <label className={ui.label} htmlFor="pp-method">
            결제 방식
          </label>
          <select id="pp-method" className={ui.select} value={payMethod} onChange={(e) => setPayMethod(e.target.value)} disabled={pending}>
            <option value="">선택 안 함</option>
            {PAY_METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
        {payMethod === '세금계산서' ? (
          <DateField
            id="pp-tax-invoice"
            label="세금계산서 발행일"
            value={taxInvoiceDay}
            onChange={(v) => {
              setDirty(true)
              setTaxInvoiceDay(v)
            }}
            disabled={pending}
          />
        ) : payMethod === '현금영수증' ? (
          <DateField
            id="pp-cash-receipt"
            label="현금영수증 발행일"
            value={cashReceiptDay}
            onChange={(v) => {
              setDirty(true)
              setCashReceiptDay(v)
            }}
            disabled={pending}
          />
        ) : null}
        <div className={`${ui.field} ${ui.fieldWide}`}>
          <label className={ui.label} htmlFor="pp-memo">
            비고
          </label>
          <textarea id="pp-memo" className={ui.textarea} rows={4} value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={5000} disabled={pending} />
        </div>
        <p className={`${ui.hint} ${ui.fieldWide}`}>세액은 공급가의 10% 로 먼저 채워집니다(직접 고칠 수 있습니다). 원화만 받습니다.</p>
      </form>
    </Modal>
  )
}

/** 선결제 장부 창 — 업무 워크시트(영업 정산 칸)에서도 띄운다 (팀장님 2026-12-03). */
export function LedgerModal({ id, onClose }: { id: string; onClose: () => void }) {
  const detailQuery = usePrepayment(id)
  const d: PrepaymentDetail | undefined = detailQuery.data
  const table = d ? ledgerTable(d) : null
  return (
    <Modal
      title={d ? `장부 — ${d.prepayment.prepayCode} ${d.prepayment.prepayName}` : '장부'}
      onClose={onClose}
      width={1100}
      footer={
        <>
          <span className={ui.spacer} />
          <button type="button" className={ui.btn} onClick={onClose}>
            닫기
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            disabled={!d}
            onClick={() => d && downloadXlsx(ledgerFileName(d), ledgerSheet(d))}
          >
            <Icon name="download" size={13} />
            엑셀 다운로드
          </button>
        </>
      }
    >
      <ErrorNotice error={detailQuery.error} sticky />
      {detailQuery.isLoading ? <p className={ui.hint}>불러오는 중…</p> : null}
      {table ? (
        <>
          <dl className={css.info}>
            {table.info.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v || '-'}</dd>
              </div>
            ))}
          </dl>
          <div className={css.sheetWrap}>
            <table className={css.sheet}>
              <thead>
                <tr>
                  <th className={css.rowNo} />
                  {LEDGER_HEADERS.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={i} className={r.kind === 'job' ? undefined : css.boldRow}>
                    <td className={css.rowNo}>{i + 1}</td>
                    {r.cells.map((c, ci) => (
                      <td key={ci} className={typeof c === 'number' ? css.num : undefined}>
                        {typeof c === 'number' ? (
                          <span className={ci === 9 && c > 0 ? css.over : undefined}>{won(c)}</span>
                        ) : (
                          c
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </Modal>
  )
}
