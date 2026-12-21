/**
 * 영업 시트 배정 창 (팀장님 2026-12-21, db/008) — 프로젝트 영업담당이 바뀌었을 때 그 프로젝트 작업들이
 * 어느 영업 업무 워크시트에 올라갈지 정한다.
 *
 *   전체 작업 이전      : 모든 작업이 바뀐 영업담당 시트로.
 *   이후 등록 작업 한정 : 기존 작업은 바뀌기 전 영업담당 시트에 두고, 이후 올라오는 작업만 바뀐 시트로.
 *
 * 프로젝트 수정 저장 때(영업담당을 바꿨을 때)와 작업 목록의 [시트 배정] 단추에서 같은 창을 쓴다.
 */
import { useState } from 'react'
import type { SalesSheetMode } from '@/apis/neotms.api'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

const OPTIONS: { mode: SalesSheetMode; label: string; desc: string }[] = [
  { mode: 'all', label: '전체 작업 이전', desc: '해당 프로젝트의 모든 작업을 바뀐 영업 담당자 시트로 이전합니다.' },
  { mode: 'future', label: '이후 등록 작업 한정 이전', desc: '해당 프로젝트의 기존 작업은 바뀌기 전 영업 담당자 시트에 두고, 이후에 올라오는 작업만 바뀐 영업 담당자 시트로 이전합니다.' },
]

export function SalesSheetAssignModal({
  prevName,
  currentName,
  pending = false,
  initial = 'all',
  confirmLabel = '확인',
  onChoose,
  onCancel,
}: {
  prevName?: string | null
  currentName?: string | null
  pending?: boolean
  initial?: SalesSheetMode
  confirmLabel?: string
  onChoose: (mode: SalesSheetMode) => void
  onCancel: () => void
}) {
  const [mode, setMode] = useState<SalesSheetMode>(initial)
  return (
    <Modal
      title="영업 담당 업무 시트 배정"
      width={520}
      onClose={pending ? () => undefined : onCancel}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onCancel} disabled={pending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => onChoose(mode)} disabled={pending} autoFocus>
            {pending ? '처리 중…' : confirmLabel}
          </button>
        </>
      }
    >
      <p style={{ margin: '0 0 6px', fontWeight: 600 }}>프로젝트 영업담당자가 변경됐습니다. 영업 담당 업무 시트 배정방법을 결정해주세요.</p>
      {prevName || currentName ? (
        <p className={ui.hint} style={{ marginTop: 0 }}>
          {prevName ?? '-'} → {currentName ?? '-'}
        </p>
      ) : null}
      <div role="radiogroup" aria-label="시트 배정 방법" style={{ display: 'grid', gap: 8, marginTop: 10 }}>
        {OPTIONS.map((o) => (
          <label
            key={o.mode}
            style={{
              display: 'flex',
              gap: 10,
              alignItems: 'flex-start',
              padding: '10px 12px',
              border: `1px solid ${mode === o.mode ? '#5b3fd1' : '#d9dce3'}`,
              background: mode === o.mode ? '#f4f1ff' : '#fff',
              borderRadius: 8,
              cursor: 'pointer',
            }}
          >
            <input type="radio" name="sales-sheet-mode" checked={mode === o.mode} onChange={() => setMode(o.mode)} style={{ marginTop: 3 }} />
            <span>
              <strong>{o.label}</strong>
              <span className={ui.hint} style={{ display: 'block', marginTop: 2 }}>
                {o.desc}
              </span>
            </span>
          </label>
        ))}
      </div>
    </Modal>
  )
}
