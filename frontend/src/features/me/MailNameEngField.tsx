import { useState } from 'react'
import { useMailSignature } from '@/apis/queries/neotms.query'
import { useSaveMailNameEng } from '@/apis/queries/neotms.mutation'
import { ErrorNotice } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'

/**
 * 내 정보의 '영문 이름' (팀장님 2026-12-01) — 영문 의뢰메일 서명에 찍힌다. 비우면 국문 이름이 들어간다.
 * 값은 기존 `staff.mgr_name_eng` 칸이다(DB 구조 변경 없음).
 */
export function MailNameEngField() {
  const signature = useMailSignature()
  const save = useSaveMailNameEng()
  const [draft, setDraft] = useState<string | null>(null)
  const current = signature.data?.nameEng ?? ''
  const value = draft ?? current
  const dirty = draft !== null && draft.trim() !== current
  return (
    <div className={ui.detailItem}>
      <label className={ui.detailLabel} htmlFor="me-name-eng">
        영문 이름
      </label>
      <span className={ui.inputRow}>
        <input
          id="me-name-eng"
          className={ui.input}
          value={value}
          placeholder="예: Kim Jaeyoon"
          onChange={(e) => setDraft(e.target.value)}
          disabled={signature.isLoading || save.isPending}
          style={{ maxWidth: 220 }}
        />
        <button
          type="button"
          className={`${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`}
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate(value.trim() || null, { onSuccess: () => setDraft(null) })}
        >
          {save.isPending ? '저장 중…' : '저장'}
        </button>
      </span>
      <span className={ui.hint}>영문 의뢰메일 서명에 들어갑니다.</span>
      <ErrorNotice error={save.error ?? signature.error} />
    </div>
  )
}
