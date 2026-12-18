import { useState } from 'react'
import { useUploadTranslatorFile } from '@/apis/queries/neotms.mutation'

/**
 * 번역가 파일첨부의 규칙 (레거시 파일첨부, TRAN_FILE_1..5).
 *
 * 서버의 `MAX_TRANSLATOR_FILE_BYTES`·`MAX_TRANSLATOR_FILES` 와 **같은 숫자여야 한다.** 여기서
 * 먼저 막는 것은 친절이지 방어가 아니다 — 10MB 를 올려 보낸 뒤 거절당하는 것보다 고르는 순간
 * 알려 주는 쪽이 낫고, 진짜 검사는 서버가 S3 에 올라온 실제 크기로 다시 한다.
 */
export const MAX_TRANSLATOR_FILE_BYTES = 10 * 1024 * 1024
export const MAX_TRANSLATOR_FILES = 10

/** 올렸지만 아직 저장되지 않은 파일. 저장할 때 토큰만 보낸다. */
export interface PendingFile {
  token: string
  fileName: string
  sizeBytes: number
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return ''
  if (bytes < 1024) return `${String(bytes)}B`
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))}KB`
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

/**
 * 고른 파일들을 S3 로 올리고 토큰을 돌려준다.
 *
 * `translatorId` 는 없을 수 있다 — 신규 등록 창에서는 번역가가 아직 저장되지 않았다. 그래서
 * 파일이 먼저 올라가고, 저장할 때 토큰으로 붙는다.
 *
 * 하나라도 실패하면 **그때까지 성공한 것은 남긴다.** 다섯 개 중 넷이 올라갔는데 전부 되돌리면
 * 다시 다섯 개를 고르게 되고, 올라간 넷은 어차피 버킷에 남는다. 실패한 것만 말해 준다.
 */
export function useTranslatorFileUploads(options: {
  translatorId?: string
  /** 이미 붙어 있는 파일 수 + 지금 대기 중인 수. 상한 검사에 쓴다. */
  existingCount: number
  pending: readonly PendingFile[]
  onChange: (next: PendingFile[]) => void
}) {
  const upload = useUploadTranslatorFile()
  const [error, setError] = useState<string | null>(null)

  const pick = async (picked: readonly File[]): Promise<PendingFile[]> => {
    setError(null)
    if (picked.length === 0) return []

    const room = MAX_TRANSLATOR_FILES - options.existingCount - options.pending.length
    if (room <= 0) {
      setError(`파일은 ${String(MAX_TRANSLATOR_FILES)}개까지 올릴 수 있습니다.`)
      return []
    }

    const tooBig = picked.filter((f) => f.size > MAX_TRANSLATOR_FILE_BYTES)
    const fits = picked.filter((f) => f.size <= MAX_TRANSLATOR_FILE_BYTES).slice(0, room)
    const notes: string[] = []
    if (tooBig.length > 0) {
      notes.push(
        `${tooBig.map((f) => f.name).join(', ')} — 한 개 ${String(
          Math.round(MAX_TRANSLATOR_FILE_BYTES / 1024 / 1024),
        )}MB 를 넘어 제외했습니다.`,
      )
    }
    if (picked.length - tooBig.length > fits.length) {
      notes.push(`${String(MAX_TRANSLATOR_FILES)}개를 넘는 만큼은 제외했습니다.`)
    }

    const done: PendingFile[] = []
    for (const file of fits) {
      try {
        const registered = await upload.mutateAsync({
          input: {
            ...(options.translatorId ? { translatorId: options.translatorId } : {}),
            fileName: file.name,
            contentType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
          },
          file,
        })
        done.push({ token: registered.token, fileName: file.name, sizeBytes: file.size })
      } catch {
        notes.push(`${file.name} — 올리지 못했습니다.`)
      }
    }

    if (done.length > 0) options.onChange([...options.pending, ...done])
    if (notes.length > 0) setError(notes.join(' '))
    return done
  }

  return { pick, error, clearError: () => setError(null), isPending: upload.isPending }
}
