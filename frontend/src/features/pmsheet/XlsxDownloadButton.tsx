/**
 * 시트 도구모음의 엑셀 다운로드 단추 (팀장님 2026-12-09 — 모든 시트 공통 규칙: 아이콘 + 글).
 * 누르면 `make()` 가 파일을 만들어 내려받는다. 만드는 동안은 다시 누를 수 없다.
 */
import { useState } from 'react'
import css from './PmSheet.module.css'

export function XlsxDownloadButton({ make, onError }: { make: () => Promise<void>; onError?: (message: string) => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className={css.iconTool}
      style={{ gap: 4, display: 'inline-flex', alignItems: 'center' }}
      title="엑셀로 다운로드 — 보이는 서식·열 폭 그대로 (숨긴 열·행도 숨긴 채로)"
      aria-label="엑셀로 다운로드"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        make()
          .catch((e: unknown) => onError?.(e instanceof Error ? e.message : '엑셀 파일을 만들지 못했습니다.'))
          .finally(() => setBusy(false))
      }}
    >
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="#1D6F42" />
        <path d="M5 4.5l2.2 3.5L5 11.5h1.6L8 9.2l1.4 2.3H11L8.8 8 11 4.5H9.4L8 6.8 6.6 4.5z" fill="#fff" />
      </svg>
      <span style={{ fontSize: 12 }}>{busy ? '만드는 중…' : '엑셀'}</span>
    </button>
  )
}
