/**
 * 번역가 단가표 — 언어쌍과 단가 (레거시 TRANTB_LANG / `translator_rate`, 팀장님 2026-12-18).
 *
 * 레거시 `m4/tran/tranLangList.asp` 의 표를 그대로 옮겼다: 작업구분 · 출발어 · 도착어 · 기준 ·
 * 화폐단위 · 단가, 줄마다 [삭제], 아래에 [+ 줄 추가].
 *
 * 레거시와 **다른 점이 하나** 있다. 레거시는 줄 하나하나를 따로 POST 한다(GUBUN=REGIST/MODIFY).
 * 여기서는 줄을 화면에서 고쳐 두고 [저장] 할 때 단가표를 통째로 맞춘다. 신규 등록 창에서도 줄을
 * 넣을 수 있어야 하는데 그 때는 번역가 id 가 아직 없고, 저장 전에 줄만 먼저 쓸 곳이 없기 때문이다.
 * 덤으로 번역가와 단가표가 한 트랜잭션에 들어가므로 반쯤 바뀐 단가표가 남지 않는다.
 *
 * 줄을 지워도 DB 에서 지워지지 않는다 — 내려놓을 뿐이다(active = false). 지난 PO 가 왜 그 금액인지
 * 설명하는 근거라서 그렇다.
 */
import { CODE_DOMAIN, codeOptions, COIN_CODES } from '@/apis/neotms.codes'
import { CodeSelect } from '@/shared/ui/CodeSelect'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import type { TranslatorRateRow } from '@/apis/neotms.types'

/** 화면이 들고 있는 한 줄. `id` 가 없으면 아직 저장되지 않은 새 줄이다. */
export type RateDraft = {
  id?: string
  /** 화면에서만 쓰는 키 — 새 줄은 id 가 없어서 목록 키로 쓸 것이 없다. */
  key: string
  workCode: string
  slang: string
  elang: string
  unit: string
  coinCode: string
  cost: string
}

let seq = 0
const nextKey = () => `new-${String((seq += 1))}`

export const emptyRate = (coinCode = ''): RateDraft => ({
  key: nextKey(),
  workCode: '',
  slang: '',
  elang: '',
  unit: '',
  coinCode,
  cost: '',
})

/** 서버가 준 줄 → 화면 줄. */
export const toRateDraft = (r: TranslatorRateRow): RateDraft => ({
  id: r.id,
  key: `saved-${r.id}`,
  workCode: r.workCode ?? '',
  slang: r.slang ?? '',
  elang: r.elang ?? '',
  unit: r.unit ?? '',
  coinCode: r.coinCode ?? '',
  cost: r.cost ?? '',
})

/**
 * 저장할 수 있는 줄인가.
 *
 * 아무것도 고르지 않은 빈 줄은 보내지 않는다 — [+ 줄 추가] 를 눌렀다가 그만둔 자국일 뿐이고,
 * 그대로 보내면 빈 단가 줄이 쌓인다. 반쯤 채운 줄은 **보낸다**: 레거시에도 반쯤 채운 줄이 있고,
 * 여기서 막으면 그런 번역가는 다른 칸 하나를 고치려 해도 저장이 되지 않는다.
 */
export const rateHasContent = (r: RateDraft): boolean =>
  !!(r.workCode || r.slang || r.elang || r.unit || r.cost.trim())

export function TranslatorRates(props: {
  rows: readonly RateDraft[]
  onChange: (next: RateDraft[]) => void
  /** 번역가의 기본 통화 — 새 줄의 화폐단위를 여기서 시작한다. */
  defaultCoin?: string
  disabled?: boolean
  loading?: boolean
}) {
  const { rows, onChange, disabled } = props
  const put = (key: string, patch: Partial<RateDraft>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  return (
    <div className={ui.fieldWide}>
      <label className={ui.label}>단가표</label>
      {props.loading ? (
        <span className={ui.hint}>불러오는 중…</span>
      ) : (
        <table className={ui.catTable}>
          <thead>
            <tr>
              <th>작업 구분</th>
              <th>출발어</th>
              <th>도착어</th>
              <th>기준</th>
              <th>화폐단위</th>
              <th>단가</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7}>
                  <span className={ui.hint}>등록된 단가가 없습니다.</span>
                </td>
              </tr>
            ) : null}
            {rows.map((r) => (
              <tr key={r.key}>
                <td>
                  <CodeSelect
                    ariaLabel="작업 구분"
                    domain={CODE_DOMAIN.WORK}
                    value={r.workCode}
                    onChange={(v) => put(r.key, { workCode: v })}
                    disabled={disabled}
                    silent
                  />
                </td>
                <td>
                  <CodeSelect
                    ariaLabel="출발어"
                    domain={CODE_DOMAIN.LANG}
                    value={r.slang}
                    onChange={(v) => put(r.key, { slang: v })}
                    disabled={disabled}
                    silent
                  />
                </td>
                <td>
                  <CodeSelect
                    ariaLabel="도착어"
                    domain={CODE_DOMAIN.LANG}
                    value={r.elang}
                    onChange={(v) => put(r.key, { elang: v })}
                    disabled={disabled}
                    silent
                  />
                </td>
                <td>
                  <CodeSelect
                    ariaLabel="기준"
                    domain={CODE_DOMAIN.UNIT}
                    value={r.unit}
                    onChange={(v) => put(r.key, { unit: v })}
                    disabled={disabled}
                    silent
                  />
                </td>
                <td>
                  <select
                    aria-label="화폐단위"
                    className={ui.select}
                    value={r.coinCode}
                    disabled={disabled}
                    onChange={(e) => put(r.key, { coinCode: e.target.value })}
                  >
                    <option value="">선택 없음</option>
                    {codeOptions(COIN_CODES, r.coinCode).map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <NumberInput
                    aria-label="단가"
                    value={r.cost}
                    onValueChange={(v) => put(r.key, { cost: v })}
                    disabled={disabled}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className={`${ui.btn} ${ui.btnGhost}`}
                    disabled={disabled}
                    onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
                  >
                    삭제
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {/* 버튼은 제 줄에 — 바로 두면 안내문이 버튼 옆으로 흘러 들어가 한 줄에 섞인다. */}
      <div style={{ marginTop: 6 }}>
        <button
          type="button"
          className={`${ui.btn} ${ui.btnGhost}`}
          disabled={disabled || props.loading}
          onClick={() => onChange([...rows, emptyRate(props.defaultCoin)])}
        >
          + 줄 추가
        </button>
      </div>
      <span className={ui.hint}>
        언어쌍마다 한 줄입니다. 지운 줄은 저장할 때 내려가고, 지난 PO 의 단가 근거로 남습니다.
      </span>
    </div>
  )
}
