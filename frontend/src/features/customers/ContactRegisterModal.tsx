import { useState } from 'react'
import { useAddCustomerContact } from '@/apis/queries/neotms.mutation'
import type { CustomerRow } from '@/apis/neotms.types'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { ContactSheet } from './ContactSheet'
import { contactRowsOf, isBlankRow, readContactRows, type ContactSheetRow } from './contactSheetModel'

/**
 * [담당자 등록] 창 (팀장님 2026-12-10) — 고객사 목록의 [담당자 등록] → 고객사 고르기 → 이 창.
 * 고객사 수정창과 따로, **담당자 입력만** 있는 창: 맨 위에 고른 고객사, 그 아래 담당자 엑셀 시트(빈 줄).
 * 여러 줄을 한 번에 붙여넣어 등록할 수 있다. 저장은 줄마다 POST /customers/:id/contacts (프로젝트 창의 담당자 추가와 같은 길).
 */
export function ContactRegisterModal(props: {
  customer: CustomerRow
  onChangeCustomer: () => void
  onClose: () => void
  onSaved: (message: string) => void
  /** 첫 줄 미리 채우기 (데일리리스트에서 목록에 없는 담당자를 적었을 때, 팀장님 2026-12-17). */
  initial?: { name?: string; phone?: string; email?: string }
  /** 저장한 직후 — 첫 번째로 등록한 담당자. */
  onCreated?: (c: { name: string; phone: string; email: string }) => void
}) {
  const add = useAddCustomerContact()
  const [rows, setRows] = useState<ContactSheetRow[]>(() => {
    const list = contactRowsOf([], 5)
    const first = list[0]
    const init = props.initial
    if (first && init) {
      const phone = (init.phone ?? '').trim()
      // 칸 순서: 이름·부서·직책·연락처·핸드폰·이메일·비고. 01 로 시작하면 핸드폰.
      first.cells = first.cells.map((v, i) => (i === 0 ? (init.name ?? '') : i === 3 && !/^01/.test(phone) ? phone : i === 4 && /^01/.test(phone) ? phone : i === 5 ? (init.email ?? '') : v))
    }
    return list
  })
  const [bad, setBad] = useState<ReadonlyMap<number, string>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const name = props.customer.cusName ?? props.customer.cusCode ?? ''
  const filled = readContactRows(rows).contacts.length

  const save = async () => {
    const read = readContactRows(rows)
    if (read.contacts.length === 0) {
      setError('등록할 담당자를 적어 주세요. 이름과 이메일은 꼭 필요합니다.')
      return
    }
    if (read.bad.size > 0) {
      setBad(read.bad)
      const [line, why] = [...read.bad][0]!
      setError(`${String(line + 1)}행: ${why}. 이름·이메일을 채우거나 줄을 비워 주세요.`)
      return
    }
    setBusy(true)
    setError(null)
    let done = 0
    try {
      for (const c of read.contacts) {
        const { id: _id, ...input } = c
        await add.mutateAsync({ customerId: props.customer.id, input })
        done += 1
      }
      props.onSaved(`${name} 에 담당자 ${String(done)}명을 등록했습니다.`)
      const one = read.contacts[0]
      if (one) props.onCreated?.({ name: one.name ?? '', phone: one.mobile || one.phone || '', email: one.email ?? '' })
      props.onClose()
    } catch (e) {
      // 앞줄은 이미 저장됐다 — 저장된 줄은 시트에서 빼고, 남은 줄만 다시 등록하게 한다.
      if (done > 0) {
        let saved = done
        setRows(rows.filter((r) => isBlankRow(r) || saved-- <= 0))
      }
      setError(`${done > 0 ? `${String(done)}명은 등록했고, ` : ''}다음 줄에서 멈췄습니다: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`담당자 등록 — ${name}`}
      onClose={props.onClose}
      isDirty={filled > 0 && !busy}
      width={900}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={props.onClose} disabled={busy}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void save()} disabled={busy || filled === 0}>
            {busy ? '저장 중…' : `등록${filled > 0 ? ` (${String(filled)}명)` : ''}`}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className={ui.label} style={{ margin: 0 }}>
            고객사
          </span>
          <strong>{name}</strong>
          <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={props.onChangeCustomer} disabled={busy}>
            고객사 바꾸기
          </button>
        </div>
        <p className={ui.hint} style={{ margin: 0 }}>
          한 줄에 한 명씩 적습니다. 이름·이메일은 필수, 연락처·핸드폰은 숫자만 쳐도 하이픈이 붙습니다. 엑셀에서 여러 줄을 복사해 칸을 누르고 Ctrl+V 해도 됩니다.
        </p>
        <ContactSheet
          rows={rows}
          onChange={(next) => {
            setRows(next)
            setBad(new Map())
            setError(null)
          }}
          bad={bad}
          disabled={busy}
          height={360}
        />
        {error ? <ErrorNotice error={error} /> : null}
      </div>
    </Modal>
  )
}
