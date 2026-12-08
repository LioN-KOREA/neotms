/**
 * PM 여러 명 고르기 (팀장님 2026-12-07, db/031 — IMC 프로젝트·작업 창).
 *
 * 고른 사람은 칩으로 늘어서고 ✕ 로 뺀다. 아래 칸에서 이름을 쳐서 한 명씩 더한다.
 * 첫 번째 사람이 대표 PM(prj_pm_id / job_pm_id)으로, 나머지는 추가 PM 배열로 저장되지만
 * 권한·수락·시트에서는 모두 똑같이 다룬다.
 */
import { useState } from 'react'
import type { AssignableAttribute } from '@/apis/neotms.types'
import type { PickerOption } from '@/shared/ui/RecordPicker'
import ui from '@/shared/ui/ui.module.css'
import { StaffPicker } from './StaffPicker'

interface Props {
  attribute: AssignableAttribute
  id: string
  label: string
  /** 이름표 뒤 작은 안내 글 — 굵지 않게, 한 단계 작게 (팀장님 2026-12-08). */
  labelNote?: string
  value: readonly PickerOption[]
  onChange: (next: PickerOption[]) => void
  disabled?: boolean
}

export function MultiStaffPicker({ attribute, id, label, labelNote, value, onChange, disabled = false }: Props) {
  // 고를 때마다 칸을 새로 그려 입력한 글자를 비운다.
  const [round, setRound] = useState(0)
  return (
    <div>
      <StaffPicker
        key={round}
        attribute={attribute}
        id={id}
        label={
          labelNote ? (
            <>
              {label} <span style={{ fontWeight: 400, fontSize: 10 }}>{labelNote}</span>
            </>
          ) : (
            label
          )
        }
        suggest
        value={null}
        disabled={disabled}
        onChange={(option) => {
          if (option && !value.some((v) => v.id === option.id)) onChange([...value, option])
          setRound((r) => r + 1)
        }}
      />
      {value.length > 0 ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }} aria-label={`${label} 목록`}>
          {value.map((v, i) => (
            <span key={v.id} className={ui.mailChip} title={i === 0 ? '대표 PM (목록·인계에 먼저 보이는 이름)' : undefined}>
              {v.title}
              <button
                type="button"
                className={ui.mailChipX}
                aria-label={`${v.title} 빼기`}
                disabled={disabled}
                onClick={() => onChange(value.filter((x) => x.id !== v.id))}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}
