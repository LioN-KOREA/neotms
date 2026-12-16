import { useRef } from 'react'
import { ErrorNotice } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import {
  MAX_DOCUMENT_FILES,
  MAX_DOCUMENT_FILE_BYTES,
  useDocumentUploads,
  type DocumentFile,
} from './documentUploads'

/**
 * 품의에 붙일 파일 고르기 — 지출결의서 창이 쓰는 모양 (팀장님 2026-12-16).
 *
 * 규칙(개수·크기·실패했을 때 앞의 것을 살리는 것)은 `documentUploads.ts` 의 훅에 있고, 이 파일은
 * 그 훅을 쓰는 **생김새**다. 품의 기안 창은 끌어다 놓기와 붙임 목록 글을 같이 다루어야 해서 같은
 * 훅으로 자기 모양을 따로 만든다(`PoApprovalModal` 의 `AttachmentDrop`).
 */

interface Props {
  /**
   * 첨부를 등록할 PO.
   *
   * 서버는 토큰이 **이 품의가 다루는 PO 중 하나**의 것인지 확인한다. 품의가 PO 여러 건을 덮을 때는
   * 그중 아무거나(보통 첫 번째) 주면 되고, 그 PO 를 볼 수 없는 사람은 애초에 이 창을 열지 못한다.
   */
  poId: string
  files: DocumentFile[]
  onChange: (files: DocumentFile[]) => void
  /** 품의를 올리는 중 등, 바깥 사정으로 못 건드리게 할 때. */
  disabled?: boolean
  /** 입력칸 id — 한 화면에 두 벌이 뜨는 일은 없지만 label 이 가리킬 것이 필요하다. */
  id?: string
}

export function DocumentAttachments({ poId, files, onChange, disabled = false, id = 'doc-files' }: Props) {
  const { pick, error, clearError, isPending } = useDocumentUploads({ poId, files, onChange })
  const fileInput = useRef<HTMLInputElement>(null)
  const busy = disabled || isPending

  return (
    <div className={ui.fieldWide}>
      <label className={ui.label} htmlFor={id}>
        첨부파일
      </label>
      <div className={ui.inputRow}>
        <input
          id={id}
          className={ui.input}
          value={
            files.length === 0
              ? ''
              : files.length === 1
                ? files[0]!.fileName
                : `${files[0]!.fileName} 외 ${String(files.length - 1)}건`
          }
          placeholder="선택된 파일 없음"
          readOnly
        />
        <button
          type="button"
          className={`${ui.btn} ${ui.btnPrimary}`}
          onClick={() => fileInput.current?.click()}
          disabled={busy || files.length >= MAX_DOCUMENT_FILES}
        >
          파일 선택
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          /* 목록을 먼저 복사하고 값을 비운다 — 같은 파일을 다시 고를 수 있게. */
          const picked = Array.from(e.target.files ?? [])
          e.target.value = ''
          void pick(picked)
        }}
        disabled={busy}
      />
      <span className={ui.hint}>
        고르는 즉시 올라갑니다. 한 개당 최대 {String(MAX_DOCUMENT_FILE_BYTES / 1024 / 1024)}MB, 최대{' '}
        {String(MAX_DOCUMENT_FILES)}개. 품의를 올릴 때 하이웍스 결재 문서에 그대로 첨부됩니다.
      </span>
      {error ? <ErrorNotice error={new Error(error)} /> : null}
      {files.length > 0 ? (
        <ul className={ui.badgeList}>
          {files.map((file) => (
            <li key={file.token}>
              <span className={ui.badge}>{file.fileName}</span>
              <button
                type="button"
                className={ui.btnLink}
                onClick={() => {
                  clearError()
                  onChange(files.filter((f) => f.token !== file.token))
                }}
                disabled={busy}
              >
                빼기
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {isPending ? <span className={ui.hint}>올리는 중…</span> : null}
    </div>
  )
}
