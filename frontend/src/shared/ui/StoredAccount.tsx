/**
 * 보내는 계정 (저장된 하이웍스 계정) — 회색 바탕의 비활성 입력칸 + 옆에 [직접 입력] 버튼 (팀장님 2026-12-07).
 * 하이웍스 메일을 보내는 모든 창(의뢰메일·인계 메일·JOB 인계·청구 요청)이 같은 모양으로 쓴다.
 */
import type { CSSProperties } from 'react'
import ui from './ui.module.css'

export function StoredAccount(props: { hint: string | null | undefined; onManual: () => void; disabled?: boolean; id?: string; style?: CSSProperties }) {
  const id = props.id ?? 'stored-hiworks-account'
  return (
    <div className={ui.field} style={props.style}>
      <label className={ui.label} htmlFor={id}>
        보내는 계정
      </label>
      <div className={ui.storedAccount}>
        <input id={id} className={`${ui.input} ${ui.storedAccountInput}`} value={props.hint ?? '-'} disabled readOnly />
        <button type="button" className={ui.btn} onClick={props.onManual} disabled={props.disabled}>
          직접 입력
        </button>
      </div>
    </div>
  )
}
