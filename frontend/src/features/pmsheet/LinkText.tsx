import { findUrl } from '@/shared/sheetLink'
import { openLinkCard } from './sheetPopups'
import css from './SheetPopups.module.css'

/** 표(인계·완료 업무)의 글 — 주소가 있으면 시트처럼 링크, 누르면 카드. */
export function LinkText({ text }: { text: string }) {
  const found = findUrl(text)
  if (!found) return <>{text}</>
  return (
    <>
      {text.slice(0, found.start)}
      <button type="button" className={css.textLink} onClick={(e) => openLinkCard({ url: found.url }, e.currentTarget.getBoundingClientRect())}>
        {text.slice(found.start, found.end)}
      </button>
      {text.slice(found.end)}
    </>
  )
}
