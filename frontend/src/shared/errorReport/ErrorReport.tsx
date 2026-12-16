/**
 * 머리줄 [오류 보고] 단추와 보고 창 (팀장님 2026-12-15, db/047).
 *
 *   * 단추를 누르면 그 순간의 화면을 찍고(html2canvas-pro) 창을 연다.
 *   * 캡처 위를 끌면 빨간 네모 — 되돌리기 · 모두 지우기 · 다시 찍기 · 캡처 빼기.
 *   * 위치는 지금 메뉴(묶음 › 메뉴)와 주소가 자동으로 들어간다 (고칠 수 있음).
 *   * [전송] — 내용 + 위치 + 직전 행동 기록·오류 글(actionLog) + 브라우저 정보를 저장하고, 캡처는 S3 에 바로 올린다.
 *     시스템관리자에게 앱 알림이 간다.
 * 열려 있는 창의 머리줄에도 같은 단추가 있다 (2026-12-16) — 그때는 위치에 창 제목을 붙인다.
 * 창 안의 일은 행동 기록에 넣지 않는다 (data-error-report).
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import html2canvas from 'html2canvas-pro'
import { sendErrorReport } from '@/apis/errorReport.api'
import { Modal } from '@/shared/ui/Modal'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import ui from '@/shared/ui/ui.module.css'
import { snapshotLog } from './actionLog'

type Rect = { x: number; y: number; w: number; h: number }
type Shot = { canvas: HTMLCanvasElement; width: number; height: number }

/** 캡처 최대 폭 — 넓은 화면은 줄여서 (용량). */
const MAX_W = 1920
const RED = '#e53935'

async function captureScreen(): Promise<Shot | null> {
  try {
    const w = window.innerWidth
    const h = window.innerHeight
    const scale = Math.min(window.devicePixelRatio || 1, MAX_W / w)
    const canvas = await html2canvas(document.body, {
      x: window.scrollX,
      y: window.scrollY,
      width: w,
      height: h,
      windowWidth: w,
      windowHeight: h,
      scale,
      logging: false,
      useCORS: true,
      backgroundColor: '#ffffff',
      // 떠 있는 알림·이 단추의 말풍선은 빼고.
      ignoreElements: (el) => el instanceof HTMLElement && el.dataset['errorReport'] !== undefined,
    })
    return { canvas, width: canvas.width, height: canvas.height }
  } catch {
    return null
  }
}

/** 캡처 + 네모를 한 장의 JPEG 로. */
function compose(shot: Shot, rects: Rect[]): Promise<Blob | null> {
  const out = document.createElement('canvas')
  out.width = shot.width
  out.height = shot.height
  const g = out.getContext('2d')
  if (!g) return Promise.resolve(null)
  g.drawImage(shot.canvas, 0, 0)
  drawRects(g, rects, shot.width)
  return new Promise((resolve) => out.toBlob((b) => resolve(b), 'image/jpeg', 0.85))
}

function drawRects(g: CanvasRenderingContext2D, rects: Rect[], imageWidth: number) {
  g.strokeStyle = RED
  g.lineWidth = Math.max(3, Math.round(imageWidth / 400))
  for (const r of rects) g.strokeRect(r.x, r.y, r.w, r.h)
}

