/** 리포트 고객사 검색란 (팀장님 2026-12-18) — 회색 추천 글자를 Tab 으로 받아들인다. */
import { fitList } from '@/shared/ui/fitInView'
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
  /** 친 글과 가장 잘 맞는 순 — 같음 > 앞글자 일치 > 앞쪽에 포함, 같으면 이름 순. */
  const ranked = useMemo(() => {
    const t = text.trim().toLowerCase()
    if (!t) return []
    const score = (n: string) => {
      const l = n.toLowerCase()
      if (l === t) return 0
      if (l.startsWith(t)) return 1
      const at = l.indexOf(t)
      return at < 0 ? 99 : 2 + at / 1000
    }
    return customers
      .map((c) => ({ c, sc: score(c.name) }))
      .filter((x) => x.sc < 99)
      .sort((a, b) => a.sc - b.sc || a.c.name.localeCompare(b.c.name, 'ko'))
      .map((x) => x.c)
  }, [customers, text])
  const names = useMemo(() => ranked.map((c) => c.name), [ranked])
  const hint = ghostOf(text, names)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const pick = (c: ReportCustomer) => {
    onTextChange(c.name)
    onResolve(c)
    setOpen(false)
    setActive(-1)
  }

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
          setOpen(true)
          setActive(-1)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Tab' && hint && !e.shiftKey) {
            e.preventDefault()
            onTextChange(hint)
            resolve(hint)
            setOpen(false)
          } else if (e.key === 'ArrowDown' && ranked.length > 0) {
            e.preventDefault()
            setOpen(true)
            setActive((i) => Math.min(i + 1, ranked.length - 1))
          } else if (e.key === 'ArrowUp' && ranked.length > 0) {
            e.preventDefault()
            setActive((i) => Math.max(i - 1, 0))
          } else if (e.key === 'Enter' && open && active >= 0 && ranked[active]) {
            e.preventDefault()
            pick(ranked[active])
          } else if (e.key === 'Escape') {
            setOpen(false)
          }
        }}
      />
      {open && ranked.length > 0 ? (
        <ul ref={(el) => fitList(el)} className={css.custList} role="listbox" aria-label="고객사 추천">
          {ranked.map((c, i) => (
            <li
              key={c.id}
              role="option"
              aria-selected={i === active}
              className={`${css.custItem} ${i === active ? css.custItemOn : ''}`}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(c)
              }}
              onMouseEnter={() => setActive(i)}
            >
              {c.name}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
