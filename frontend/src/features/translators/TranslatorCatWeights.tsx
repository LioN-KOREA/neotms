/**
 * 번역가 등록 창의 'CAT 가중치' 표 — 레거시 TRAN_CAT_0..6 (팀장님 2026-12-18, db/054).
 *
 * 일치율 구간 일곱 개에 단가의 몇 %를 줄지 적는다. 100% 일치를 0 으로 두면 그 문장은 돈을 주지
 * 않고, 일치없음을 100 으로 두면 정가를 다 준다. 이 값이 PO 등록 창의 기본 가중치가 된다.
 *
 * **기본은 전부 0 이다** (팀장님 2026-12-18). 번역가마다 정하는 값이지 모두가 공유하는 값이
 * 아니므로, 아무것도 정하지 않은 번역가에게 미리 채워 줄 '표준 할인표' 같은 것은 없다.
 *
 * 여기서 쓰는 표(`ui.catTable`)는 PO 쪽 `CatTable` 과 같은 것이다. 두 화면이 같은 일곱 구간을
 * 같은 차례로 보여 줘야 눈으로 맞춰 볼 수 있다.
 */
import ui from '@/shared/ui/ui.module.css'
import { CAT_BANDS } from '../purchaseorders/catMath'

/** 빈 칸은 0 으로 읽는다. 숫자가 아니면 null — 저장을 막는 데 쓴다. */
export function readWeight(text: string): number | null {
  const t = text.trim()
  if (t === '') return 0
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null
}

export function TranslatorCatWeights(props: {
  /** 일곱 칸의 글. 길이는 항상 일곱이다. */
  values: readonly string[]
  onChange: (next: string[]) => void
  disabled?: boolean
}) {
  const bad = props.values.some((v) => readWeight(v) === null)

  return (
    <div className={ui.fieldWide}>
      <label className={ui.label}>CAT 가중치</label>
      <table className={ui.catTable}>
        <thead>
          <tr>
            <th>구분</th>
            {CAT_BANDS.map((b) => (
              <th key={b}>{b}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>가중치(%)</th>
            {CAT_BANDS.map((b, i) => (
              <td key={b}>
                <input
                  className={ui.input}
                  inputMode="decimal"
                  aria-label={`${b} 가중치`}
                  value={props.values[i] ?? ''}
                  disabled={props.disabled}
                  onChange={(e) => {
                    const next = CAT_BANDS.map((_, k) => props.values[k] ?? '')
                    /* 숫자와 소수점만. 레거시도 정수지만 3.3 같은 값을 막을 이유는 없다. */
                    next[i] = e.target.value.replace(/[^\d.]/g, '')
                    props.onChange(next)
                  }}
                />
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      {bad ? (
        <span className={ui.hintWarn}>가중치는 0 부터 100 사이의 숫자여야 합니다.</span>
      ) : (
        <span className={ui.hint}>
          단가의 몇 %를 줄지 적습니다. PO 를 만들 때 이 값이 기본 가중치가 됩니다. 기본은 전부
          0 이고, 0 이면 그 구간은 물량에 들어가지 않습니다.
        </span>
      )}
    </div>
  )
}
