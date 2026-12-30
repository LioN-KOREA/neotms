import { createPortal } from 'react-dom'
import { fitList } from '@/shared/ui/fitInView'
import type { PersonOption } from './personSearch'
import css from './PmSheet.module.css'

/** 번역가 후보 목록 — 칸 편집기와 바로 치기가 같은 모양. */
export function PersonList(props: {
  /** top = 입력칸 바로 아래, above = 입력칸 윗변 (아래 자리가 없으면 그 위로 펼친다). */
  at: { left: number; top: number; width: number; above: number }
  which: 'tr' | 'rv'
  options: PersonOption[]
  active: number
  showRecommended: boolean
  loading: boolean
  onHover: (i: number) => void
  onPick: (o: PersonOption) => void
}) {
  const label = props.which === 'tr' ? '번역가' : '감수자'
  return createPortal(
    <div
      ref={(el) => fitList(el, { top: props.at.above, bottom: props.at.top })}
      className={css.personList}
      data-person-list
      style={{ left: props.at.left, top: props.at.top, minWidth: Math.max(props.at.width, 260) }}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      // 포털이어도 React 이벤트는 시트(ReactGrid)까지 올라간다 — 목록을 누른 것이 칸 고르기로 읽히지 않게.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className={css.personHead}>
        {props.showRecommended ? `💡 추천 ${label} — 같은 업체·같은 언어쌍` : `${label} 찾기 — 목록에 없는 이름도 Enter 로 그대로 넣습니다`}
      </div>
      {props.options.length === 0 ? (
        <div className={css.personEmpty}>
          {props.loading
            ? '찾는 중…'
            : props.showRecommended
              ? '추천할 사람이 없습니다. 이름을 입력해 찾으세요.'
              : '맞는 번역가가 없습니다 — Enter 로 적은 이름 그대로 넣습니다.'}
        </div>
      ) : null}
      {props.options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          className={`${css.personItem} ${i === props.active ? css.personItemOn : ''}`}
          onMouseEnter={() => props.onHover(i)}
          onClick={() => props.onPick(o)}
        >
          <b>{o.title}</b>
          {o.sub ? <span className={css.suggestSub}>{o.sub}</span> : null}
        </button>
      ))}
    </div>,
    document.body,
  )
}
