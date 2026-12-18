/** 리포트 고객사 검색란 (팀장님 2026-12-18) — 회색 추천 글자를 Tab 으로 받아들인다. */
import { useEffect, useMemo, useState } from 'react'
import { useCustomers } from '@/apis/queries/neotms.query'
import { ghostOf } from '@/features/pmsheet/sheetFormat'
import css from './ReportsView.module.css'

export interface ReportCustomer {
  id: string
  name: string
}

export function ReportCustomerInput(props: {
  text: string
  onTextChange: (text: string) => void
  /** 글자가 고객사 이름과 정확히 맞을 때만 값이 있다. */
  onResolve: (customer: ReportCustomer | null) => void
  invalid: boolean
}) {
  const { text, onTextChange, onResolve, invalid } = props
  const [term, setTerm] = useState('')

  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), 200)
    return () => clearTimeout(t)
  }, [text])

  const list = useCustomers({ limit: 12, q: term || undefined }, term.length > 0)
  const customers = useMemo(
    () => (list.data?.pages.flatMap((p) => p.items) ?? []).filter((c) => c.cusName).map((c) => ({ id: c.id, name: c.cusName as string })),
    [list.data],
  )
  const names = useMemo(() => customers.map((c) => c.name), [customers])
  const hint = ghostOf(text, names)

  const resolve = (value: string) => {
    const hit = customers.find((c) => c.name.toLowerCase() === value.trim().toLowerCase())
    onResolve(hit ?? null)
  }

  // 추천 목록이 늦게 도착해도 이미 친 글자가 정확히 맞으면 잡는다.
  useEffect(() => {
    if (text.trim()) resolve(text)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers])

  return (
    <div className={css.custWrap}>
      <div className={css.custGhost} aria-hidden="true">
        {hint ? (
          <>
            <span className={css.custGhostTyped}>{text}</span>
            {hint.slice(text.length)}
          </>
        ) : null}
      </div>
      <input
        id="rf-customer"
        className={`${css.custInput} ${invalid ? css.custInvalid : ''}`}
        value={text}
        autoComplete="off"
        placeholder="고객사 검색"
        onChange={(e) => {
          onTextChange(e.currentTarget.value)
          resolve(e.currentTarget.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Tab' && hint && !e.shiftKey) {
            e.preventDefault()
            onTextChange(hint)
            resolve(hint)
          }
        }}
      />
    </div>
  )
}
