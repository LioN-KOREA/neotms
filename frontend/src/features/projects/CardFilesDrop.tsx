/**
 * 카드결제 견적서·결제 영수증 끌어다 놓기 (팀장님 2026-12-07, db/030).
 * 청구·정산 탭의 정산 입력란에서 유형이 카드결제일 때 입력란 아래에 나온다. 놓으면 바로 올리고(S3),
 * [확인] 으로 저장되는 카드결제 줄에 붙는다 (메일 보내기는 없음 — 팀장님 2026-12-07).
 */
import { useRef, useState, type DragEvent } from 'react'
import { uploadBillingFile, type BillingFile } from '@/apis/billing.api'
import ui from '@/shared/ui/ui.module.css'

interface Props {
  projectId: string
  files: BillingFile[]
  onChange: (next: BillingFile[]) => void
  disabled?: boolean
}

export function CardFilesDrop({ projectId, files, onChange, disabled }: Props) {
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  const add = async (list: FileList | File[]) => {
    setError(null)
    const picked = [...list]
    const done: BillingFile[] = []
    for (const f of picked) {
      try {
        setBusy(`${f.name} 올리는 중…`)
        done.push(await uploadBillingFile(projectId, f))
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }
    setBusy(null)
    if (done.length) onChange([...files, ...done])
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    if (!disabled) void add(e.dataTransfer.files)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        onClick={() => !disabled && picker.current?.click()}
        role="button"
        tabIndex={0}
        aria-label="견적서·결제 영수증 첨부"
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !disabled) picker.current?.click()
        }}
        style={{
          border: `2px dashed ${over ? '#EC9820' : '#c8c8d8'}`,
          background: over ? '#fff7ec' : '#fafafc',
          borderRadius: 6,
          padding: '12px 10px',
          textAlign: 'center',
          cursor: disabled ? 'default' : 'pointer',
          fontSize: 12,
        }}
      >
        <b>견적서·결제 영수증</b>을 여기로 끌어다 놓으세요 <span className={ui.hint}>(또는 눌러서 고르기 · 여러 개 가능)</span>
        <input
          ref={picker}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            if (e.target.files) void add(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {files.length || busy ? (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {files.map((f) => (
            <span key={f.key} className={ui.tgPanel} style={{ padding: '1px 8px', fontSize: 12 }}>
              📎 {f.name}{' '}
              <button type="button" className={ui.btnLink} onClick={() => onChange(files.filter((x) => x.key !== f.key))} disabled={disabled} title="첨부 빼기">
                ✕
              </button>
            </span>
          ))}
          {busy ? <span className={ui.hint}>{busy}</span> : null}
        </div>
      ) : null}
      {error ? (
        <span className={ui.hint} style={{ color: '#d93025' }} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  )
}
