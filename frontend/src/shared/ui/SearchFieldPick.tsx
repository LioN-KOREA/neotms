import ui from './ui.module.css'

/**
 * 목록 검색 줄의 '검색 분류' — 드롭다운 칸 안 양쪽의 ‹ › 로 한 칸씩 넘긴다 (팀장님 2026-12-01).
 * PO·작업·프로젝트 목록이 함께 쓴다. 맨 앞 '전체' 는 모든 칸에서 찾는다.
 */
export function SearchFieldPick<T extends string>({
  id,
  value,
  fields,
  onChange,
}: {
  id: string
  value: T
  fields: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  const step = (dir: 1 | -1) => {
    const i = fields.findIndex((f) => f.value === value)
    onChange(fields[(i + dir + fields.length) % fields.length]!.value)
  }
  return (
    <span className={ui.poFieldPick}>
      <select
        id={id}
        className={`${ui.select} ${ui.poFieldSelect}`}
        value={value}
        onChange={(e) => onChange((fields.find((f) => f.value === e.target.value) ?? fields[0]!).value)}
      >
        {fields.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>
      <button type="button" className={`${ui.poFieldStep} ${ui.poFieldPrev}`} title="이전 칸" aria-label="이전 칸" onClick={() => step(-1)}>
        ‹
      </button>
      <button type="button" className={`${ui.poFieldStep} ${ui.poFieldNext}`} title="다음 칸" aria-label="다음 칸" onClick={() => step(1)}>
        ›
      </button>
    </span>
  )
}

/** 시작일·마감일 토글 색 — PO 목록과 같게 (팀장님 2026-11-30). */
const DATE_KIND_COLOR = { start: '#1a73e8', due: '#EC9820', paid: '#188038', approved: '#7b1fa2', created: '#1a73e8', deposit: '#188038' } as const
const DATE_KIND_LABEL = { start: '시작일', due: '마감일', paid: '지급일', approved: '승인일', created: '생성일', deposit: '입금일' } as const
export type DateKind = keyof typeof DATE_KIND_LABEL

/**
 * 목록 검색 줄의 [시작일|마감일] 기준 토글 — 누르면 바로 적용.
 * `onReset` 을 주면 토글 바로 밑에 같은 폭의 [검색 조건 초기화] (팀장님 2026-12-02 — 프로젝트·작업·PO 목록).
 */
export function DateKindToggle<K extends DateKind = 'start' | 'due'>({
  value,
  onChange,
  onReset,
  resetTitle,
  kinds = ['start', 'due'] as K[],
}: {
  value: K
  onChange: (value: K) => void
  onReset?: () => void
  resetTitle?: string
  /** 고를 기준들 — PO 승인·정산은 시작일·마감일·승인일·지급일 (팀장님 2026-12-31). */
  kinds?: K[]
}) {
  return (
    <div className={ui.filterField}>
      <span className={ui.label}>기준</span>
      <span className={ui.kindStack}>
      <span className={ui.jobTabs} role="group" aria-label="날짜 기준">
        {kinds.map((k) => (
          <button
            key={k}
            type="button"
            className={`${ui.jobTab} ${value === k ? ui.jobTabOn : ''}`}
            style={value === k ? { background: DATE_KIND_COLOR[k], color: '#fff' } : { color: DATE_KIND_COLOR[k] }}
            aria-pressed={value === k}
            onClick={() => onChange(k)}
          >
            {DATE_KIND_LABEL[k]}
          </button>
        ))}
      </span>
      {onReset ? (
        <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm} ${ui.kindReset}`} onClick={onReset} title={resetTitle}>
          검색 조건 초기화
        </button>
      ) : null}
      </span>
    </div>
  )
}

