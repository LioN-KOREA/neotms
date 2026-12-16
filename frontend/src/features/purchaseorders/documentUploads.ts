import { useState } from 'react'
import { useUploadDocumentAttachment } from '@/apis/queries/neotms.mutation'

/**
 * 품의에 붙일 파일 고르기 (팀장님 2026-12-16).
 *
 * 지출결의서 창과 품의 기안 창이 **같은 규칙을 쓴다**. 두 창의 생김새는 다르지만 — 한쪽은 고르기
 * 버튼, 다른 쪽은 끌어다 놓는 칸 — 몇 개까지, 한 개당 몇 MB 까지, 실패했을 때 앞의 것을 살리는지는
 * 이 파일에만 있다. 같은 규칙을 두 군데 적어 두면 한쪽만 고쳐지고, 그 어긋남은 "왜 이 창에서는
 * 되는데 저 창에서는 안 되지" 로 나타난다(의뢰메일 창이 자기 규칙을 따로 들고 있는 것이 이미 그렇다).
 *
 * ## 고르는 즉시 S3 로 올라간다
 *
 * 품의를 올릴 때가 아니라 파일을 고를 때 올린다. 바이트는 우리 API 를 거치지 않고 브라우저가
 * S3 로 바로 PUT 하고, 화면이 들고 있는 것은 **토큰**뿐이다. 품의를 올리는 순간에는 토큰만
 * 보내고, 서버가 그 파일을 하이웍스로 올린다.
 *
 * ## 10MB 와 5개는 정책이 아니라 시간이다
 *
 * 서버가 품의를 올리는 요청은 API Gateway 의 **29초** 안에 끝나야 하고, 하이웍스 로그인·결재자
 * 목록·문서 등록이 이미 그 안에 들어 있다. 첨부 파일은 그 남은 시간 안에 하이웍스까지 올라가야
 * 한다. 그래서 여기서 미리 막는다 — 서버도 같은 값으로 다시 막지만, 10MB 짜리를 다 올린 뒤에
 * 거절당하는 것과 고르는 순간 거절당하는 것은 사람에게 전혀 다른 일이다.
 */

/** 서버의 `MAX_DOCUMENT_UPLOAD_BYTES` · `MAX_DOCUMENT_ATTACHMENTS` 와 같은 값이어야 한다. */
export const MAX_DOCUMENT_FILE_BYTES = 10 * 1024 * 1024
export const MAX_DOCUMENT_FILES = 5

export interface DocumentFile {
  token: string
  fileName: string
}

const megabytes = (bytes: number): string => (bytes / 1024 / 1024).toFixed(1)

/**
 * 고른 파일을 검사하고 올리는 부분만 떼어낸 것.
 *
 * 품의 기안 창의 '첨부파일' 칸은 **끌어다 놓기** 를 받고 붙임 목록 글도 같이 다루기 때문에
 * `DocumentAttachments` 컴포넌트를 그대로 쓸 수 없다. 그렇다고 올리는 규칙을 한 벌 더 적으면 두
 * 창이 조용히 달라진다 — 그래서 **규칙만** 훅으로 내보내고 모양은 각자 만든다.
 */
export function useDocumentUploads({
  poId,
  files,
  onChange,
}: {
  poId: string
  files: DocumentFile[]
  onChange: (files: DocumentFile[]) => void
}) {
  const upload = useUploadDocumentAttachment()
  const [error, setError] = useState<string | null>(null)

  const pick = async (picked: File[]): Promise<DocumentFile[]> => {
    if (picked.length === 0) return []
    setError(null)

    /*
     * 개수는 **고르기 전에** 한 번에 센다. 한 개씩 올리면서 세면 5개째에서 멈추고 나머지는 조용히
     * 사라지는데, 사람은 7개를 골랐으니 7개가 붙은 줄 안다.
     */
    if (files.length + picked.length > MAX_DOCUMENT_FILES) {
      setError(
        `첨부파일은 최대 ${String(MAX_DOCUMENT_FILES)}개까지입니다. ` +
          `지금 ${String(files.length)}개가 붙어 있어 ${String(Math.max(0, MAX_DOCUMENT_FILES - files.length))}개만 더 고를 수 있습니다.`,
      )
      return []
    }
    const tooBig = picked.find((file) => file.size > MAX_DOCUMENT_FILE_BYTES)
    if (tooBig) {
      setError(
        `${tooBig.name} 은(는) ${megabytes(tooBig.size)}MB 로, 한 개당 상한인 ` +
          `${String(MAX_DOCUMENT_FILE_BYTES / 1024 / 1024)}MB 를 넘습니다. 압축하거나 나눠서 올려 주세요.`,
      )
      return []
    }
    const empty = picked.find((file) => file.size === 0)
    if (empty) {
      setError(`${empty.name} 은(는) 빈 파일입니다.`)
      return []
    }

    /*
     * 하나씩, 순서대로. 올라간 것은 그때그때 목록에 넣는다 — 세 번째에서 실패해도 앞의 두 개는
     * 이미 S3 에 있고 토큰도 유효하므로, 버리고 처음부터 다시 하게 만들 이유가 없다.
     */
    const added: DocumentFile[] = []
    for (const file of picked) {
      try {
        const done = await upload.mutateAsync({
          input: {
            poId,
            fileName: file.name,
            contentType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
          },
          file,
        })
        added.push({ token: done.token, fileName: done.fileName })
      } catch (err) {
        if (added.length > 0) onChange([...files, ...added])
        setError(err instanceof Error ? err.message : `${file.name} 을(를) 올리지 못했습니다.`)
        return added
      }
    }
    onChange([...files, ...added])
    return added
  }

  return { pick, error, clearError: () => setError(null), isPending: upload.isPending }
}
