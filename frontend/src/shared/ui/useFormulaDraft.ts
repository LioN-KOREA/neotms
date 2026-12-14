/**
 * 손으로 만든 등록창 시트(HTML 입력란)의 산술 수식 (팀장님 2026-12-14).
 * 숫자 칸은 치는 대로 숫자만 받으므로 '=' 로 시작하면 그 칸에만 글을 잠시 들고 있다가,
 * 칸을 떠날 때(blur — Enter·Tab·방향키로 옮겨도) 계산한 숫자를 칸에 넣는다. Esc 면 버린다.
 *
 *   const fx = useFormulaDraft()
 *   <input value={fx.show(key, shown)} onChange={(e) => { if (fx.typing(key, e.target.value)) return; …숫자 넣기 }}
 *          onBlur={() => fx.commit(key, (v) => …숫자 넣기)} onKeyDown={(e) => { if (e.key === 'Escape') fx.cancel() }} />
 */
import { useEffect, useRef, useState } from 'react'
import { evalArithmetic, isArithmetic } from '../sheetArithmetic'
import { showAlert } from './dialogs'
import { attachAddressPick, sheetCellReader } from './formulaCells'

export function useFormulaDraft() {
  const [draft, setDraft] = useState<{ key: string; text: string } | null>(null)
  const draftRef = useRef(draft)
  /** 수식을 치는 입력란 — 칸 주소를 읽고, 다른 칸을 누르면 주소를 넣는다. */
  const [field, setField] = useState<HTMLInputElement | null>(null)
  const put = (v: { key: string; text: string } | null) => {
    draftRef.current = v
    setDraft(v)
  }
  const editingKey = draft?.key ?? null
  useEffect(() => {
    if (!field || editingKey === null) return
    return attachAddressPick(
      field,
      () => draftRef.current?.text ?? '',
      (next) => {
        if (draftRef.current) put({ ...draftRef.current, text: next })
      },
    )
  }, [field, editingKey])
  return {
    /** 칸에 보일 글 — 수식을 치는 중이면 그 글. */
    show: (key: string, shown: string) => (draft && draft.key === key ? draft.text : shown),
    /** 친 글 — 수식이면 들고 있고 true (화면은 값을 바꾸지 않는다). el = 그 입력란(칸 주소용). */
    typing: (key: string, text: string, el?: HTMLInputElement | null): boolean => {
      if (isArithmetic(text)) {
        put({ key, text })
        if (el && el !== field) setField(el)
        return true
      }
      if (draftRef.current?.key === key) put(null)
      return false
    },
    /** 칸을 떠날 때 — 계산해서 넣는다(칸 주소는 그 시트 칸 값). 못 하면 안내하고 원래 값 그대로. */
    commit: (key: string, apply: (value: string) => void, el?: HTMLElement | null) => {
      const d = draftRef.current
      if (!d || d.key !== key) return
      const text = d.text
      put(null)
      const r = evalArithmetic(text, sheetCellReader(el ?? field))
      if (!r) return
      if (r.ok) apply(r.value)
      else void showAlert({ title: '수식', message: `'${text.trim()}' 을(를) 계산할 수 없습니다.`, detail: r.reason, tone: 'warn' })
    },
    cancel: () => put(null),
    /** 수식을 치는 중인 칸 열쇠. */
    editing: editingKey,
  }
}