export function ErrorReportButton({ className, locationLabel, windowTitle }: { className?: string; locationLabel: string; windowTitle?: string }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<{ shot: Shot | null; path: string; label: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const start = async () => {
    if (busy) return
    setBusy(true)
    const shot = await captureScreen()
    setBusy(false)
    setOpen({ shot, path: `${window.location.pathname}${window.location.search}`, label: windowTitle ? `${locationLabel} · ${windowTitle} 창` : locationLabel })
  }

  return (
    <>
      <button type="button" className={className} onClick={() => void start()} disabled={busy} title="화면을 찍어 오류를 보고합니다" data-error-report="">
        <Icon name="warn" size={14} />
        {busy ? '찍는 중…' : '오류 보고'}
      </button>
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
      {/* body 에 띄운다 — 다른 창의 머리줄에서 열면 그 창 안에 갇힌다(backdrop-filter). */}
      {open
        ? createPortal(
            <ErrorReportModal
              initial={open}
              onClose={() => setOpen(null)}
              onSent={(m) => {
                setOpen(null)
                setNotice(m)
              }}
            />,
            document.body,
          )
        : null}
    </>
  )
}

function ErrorReportModal({
  initial,
  onClose,
  onSent,
}: {
  initial: { shot: Shot | null; path: string; label: string }
  onClose: () => void
  onSent: (message: string) => void
}) {
  const [shot, setShot] = useState<Shot | null>(initial.shot)
  const [useShot, setUseShot] = useState(!!initial.shot)
  const [rects, setRects] = useState<Rect[]>([])
  const [drag, setDrag] = useState<Rect | null>(null)
  const [location, setLocation] = useState(initial.label ? `${initial.label} (${initial.path})` : initial.path)
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)
  const view = useRef<HTMLCanvasElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)

  // 보이는 캔버스 = 캡처 + 네모 + 끄는 중인 네모.
  useEffect(() => {
    const c = view.current
    if (!c || !shot) return
    c.width = shot.width
    c.height = shot.height
    const g = c.getContext('2d')
    if (!g) return
    g.drawImage(shot.canvas, 0, 0)
    drawRects(g, drag ? [...rects, drag] : rects, shot.width)
  }, [shot, rects, drag, useShot, hidden])

  const toImage = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget
    const box = c.getBoundingClientRect()
    return { x: ((e.clientX - box.left) / box.width) * c.width, y: ((e.clientY - box.top) / box.height) * c.height }
  }
  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current = toImage(e)
    setDrag(null)
  }
  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!start.current) return
    const p = toImage(e)
    const s = start.current
    setDrag({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) })
  }
  const onUp = () => {
    start.current = null
    setDrag((d) => {
      if (d && d.w > 4 && d.h > 4) setRects((rs) => [...rs, d])
      return null
    })
  }

  /** 다시 찍기 — 창을 잠깐 숨기고 찍는다. */
  const retake = async () => {
    setHidden(true)
    await new Promise((r) => window.setTimeout(r, 120))
    const next = await captureScreen()
    setHidden(false)
    if (next) {
      setShot(next)
      setRects([])
      setUseShot(true)
    } else setError('화면을 찍지 못했습니다. 캡처 없이 보낼 수 있습니다.')
  }

  const send = async () => {
    if (!message.trim()) {
      setError('무슨 일이 있었는지 적어 주세요.')
      return
    }
    setSending(true)
    setError(null)
    try {
      const blob = useShot && shot ? await compose(shot, rects) : null
      const log = snapshotLog()
      const label = location.trim()
      const r = await sendErrorReport(
        {
          message: message.trim(),
          locationPath: initial.path,
          locationLabel: label || null,
          actions: log.actions,
          errors: log.errors,
          env: {
            userAgent: navigator.userAgent,
            viewport: `${String(window.innerWidth)}x${String(window.innerHeight)}`,
            screen: `${String(window.screen.width)}x${String(window.screen.height)}`,
            pixelRatio: window.devicePixelRatio || 1,
            url: window.location.href,
            time: new Date().toString(),
            build: (document.querySelector('script[type="module"][src]') as HTMLScriptElement | null)?.src.split('/').pop() ?? null,
          },
          shot: blob ? { contentType: 'image/jpeg', sizeBytes: blob.size } : null,
        },
        blob,
      )
      onSent(r.shotFailed ? '오류 보고를 보냈습니다. (캡처는 올리지 못했습니다)' : '오류 보고를 보냈습니다. 시스템관리자에게 알림이 갔습니다.')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSending(false)
    }
  }

  const btnSm = `${ui.btn} ${ui.btnSm}`
  return (
    <div data-error-report="">
      {error ? <ErrorNotice error={error} onDone={() => setError(null)} /> : null}
      {/* 다시 찍을 때는 창을 잠깐 내린다 (내용은 이 컴포넌트에 남는다). */}
      {hidden ? null : (
      <Modal
        title="오류 보고"
        noExtra
        width={960}
        onClose={onClose}
        isDirty={message.trim().length > 0 || rects.length > 0}
        footer={
          <>
            <button type="button" className={ui.btn} onClick={onClose} disabled={sending}>
              취소
            </button>
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void send()} disabled={sending}>
              {sending ? '보내는 중…' : '전송'}
            </button>
          </>
        }
      >
        <div data-error-report="" data-error-report-body="" style={{ display: 'grid', gap: 10 }}>
          <div className={ui.field}>
            <span className={ui.label}>
              화면 캡처 {shot && useShot ? <span className={ui.hint}>— 문제 부분을 끌어서 빨간 네모로 표시하세요</span> : null}
            </span>
            {shot && useShot ? (
              <canvas
                ref={view}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                style={{ width: '100%', maxHeight: 460, objectFit: 'contain', border: '1px solid #d6d9e0', borderRadius: 6, cursor: 'crosshair', background: '#f7f8fa', touchAction: 'none' }}
              />
            ) : (
              <div className={ui.hint} style={{ padding: '18px 12px', border: '1px dashed #d6d9e0', borderRadius: 6, textAlign: 'center' }}>
                {shot ? '캡처를 빼고 보냅니다.' : '화면을 찍지 못했습니다 — [다시 찍기] 를 눌러 보세요.'}
              </div>
            )}
            <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
              <button type="button" className={btnSm} disabled={!useShot || rects.length === 0} onClick={() => setRects((rs) => rs.slice(0, -1))}>
                네모 되돌리기
              </button>
              <button type="button" className={btnSm} disabled={!useShot || rects.length === 0} onClick={() => setRects([])}>
                네모 모두 지우기
              </button>
              <button type="button" className={btnSm} onClick={() => void retake()}>
                다시 찍기
              </button>
              {shot ? (
                <button type="button" className={btnSm} onClick={() => setUseShot((v) => !v)}>
                  {useShot ? '캡처 빼기' : '캡처 넣기'}
                </button>
              ) : null}
            </div>
          </div>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="err-loc">
              위치
            </label>
            <input id="err-loc" className={ui.input} value={location} onChange={(e) => setLocation(e.target.value)} autoComplete="off" />
          </div>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="err-msg">
              내용
            </label>
            <textarea
              id="err-msg"
              className={ui.input}
              rows={5}
              autoFocus
              placeholder="무엇을 하다가 어떤 문제가 생겼는지 적어 주세요. (예: 정산 등록에서 [등록] 을 눌렀더니 아무 일도 없음)"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              style={{ resize: 'vertical', minHeight: 100 }}
            />
          </div>
          <p className={ui.hint} style={{ margin: 0 }}>
            보내면 이 창을 열기 직전의 행동 기록(최근 30개)과 화면에 떴던 오류 글이 함께 저장됩니다. 시스템관리자가 운영관리 &gt; 오류보고 에서 봅니다.
          </p>
        </div>
      </Modal>
      )}
    </div>
  )
}
