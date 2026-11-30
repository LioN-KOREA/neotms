/**
 * NAS 경로 + 복사 아이콘 단추 (팀장님 2026-11-25, 아이콘·제자리 알림 2026-11-30).
 *
 * 브라우저는 보안 때문에 \nas\... 같은 네트워크 경로를 눌러 열 수 없다. 그래서 경로를 복사해 두고
 * 탐색기 주소창에 붙여 넣게 한다.
 *
 * 복사됨 알림은 **단추 바로 위에 떠 있다가 사라진다** — 화면 위쪽 안내 띠로 띄우면 그 띠가 끼어들며
 * 화면 전체가 밀려 내려가 화면이 바뀐 것처럼 보였다 (팀장님 2026-11-30 녹화).
 */
import { useRef, useState } from 'react'
import { Icon } from './Icon'
import ui from './ui.module.css'

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function PathCopy(props: { path: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle')
  const timer = useRef<number | null>(null)
  const flash = (next: 'ok' | 'fail') => {
    setState(next)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), 1600)
  }
  return (
    <span className={ui.pathCopy}>
      <span className={ui.pathText} title={props.path}>
        {props.path}
      </span>
      <span className={ui.copyWrap}>
        <button
          type="button"
          className={`${ui.copyBtn} ${state === 'ok' ? ui.copyBtnOk : ''}`}
          title="경로 복사 — 탐색기 주소창에 붙여 넣으세요"
          aria-label="경로 복사"
          onClick={() => {
            void copyText(props.path).then((ok) => flash(ok ? 'ok' : 'fail'))
          }}
        >
          <Icon name={state === 'ok' ? 'check' : 'copy'} size={14} />
        </button>
        {state !== 'idle' ? (
          <span className={ui.copyTip} role="status">
            {state === 'ok' ? '복사됨' : '복사하지 못했습니다'}
          </span>
        ) : null}
      </span>
    </span>
  )
}
