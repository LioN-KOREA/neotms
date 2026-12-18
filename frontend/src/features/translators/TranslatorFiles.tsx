import { useRef, useState } from 'react'
import { fetchTranslatorFileLink } from '@/apis/neotms.api'
import { useDeleteTranslatorFile } from '@/apis/queries/neotms.mutation'
import { useTranslatorFiles } from '@/apis/queries/neotms.query'
import { ErrorNotice } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import {
  MAX_TRANSLATOR_FILES,
  MAX_TRANSLATOR_FILE_BYTES,
  formatBytes,
  useTranslatorFileUploads,
  type PendingFile,
} from './translatorFileUploads'

/**
 * 번역가 파일첨부 — 레거시 파일첨부(TRAN_FILE_1..5) 자리 (2026-12-18).
 *
 * ## 두 가지 목록을 한 자리에 그린다
 *
 * **이미 붙어 있는 파일**(서버에 `translator_file` 행이 있다)과 **방금 올린 파일**(토큰만 있고
 * 저장을 눌러야 붙는다)은 다루는 법이 다르다. 앞의 것은 내려받을 수 있고 지우면 바로 지워지며,
 * 뒤의 것은 아직 내려받을 주소가 없고 빼기를 누르면 그냥 목록에서 빠진다(버킷의 객체는 남지만
 * 아무도 가리키지 않는다 — 품의 첨부가 이미 하는 것과 같은 거래다).
 *
 * 그래도 한 목록으로 보여 준다. 쓰는 사람에게는 "이 번역가에게 달린 파일"이 하나의 개념이고,
 * 저장 전후로 목록이 둘로 보이면 무엇이 저장될지가 오히려 흐려진다. 대신 아직 저장되지 않은
 * 줄에는 '저장하면 첨부' 라고 적는다.
 *
 * ## 신규 등록 창에서도 쓸 수 있다
 *
 * `translatorId` 가 없으면 서버에서 읽어 올 목록이 없을 뿐, 올리는 것은 된다 — 레거시 폼도
 * 등록하면서 파일을 붙일 수 있었다. 토큰은 저장할 때 함께 보낸다.
 */

interface Props {
  /** 저장된 번역가. 신규 등록 창에서는 없다. */
  translatorId?: string
  pending: PendingFile[]
  onPendingChange: (next: PendingFile[]) => void
  disabled?: boolean
}

export function TranslatorFiles({ translatorId, pending, onPendingChange, disabled = false }: Props) {
  const filesQuery = useTranslatorFiles(translatorId)
  const saved = filesQuery.data?.items ?? []
  const removeFile = useDeleteTranslatorFile()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [linkError, setLinkError] = useState<string | null>(null)

  const { pick, error, clearError, isPending } = useTranslatorFileUploads({
    translatorId,
    existingCount: saved.length,
    pending,
    onChange: onPendingChange,
  })
  const fileInput = useRef<HTMLInputElement>(null)
  const busy = disabled || isPending
  const full = saved.length + pending.length >= MAX_TRANSLATOR_FILES

  /*
   * 주소를 받아서 그리로 이동한다. 링크를 바로 걸 수 없는 이유는 `fetchTranslatorFileLink` 의
   * 주석에 있다 — 라우트에 권한이 걸려 있어 브라우저가 스스로 따라가면 401 이다.
   *
   * `location.href` 로 옮겨도 화면은 그대로다: 서버가 준 S3 주소에 첨부로 받으라는 지시가 붙어
   * 있어서 브라우저가 내려받기만 하고 페이지를 떠나지 않는다.
   */
  const download = async (fileId: string) => {
    setLinkError(null)
    setBusyId(fileId)
    try {
      const { location } = await fetchTranslatorFileLink(translatorId ?? '', fileId)
      window.location.href = location
    } catch {
      setLinkError('파일 주소를 받지 못했습니다. 다시 시도해 주세요.')
    } finally {
      setBusyId(null)
    }
  }

  const remove = async (fileId: string) => {
    if (!translatorId) return
    setBusyId(fileId)
    try {
      await removeFile.mutateAsync({ translatorId, fileId })
      await filesQuery.refetch()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className={ui.fieldWide}>
      <label className={ui.label} htmlFor="tran-files">
        파일첨부
      </label>
      <div className={ui.inputRow}>
        <input
          id="tran-files"
          className={ui.input}
          value={
            saved.length + pending.length === 0
              ? ''
              : `${String(saved.length)}건 첨부됨${pending.length > 0 ? ` · ${String(pending.length)}건 저장 대기` : ''}`
          }
          placeholder="첨부된 파일 없음"
          readOnly
        />
        <button
          type="button"
          className={`${ui.btn} ${ui.btnPrimary}`}
          onClick={() => fileInput.current?.click()}
          disabled={busy || full}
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
        이력서, 비밀유지계약서 등. 한 개당 최대 {String(MAX_TRANSLATOR_FILE_BYTES / 1024 / 1024)}MB, 최대{' '}
        {String(MAX_TRANSLATOR_FILES)}개. 고르는 즉시 올라가고, <strong>저장을 눌러야</strong> 이
        번역가에게 붙습니다.
      </span>
      {error ? <ErrorNotice error={new Error(error)} /> : null}
      {linkError ? <ErrorNotice error={new Error(linkError)} /> : null}
      {filesQuery.isError ? <ErrorNotice error={filesQuery.error} /> : null}

      {saved.length + pending.length > 0 ? (
        <ul className={ui.badgeList}>
          {saved.map((file) => (
            <li key={`saved-${file.id}`}>
              <button
                type="button"
                className={ui.btnLink}
                onClick={() => void download(file.id)}
                disabled={busy || busyId === file.id}
              >
                {file.fileName}
              </button>
              <span className={ui.hint}>{formatBytes(file.byteSize)}</span>
              <button
                type="button"
                className={ui.btnLink}
                onClick={() => void remove(file.id)}
                disabled={busy || busyId === file.id}
              >
                지우기
              </button>
            </li>
          ))}
          {pending.map((file) => (
            <li key={`new-${file.token}`}>
              <span className={ui.badge}>{file.fileName}</span>
              <span className={ui.hint}>{formatBytes(file.sizeBytes)} · 저장하면 첨부</span>
              <button
                type="button"
                className={ui.btnLink}
                onClick={() => {
                  clearError()
                  onPendingChange(pending.filter((f) => f.token !== file.token))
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
