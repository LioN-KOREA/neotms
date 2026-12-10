/**
 * 앱 안의 확인·안내·입력 창을 그린다 (팀장님 2026-12-02). 부르는 쪽은 `dialogs.ts` 의
 * `askConfirm`·`showAlert`·`askText`. AppRoot 에 하나만 둔다.
 */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cancelAllDialogs, dialogQueue, done, subscribeDialogs, type DialogRequest, type DialogTone } from './dialogs'
import { Modal } from './Modal'
import ui from './ui.module.css'

const ICON: Record<DialogTone, string> = { question: '?', warn: '!', danger: '!', info: 'i' }
const ICON_CLASS: Record<DialogTone, string | undefined> = {
  question: undefined,
  warn: undefined,
  danger: ui.confirmIconDanger,
  info: ui.confirmIconInfo,
}

function Body(props: { tone: DialogTone; message: ReactNode; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className={ui.confirmBody}>
      <span className={`${ui.confirmIcon} ${ICON_CLASS[props.tone] ?? ''}`} aria-hidden="true">
        {ICON[props.tone]}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p className={ui.confirmMsg}>{props.message}</p>
        {props.detail ? <div className={ui.confirmDetail}>{props.detail}</div> : null}
        {props.children}
      </div>
    </div>
  )
}

function TextDialog(props: { req: Extract<DialogRequest, { kind: 'text' }>; close: () => void }) {
  const { opts } = props.req
  const [value, setValue] = useState(opts.initial ?? '')
  const finish = (v: string | null) => {
    props.req.resolve(v)
    props.close()
  }
  return (
    <Modal
      title={opts.title ?? '입력'}
      width={420}
      onClose={() => finish(null)}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={() => finish(null)}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => finish(value)}>
            {opts.confirmLabel ?? '확인'}
          </button>
        </>
      }
    >
      <Body tone="question" message={opts.message}>
        <input
          className={ui.input}
          style={{ width: '100%' }}
          value={value}
          placeholder={opts.placeholder}
          autoFocus
          onFocus={(e) => e.target.select()}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              finish(value)
            }
          }}
        />
        {opts.suggestions && opts.suggestions.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 8, maxHeight: 180, overflow: 'auto' }}>
            {opts.suggestions.map((sg) => (
              <button
                key={sg}
                type="button"
                className={ui.btn}
                style={{ padding: '2px 8px', fontSize: 12, ...(sg === value ? { borderColor: '#EC9820', color: '#B86E00', fontWeight: 600 } : {}) }}
                onClick={() => setValue(sg)}
              >
                {sg}
              </button>
            ))}
          </div>
        ) : null}
      </Body>
    </Modal>
  )
}

function OneDialog(props: { req: DialogRequest }) {
  const { req } = props
  const close = () => done(req.id)
  if (req.kind === 'text') return <TextDialog req={req} close={close} />
  if (req.kind === 'alert') {
    const o = req.opts
    const ok = () => {
      req.resolve()
      close()
    }
    return (
      <Modal
        title={o.title ?? '알림'}
        width={420}
        onClose={ok}
        footer={
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={ok} autoFocus>
            {o.okLabel ?? '확인'}
          </button>
        }
      >
        <Body tone={o.tone ?? 'info'} message={o.message} detail={o.detail} />
      </Modal>
    )
  }
  const o = req.opts
  const tone = o.tone ?? 'question'
  const answer = (v: boolean) => {
    req.resolve(v)
    close()
  }
  return (
    <Modal
      title={o.title ?? '확인'}
      width={420}
      onClose={() => answer(false)}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={() => answer(false)}>
            {o.cancelLabel ?? '취소'}
          </button>
          <button type="button" className={`${ui.btn} ${tone === 'danger' ? ui.btnDanger : ui.btnPrimary}`} onClick={() => answer(true)} autoFocus>
            {o.confirmLabel ?? '확인'}
          </button>
        </>
      }
    >
      <Body tone={tone} message={o.message} detail={o.detail} />
    </Modal>
  )
}

/** 앱에 하나 — 줄 선 창 중 맨 앞 하나를 그린다. */
export function DialogHost() {
  const list = useSyncExternalStore(subscribeDialogs, dialogQueue)
  // 앱이 내려가면 남은 창은 '취소' 로 끝낸다 — 기다리는 코드가 멈춰 있지 않게.
  useEffect(() => cancelAllDialogs, [])
  const top = list[0]
  if (!top) return null
  return createPortal(<OneDialog key={top.id} req={top} />, document.body)
}
