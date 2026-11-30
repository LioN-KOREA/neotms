/*
 * 작업 등록창·그룹 수정창의 '선결제 소진' 칸 (팀장님 2026-11-30).
 *
 * 기본은 "해당 없음". [선결제 선택] 을 누르면 검색 + 선결제 목록이 뜨고, 하나를 골라 [확인] 한다.
 * 잔액이 함께 보이고, 저장할 때 작업 금액이 잔액보다 크면 창이 한 번 알린다(연결은 된다 — 모자란 만큼은
 * 프로젝트에서 '추가 정산 필요').
 */
import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '@/shared/ui/Modal'
import { TableState } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import { usePrepayments } from './prepay.queries'
import { pickOf, prepayBalance, won, type PrepayPick } from './prepayMath'
import css from './Prepayments.module.css'

export function PrepayField({
  value,
  onChange,
  disabled = false,
  mixed = false,
}: {
  value: PrepayPick | null
  onChange: (v: PrepayPick | null) => void
  disabled?: boolean
  /** 그룹의 작업마다 선결제가 다를 때 — 고르면 모든 작업에 같은 선결제가 들어간다. */
  mixed?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className={ui.field}>
      <span className={ui.label}>선결제 소진</span>
      <div className={css.prepayField}>
        <span className={value ? css.prepayValue : css.prepayNone}>
          {value ? (
            <>
              <b>{value.code}</b> {value.name}
              {value.balance !== null ? <span className={css.sub}> · 잔액 {won(value.balance)}원</span> : null}
            </>
          ) : mixed ? (
            '작업마다 다름'
          ) : (
            '해당 없음'
          )}
        </span>
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => setOpen(true)} disabled={disabled}>
          선결제 선택
        </button>
        {value ? (
          <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} onClick={() => onChange(null)} disabled={disabled}
            title="선결제 연결을 풉니다 (해당 없음)">
            해제
          </button>
        ) : null}
      </div>
      {open ? (
        <PrepayPickerModal
          currentId={value?.id ?? null}
          onClose={() => setOpen(false)}
          onPick={(p) => {
            onChange(p)
            setOpen(false)
          }}
        />
      ) : null}
    </div>
  )
}

export function PrepayPickerModal({
  currentId,
  onPick,
  onClose,
}: {
  currentId: string | null
  onPick: (p: PrepayPick) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<string | null>(currentId)
  const listQuery = usePrepayments(q)
  const rows = listQuery.data ?? []
  const chosen = rows.find((r) => r.id === sel) ?? null
  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setQ(text.trim())
  }
  /*
   * 작업 창 위에 뜨는 창이다. Esc 는 이 창만 닫는다 — 아래 작업 창의 Esc(문서 단계)까지 가면 입력 중인 작업 창이
   * 닫히려 한다. 창 단계(capture)에서 먼저 받아 멈춘다. 그리고 몸체(body)에 따로 그려 작업 창 안쪽에 갇히지 않게 한다.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return createPortal(
    <Modal
      title="선결제 선택"
      onClose={onClose}
      width={820}
      footer={
        <>
          <span className={ui.spacer} />
          <button type="button" className={ui.btn} onClick={onClose}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={!chosen} onClick={() => chosen && onPick(pickOf(chosen))}>
            확인
          </button>
        </>
      }
    >
      <form className={css.search} onSubmit={onSearch}>
        <input
          className={`${ui.input} ${ui.searchInput}`}
          type="search"
          placeholder="코드·업체·담당자·이름"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="선결제 검색"
          autoFocus
        />
        <button type="submit" className={`${ui.btn} ${ui.btnSm}`}>
          검색
        </button>
      </form>
      <div className={`${ui.tableWrap} ${css.pickWrap}`}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th />
              <th>코드</th>
              <th>업체명</th>
              <th>선결제 이름</th>
              <th className={css.num}>선결제액</th>
              <th className={css.num}>잔액</th>
            </tr>
          </thead>
          <tbody>
            <TableState
              isLoading={listQuery.isLoading}
              error={listQuery.error}
              isEmpty={rows.length === 0}
              emptyText="선결제가 없습니다."
              colSpan={6}
            />
            {rows.map((r) => {
              const bal = prepayBalance(r)
              return (
                <tr
                  key={r.id}
                  className={`${css.clickRow} ${sel === r.id ? css.pickedRow : ''}`}
                  onClick={() => setSel(r.id)}
                  onDoubleClick={() => onPick(pickOf(r))}
                >
                  <td>
                    <input type="radio" name="prepay-pick" checked={sel === r.id} onChange={() => setSel(r.id)} aria-label={r.prepayCode} />
                  </td>
                  <td className={ui.cellMono}>{r.prepayCode}</td>
                  <td>{r.customerName || '-'}</td>
                  <td>{r.prepayName}</td>
                  <td className={css.num}>{won(r.totalAmount)}</td>
                  <td className={`${css.num} ${bal <= 0 ? css.over : ''}`}>{won(bal)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Modal>,
    document.body,
  )
}
