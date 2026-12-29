/* 편집업무 등록 창 (팀장님 2026-12-29). */
import { useRef, useState } from 'react'
import { Modal } from '@/shared/ui/Modal'
import { DateField } from '@/shared/ui/DateField'
import ui from '@/shared/ui/ui.module.css'
import { addDays, todayKst } from '@/shared/utils/format'
import { editState, editTaskLine, inputDay, readEditDay, type EditKind } from './editTask'
import css from './PmSheet.module.css'

const DEFAULT_EDITORS = ['민혜인', '모아름', '이창우']
/** 납기 시간 단추 (팀장님 2026-12-29). */
const EDIT_TIMES = ['11:00', '13:00', '15:00', '17:00', '18:00']

export function EditTaskModal(props: {
  times?: string[]
  onTimes: (next: string[]) => void
  persons?: string[]
  onPersons: (next: string[]) => void
  onClose: () => void
  /** state 는 [진행상태 수정] 을 켰을 때의 새 진행 상태, 끄면 null. */
  onSave: (line: string, state: string | null) => void
}) {
  const [kind, setKind] = useState<EditKind>('선')
  const [withState, setWithState] = useState(true)
  const [day, setDay] = useState('')
  const [time, setTime] = useState('')
  const [person, setPerson] = useState('')
  const [rename, setRename] = useState<{ i: number; value: string } | null>(null)
  const persons = DEFAULT_EDITORS.map((d, i) => props.persons?.[i] || d)
  /* 못 읽는 날짜·시간이 남아 있으면 저장하지 않는다 — 칸이 벗어날 때 알려 준다. */
  const bad = useRef({ day: false, time: false })
  const pickDay = (iso: string) => {
    bad.current.day = false
    setDay(iso)
  }
  const save = () => {
    if (bad.current.day || bad.current.time) return
    props.onSave(editTaskLine({ kind, day, time, person }), withState ? editState(kind) : null)
  }
  const saveName = () => {
    if (!rename) return
    props.onPersons(persons.map((p, i) => (i === rename.i ? rename.value.trim() || DEFAULT_EDITORS[i]! : p)))
    setRename(null)
  }
  const small = `${ui.btn} ${ui.btnGhost} ${ui.btnSm}`
  const toggle = (value: EditKind) => `${ui.btn} ${ui.btnSm} ${kind === value ? ui.btnPrimary : ui.btnGhost}`

  return (
    <Modal
      title="편집업무 등록"
      width={580}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={props.onClose}>취소</button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={save}>확인</button>
        </>
      }
    >
      <div className={css.editTaskGrid}>
        <span>편집 종류</span>
        <div className={css.editTaskRow}>
          {(['선', '후'] as const).map((v) => (
            <button key={v} type="button" className={toggle(v)} aria-pressed={kind === v} onClick={() => setKind(v)}>{v}</button>
          ))}
          <label className={css.editTaskCheck}>
            <input type="checkbox" checked={withState} onChange={(e) => setWithState(e.target.checked)} />
            진행상태 수정({kind}편집 중)
          </label>
        </div>

        <span>납기</span>
        <DateField
          id="edit-task-due"
          label="납기"
          noLabel
          value={day}
          onChange={pickDay}
          text={{
            format: (iso) => (iso ? inputDay(iso) : ''),
            parse: (typed) => {
              if (!typed.trim()) return { ok: true, value: '' }
              const iso = readEditDay(typed, todayKst())
              return iso ? { ok: true, value: iso } : { ok: false, reason: '날짜를 알아볼 수 없습니다. 예: 1/5, 0105' }
            },
            onBlur: (ok) => {
              bad.current.day = !ok
            },
          }}
          quick={[
            { label: '오늘', pick: () => todayKst() },
            ...[2, 4, 7].map((n) => ({ label: `+${String(n)}`, pick: (current: string) => addDays(current || todayKst(), n) })),
          ]}
          time={{
            value: time,
            onChange: setTime,
            ariaLabel: '납기 시간',
            emptyText: '-',
            defaults: EDIT_TIMES,
            presets: props.times?.length === EDIT_TIMES.length ? props.times : undefined,
            onPresetsChange: props.onTimes,
            onBad: (value) => {
              bad.current.time = value
            },
          }}
        />

        <span>담당자</span>
        <div>
          <input className={css.toolSelect} style={{ width: '100%' }} aria-label="담당자" autoComplete="off" value={person} onChange={(e) => setPerson(e.target.value)} />
          <div className={css.editTaskRow}>
            {persons.map((name, i) => (
              <button
                key={i}
                type="button"
                className={small}
                title="우클릭하면 단추의 이름을 바꿉니다"
                onClick={() => setPerson(name)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setRename({ i, value: name })
                }}
              >
                {name}
              </button>
            ))}
          </div>
          {rename ? (
            <div className={css.editTaskRow}>
              <input
                className={css.toolSelect}
                style={{ width: 120 }}
                aria-label="단추 이름"
                maxLength={20}
                autoFocus
                value={rename.value}
                onChange={(e) => setRename({ ...rename, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    saveName()
                  }
                }}
              />
              <button type="button" className={`${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`} onClick={saveName}>저장</button>
              <button type="button" className={small} onClick={() => setRename(null)}>취소</button>
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  )
}
