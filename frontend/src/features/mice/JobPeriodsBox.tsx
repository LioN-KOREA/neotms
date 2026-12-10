/**
 * 과업 일자 등록 상자 (MICE 작업 창, 팀장님 2026-12-10).
 * 줄마다 시작일 · 완료일 · '하루 일정' 체크 · 지우기. 아래 [+ 일자 추가] 로 줄을 늘린다.
 */
import { DateField } from '@/shared/ui/DateField'
import { alignPeriod } from '@/shared/utils/format'
import ui from '@/shared/ui/ui.module.css'
import { blankPeriod, type PeriodLine } from './jobPeriods'
import css from './JobPeriodsBox.module.css'

interface Props {
  lines: readonly PeriodLine[]
  onChange: (next: PeriodLine[]) => void
  disabled?: boolean
}

export function JobPeriodsBox({ lines, onChange, disabled }: Props) {
  const put = (i: number, patch: Partial<PeriodLine>) => onChange(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)))
  const setDates = (i: number, start: string, end: string, changed: 'start' | 'end') => {
    const next = alignPeriod(start, end, changed)
    put(i, { start: next.start, end: next.end })
  }
  return (
    <fieldset className={css.box}>
      <legend className={css.legend}>과업 일자 등록</legend>
      {lines.map((l, i) => (
        <div key={i} className={css.line}>
          <div className={ui.datePair}>
            <DateField
              id={`job-period-${i}-start`}
              label={lines.length > 1 ? `시작일 ${i + 1}` : '시작일'}
              value={l.start}
              onChange={(v) => setDates(i, v, l.end, 'start')}
              disabled={disabled}
            />
            <DateField
              id={`job-period-${i}-end`}
              label={lines.length > 1 ? `완료일 ${i + 1}` : '완료일'}
              value={l.oneDay ? l.start : l.end}
              onChange={(v) => setDates(i, l.start, v, 'end')}
              disabled={disabled || l.oneDay}
            />
          </div>
          <div className={css.side}>
            <label className={css.oneDay}>
              <input
                type="checkbox"
                checked={l.oneDay}
                onChange={(e) => put(i, { oneDay: e.target.checked })}
                disabled={disabled}
              />
              하루 일정
            </label>
            {lines.length > 1 ? (
              <button
                type="button"
                className={`${ui.btn} ${ui.btnSm}`}
                onClick={() => onChange(lines.filter((_, k) => k !== i))}
                disabled={disabled}
                aria-label={`과업 일자 ${i + 1} 지우기`}
              >
                지우기
              </button>
            ) : null}
          </div>
        </div>
      ))}
      <div>
        <button
          type="button"
          className={`${ui.btn} ${ui.btnSm}`}
          onClick={() => {
            const last = lines[lines.length - 1]
            onChange([...lines, blankPeriod(last ? (last.oneDay ? last.start : last.end || last.start) : '')])
          }}
          disabled={disabled}
        >
          + 일자 추가
        </button>
      </div>
    </fieldset>
  )
}
