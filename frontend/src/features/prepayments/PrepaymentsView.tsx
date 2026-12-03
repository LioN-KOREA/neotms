/*
 * 결제 > 선결제 (팀장님 2026-11-30, db/018).
 *
 * 미리 받은 돈을 작업 매출(공급가 + 세액)로 소진해 나간다. 선결제 연결은 작업 등록창·그룹 수정창에서 한다.
 *   * 목록: 코드 / 업체명 / 담당자명 / 선결제 이름 / 생성일 / 입금일 / 선결제액 / 소진액·소진율 / 비고 [보기] / 장부 [보기] / 관리 [수정][삭제] (2026-12-01)
 *   * 소진액은 선결제액까지만, 넘친 만큼은 빨간 '초과' 로 따로 (그 금액은 프로젝트에서 추가 정산).
 *   * 생성·수정·삭제는 영업·경영지원부·MICE·IMC·관리자만 (mayWritePrepayment, 서버도 같은 기준).
 */
import { useState, type FormEvent } from 'react'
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
import { formatDateFull } from '@/shared/utils/format'
import { downloadXlsx } from '@/shared/utils/downloadXlsx'
import { useDeletePrepayment, usePrepayment, usePrepayments, useSavePrepayment } from './prepay.queries'
import { prepayBalance, prepayRate, vatOf, won } from './prepayMath'
import { LEDGER_HEADERS, ledgerFileName, ledgerSheet, ledgerTable } from './prepayLedger'
import css from './Prepayments.module.css'
import { askConfirm } from '@/shared/ui/dialogs'

/** 결제 방식 (서버 PAY_METHODS 와 같다). */
const PAY_METHODS = ['세금계산서', '카드결제', '현금영수증'] as const

export function PrepaymentsView() {
  const profileQuery = useProfile()
  const mayWrite = mayWritePrepayment(profileQuery.data)
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const listQuery = usePrepayments(q)
  const rows = listQuery.data ?? []
  const [editing, setEditing] = useState<PrepaymentRow | null | undefined>(undefined)
  const [memoOf, setMemoOf] = useState<PrepaymentRow | null>(null)
  const [ledgerOf, setLedgerOf] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** 관리 열의 [삭제] — 확인 창을 거친다 (팀장님 2026-12-01). */
  const [deleting, setDeleting] = useState<PrepaymentRow | null>(null)
  const remove = useDeletePrepayment()

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    setQ(text.trim())
  }

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          미리 받은 금액(원화)을 <b>작업 매출(공급가 + 세액)</b>로 소진합니다. 선결제 연결은 <b>작업 등록창·그룹 수정창</b>의
          '선결제 소진' 칸에서 하고, 먼저 연결한 작업부터 잔액에서 빠집니다.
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
          <span>{rows.length}건</span>
          <span className={ui.spacer} />
          <form className={css.search} onSubmit={onSearch}>
            <input
              className={`${ui.input} ${ui.searchInput}`}
              type="search"
              placeholder="코드·업체·담당자·이름"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="선결제 검색"
            />
            <button type="submit" className={`${ui.btn} ${ui.btnSm}`}>
              검색
            </button>
          </form>
        </div>
        <div className={ui.tableWrap}>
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
                emptyText={q ? '조건에 맞는 선결제가 없습니다.' : '등록된 선결제가 없습니다.'}
                colSpan={mayWrite ? 11 : 10}
              />
              {rows.map((r) => {
                const rate = prepayRate(r)
                const over = Number(r.overAmount)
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

function LedgerModal({ id, onClose }: { id: string; onClose: () => void }) {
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
