/* 편집업무 등록 창 (팀장님 2026-12-29). */
import { useRef, useState } from 'react'
import { Modal } from '@/shared/ui/Modal'
import { CalendarGlyph, CalendarPopup, TimePresets } from '@/shared/ui/DateField'
import ui from '@/shared/ui/ui.module.css'
import { nowTimeKst, todayKst } from '@/shared/utils/format'
import { shiftHour } from '@/shared/utils/inputText'
import { editState, editTaskLine, inputDay, readEditDay, readEditTime, type EditKind } from './editTask'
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
  const [dayText, setDayText] = useState('')
  const [day, setDay] = useState('')
  const [bad, setBad] = useState(false)
  const [time, setTime] = useState('')
  const [badTime, setBadTime] = useState(false)
  const [person, setPerson] = useState('')
  const [calendar, setCalendar] = useState(false)
  const [rename, setRename] = useState<{ i: number; value: string } | null>(null)
  const icon = useRef<HTMLButtonElement>(null)
  const persons = DEFAULT_EDITORS.map((d, i) => props.persons?.[i] || d)

  const pickDay = (iso: string) => {
    setDay(iso)
    setDayText(iso ? inputDay(iso) : '')
    setBad(false)
  }
  /** 적은 날짜를 읽는다 — 못 읽으면 글은 두고 빨간 표시, null. */
  const readDay = (): string | null => {
    if (!dayText.trim()) {
      pickDay('')
      return ''
    }
    // 보이는 글이 지금 날짜 그대로면 해를 지킨다.
    if (day && dayText === inputDay(day)) return day
    const iso = readEditDay(dayText, todayKst())
    if (!iso) {
      setBad(true)
      return null
    }
    pickDay(iso)
    return iso
  }
  const pickTime = (value: string) => {
    setTime(value)
    setBadTime(false)
  }
  /** 적은 시간을 읽는다 — 못 읽으면 글은 두고 빨간 표시, null (몰래 빠진 채 저장되지 않게). */
  const readTime = (): string | null => {
    const value = readEditTime(time)
    if (value === null) setBadTime(true)
    else pickTime(value)
    return value
  }
  /* ‹ › — 날짜는 하루씩(빈 칸은 오늘 기준), 시간은 한 시간씩(빈 칸은 지금 시) (팀장님 2026-12-29). */
  const plusDays = (from: string, delta: number) => {
    const next = new Date(`${from}T00:00:00Z`)
    next.setUTCDate(next.getUTCDate() + delta)
    pickDay(next.toISOString().slice(0, 10))
  }
  /** 칸에 적힌 날짜에서 delta 일 — 비었거나 못 읽으면 마지막 날짜, 그것도 없으면 오늘. */
  const stepDay = (delta: number) => {
    const typed = day && dayText === inputDay(day) ? day : readEditDay(dayText, todayKst())
    plusDays(typed || day || todayKst(), delta)
  }
  const stepTime = (delta: number) => pickTime(shiftHour(readEditTime(time) || '', delta, nowTimeKst()))
  const arrow = (label: string, sign: string, onClick: () => void) => (
    <button type="button" className={css.editTaskArrow} aria-label={label} title={label} onClick={onClick}>
      {sign}
    </button>
  )
  const save = () => {
    const iso = readDay()
    const at = readTime()
    if (iso === null || at === null) return
    props.onSave(editTaskLine({ kind, day: iso, time: at, person }), withState ? editState(kind) : null)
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
      width={420}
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

        <span>납기 날짜</span>
        <div className={css.editTaskStep}>
          {arrow('하루 앞으로', '‹', () => stepDay(-1))}
        <div className={ui.dateInputWrap}>
          <input
            className={css.toolSelect}
            style={{ width: '100%', ...(bad ? { borderColor: '#b3261e', color: '#b3261e' } : {}) }}
            aria-label="납기 날짜"
            aria-invalid={bad || undefined}
            autoComplete="off"
            placeholder="m/d"
            value={dayText}
            onChange={(e) => {
              setDayText(e.target.value)
              setBad(false)
            }}
            onBlur={readDay}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                readDay()
              }
            }}
          />
          <button ref={icon} type="button" className={ui.dateIcon} aria-label="납기 달력" title="달력" onClick={() => setCalendar((v) => !v)}>
            <CalendarGlyph />
          </button>
          {calendar ? (
            <CalendarPopup
              anchor={icon}
              value={day}
              onPick={(next) => {
                pickDay(next)
                setCalendar(false)
              }}
              onClose={() => setCalendar(false)}
            />
          ) : null}
        </div>
          {arrow('하루 뒤로', '›', () => stepDay(1))}
        </div>

        {/* 날짜 칸 바로 아래 (팀장님 2026-12-29). */}
        <span />
        <div className={css.editTaskRow}>
          <button type="button" className={small} onClick={() => pickDay(todayKst())}>오늘</button>
          {[2, 4, 7].map((n) => (
            <button key={n} type="button" className={small} onClick={() => stepDay(n)}>+{n}</button>
          ))}
        </div>

        <span>납기 시간</span>
        <div>
          <div className={css.editTaskStep}>
            {arrow('한 시간 앞으로', '‹', () => stepTime(-1))}
          <input
            className={css.toolSelect}
            style={{ width: '100%', ...(badTime ? { borderColor: '#b3261e', color: '#b3261e' } : {}) }}
            aria-label="납기 시간"
            aria-invalid={badTime || undefined}
            autoComplete="off"
            placeholder="15 · 15:30"
            value={time}
            onChange={(e) => pickTime(e.target.value)}
            onBlur={readTime}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                readTime()
              }
            }}
          />
            {arrow('한 시간 뒤로', '›', () => stepTime(1))}
          </div>
          <div className={css.editTaskRow}>
            <TimePresets defaults={EDIT_TIMES} time={{ onChange: pickTime, presets: props.times?.length === EDIT_TIMES.length ? props.times : undefined, onPresetsChange: props.onTimes }} className={small} />
          </div>
        </div>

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
