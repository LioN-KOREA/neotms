/**
 * 인보이스 원본 보기 (팀장님 2026-12-08).
 *
 *   * 위: 큰 ‹ › 화살표로 인보이스 넘기기 · 파일 이름 · 배율 [맞춤] [−] 80% [+].
 *   * 기본 배율은 원래 크기의 80% (큰 스캔 그림은 칸 폭에 맞춤). 칸 안에서 위아래·좌우 스크롤, 마우스로 끌어서 옮겨 보기.
 *   * 읽어 낸 PO 번호·금액 = 빨간 상자, 찾지 못한 PO 번호 = 주황 점선 상자 (invoiceBoxes.ts).
 *   * 화면 배치(InvoiceWorkspace): 첫 쪽이 세로로 길면 [원본 | 표] 좌우, 가로로 길면 위아래 (엑셀·PDF·그림 같은 규칙).
 */
import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import type { Box } from './invoiceBoxes'
import type { InvoicePage } from './invoiceExtract'
import styles from './InvoiceViewer.module.css'

export interface ViewerDoc {
  key: string
  name: string
  pages: InvoicePage[]
  boxes: Box[]
  /** 아직 읽는 중이면 그 단계. */
  busy?: string | null
  error?: string | null
}

const DEFAULT_ZOOM = 0.8
const STEPS = [0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3]

export function InvoiceViewer({ docs, index, onIndex }: { docs: ViewerDoc[]; index: number; onIndex: (i: number) => void }) {
  const doc = docs[index]
  const pane = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(DEFAULT_ZOOM)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const [dragging, setDragging] = useState(false)

  const fit = () => {
    const el = pane.current
    const widest = Math.max(1, ...(doc?.pages ?? []).map((p) => p.width))
    return el ? Math.max(0.1, (el.clientWidth - 32) / widest) : DEFAULT_ZOOM
  }
  // 인보이스가 바뀌면 기본 배율(80%, 칸보다 훨씬 큰 그림은 맞춤)로 처음부터.
  const docKey = doc?.key
  const pageCount = doc?.pages.length ?? 0
  useLayoutEffect(() => {
    const el = pane.current
    const widest = Math.max(1, ...(doc?.pages ?? []).map((p) => p.width))
    const f = el ? (el.clientWidth - 32) / widest : DEFAULT_ZOOM
    setZoom(widest > 1400 ? Math.min(DEFAULT_ZOOM, Math.max(0.1, f)) : DEFAULT_ZOOM)
    if (el) {
      el.scrollTop = 0
      el.scrollLeft = 0
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 인보이스가 바뀌거나 쪽이 처음 생길 때만
  }, [docKey, pageCount])

  const step = (dir: 1 | -1) =>
    setZoom((z) => {
      const next = dir > 0 ? STEPS.find((s) => s > z + 0.001) : [...STEPS].reverse().find((s) => s < z - 0.001)
      return next ?? z
    })

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !pane.current) return
    drag.current = { x: e.clientX, y: e.clientY, left: pane.current.scrollLeft, top: pane.current.scrollTop }
    setDragging(true)
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || !pane.current) return
    pane.current.scrollLeft = d.left - (e.clientX - d.x)
    pane.current.scrollTop = d.top - (e.clientY - d.y)
  }
  const onUp = () => {
    drag.current = null
    setDragging(false)
  }

  const many = docs.length > 1
  return (
    <div className={styles.viewer}>
      <div className={styles.bar}>
        <button type="button" className={styles.arrow} onClick={() => onIndex(index - 1)} disabled={!many || index === 0} title="앞 인보이스" aria-label="앞 인보이스">
          ‹
        </button>
        <span className={styles.count}>
          {docs.length ? `${String(index + 1)} / ${String(docs.length)}` : '0 / 0'}
        </span>
        <button
          type="button"
          className={styles.arrow}
          onClick={() => onIndex(index + 1)}
          disabled={!many || index >= docs.length - 1}
          title="다음 인보이스"
          aria-label="다음 인보이스"
        >
          ›
        </button>
        <span className={styles.name} title={doc?.name}>
          {doc?.name ?? ''}
        </span>
        <span className={styles.zoom}>
          <button type="button" onClick={() => setZoom(fit())} title="칸 폭에 맞춤">
            맞춤
          </button>
          <button type="button" onClick={() => step(-1)} title="축소" aria-label="축소">
            −
          </button>
          <button type="button" onClick={() => setZoom(DEFAULT_ZOOM)} title="80% 로" className={styles.pct}>
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" onClick={() => step(1)} title="확대" aria-label="확대">
            +
          </button>
        </span>
      </div>
      <div
        ref={pane}
        className={`${styles.pane} ${dragging ? styles.grabbing : ''}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {!doc ? <p className={styles.empty}>인보이스를 올리고 [분석]을 누르면 여기에 원본이 보입니다.</p> : null}
        {doc?.busy ? <p className={styles.empty}>{doc.busy}</p> : null}
        {doc && !doc.busy && doc.pages.length === 0 ? <p className={styles.empty}>{doc.error ?? '보여 줄 쪽이 없습니다.'}</p> : null}
        {doc?.pages.map((p, i) => (
          <div key={p.url} className={styles.page} style={{ width: p.width * zoom, height: p.height * zoom }}>
            <img src={p.url} alt={`${doc.name} ${String(i + 1)}쪽`} draggable={false} />
            {doc.boxes
              .filter((b) => b.page === i)
              .map((b, k) => (
                <span
                  key={k}
                  className={b.kind === 'hit' ? styles.hit : styles.miss}
                  title={b.label}
                  style={{
                    left: `${String(((b.x - 2) / p.width) * 100)}%`,
                    top: `${String(((b.y - 2) / p.height) * 100)}%`,
                    width: `${String(((b.w + 4) / p.width) * 100)}%`,
                    height: `${String(((b.h + 4) / p.height) * 100)}%`,
                  }}
                />
              ))}
          </div>
        ))}
      </div>
      <div className={styles.legend}>
        <span className={styles.legendHit} /> 읽어 낸 PO 번호·금액 <span className={styles.legendMiss} /> 찾지 못한 PO 번호 · 끌어서 옮겨 보기
      </div>
    </div>
  )
}

/** [원본 | 표] 배치 — 가로로 긴 원본이면 위아래. 높이는 창에 고정, 두 칸이 각자 스크롤. */
export function InvoiceWorkspace({ landscape, viewer, side, height }: { landscape: boolean; viewer: ReactNode; side: ReactNode; height?: string }) {
  return (
    <div className={`${styles.workspace} ${landscape ? styles.stack : ''}`} style={height ? { height } : undefined}>
      <div className={styles.viewerSlot}>{viewer}</div>
      <div className={styles.side}>{side}</div>
    </div>
  )
}
