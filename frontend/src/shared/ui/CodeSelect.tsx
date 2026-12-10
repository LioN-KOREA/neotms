import { useEffect } from 'react'
import { CODE_DOMAIN_LABELS, type CodeDomainId } from '@/apis/neotms.codes'
import { useCodeOptions } from '@/apis/queries/neotms.query'
import ui from '@/shared/ui/ui.module.css'

interface Props {
  /** `<label htmlFor>` 와 맞춘다. 라벨 없이 쓰는 자리에서는 생략하고 `ariaLabel` 을 준다. */
  id?: string
  /** 보이는 라벨이 없을 때. 둘 중 하나는 반드시 있어야 한다 — 없으면 읽히지 않는 입력란이다. */
  ariaLabel?: string
  domain: CodeDomainId
  /** 현재 값. 빈 문자열이 "선택 없음" 이다 — null 을 쓰지 않는 이유는 아래 주석에 있다. */
  value: string
  onChange: (value: string) => void
  /**
   * '값 없음' 항목의 라벨. `null` 을 주면 그 항목이 **없어지고, 빈 값은 첫 코드로 채워진다.**
   *
   * 두 번째 절이 핵심이다. 항목만 없애면 `<select>` 는 값이 `''` 일 때 **첫 항목을 선택된 것처럼
   * 그리면서 폼 상태는 `''` 로 둔다** — 담당자가 보는 것과 저장되는 것이 다르고, 그 차이는
   * 저장하고 목록을 봐야 드러난다. 그래서 항목을 없애는 쪽을 고른 자리에서는 값도 함께 채운다
   * (아래 `useEffect`). 즉 이 prop 의 `null` 은 "비어 있을 수 없는 칸" 이라는 선언이고,
   * 그 약속은 화면이 아니라 폼 상태에서 지켜진다.
   *
   * 반대로 비워 둘 수 있어야 하는 자리에는 라벨을 준다. 필터의 '전체'(= 좁히지 않음)가 그렇고,
   * 분야를 모르는 고객사도 그렇다 — 비워 둘 수 없게 만들면 담당자는 아무 분야나 골라서 저장한다.
   * 이미 비어 있는 행을 수정할 때도 라벨이 필요하다. 판단은 `unsetPlaceholder` 가 한 곳에서
   * 한다(neotms.codes.ts).
   */
  placeholder?: string | null
  disabled?: boolean
  /** 드롭다운 아래에 덧붙일 설명. 비어 있음 경고가 있으면 그쪽이 우선한다. */
  hint?: string
  /**
   * 설명·경고를 그리지 않는다. 가로로 배치된 자리(물량 + 단위)에서만 쓴다 — 거기서는 아래가
   * 아니라 **옆**에 글이 붙어서 입력란을 밀어낸다.
   *
   * 끄고도 괜찮은 자리인지 판단이 필요하다: 작업 종류와 단가 단위는 목록이 비어도 하드코딩
   * 대비책이 있으므로 경고가 뜰 일이 없다(neotms.codes.ts 의 `codesToOptions`). 분야·언어는
   * 비면 정말 비어 있으므로 경고를 끄면 안 된다.
   */
  silent?: boolean
  /** 맨 위에 ★ 로 먼저 보일 값들 (언어 즐겨찾기). */
  pinned?: readonly string[]
  /** 이 값들만 보인다(순서는 코드 순서). 지금 고른 값은 목록에 없어도 남는다 — 예: MICE 작업의 업무 분류 (2026-12-10). */
  only?: readonly string[]
}

/**
 * `sys_code` 한 도메인을 고르는 드롭다운.
 *
 * ## 자유 입력란을 대체한다
 *
 * 이 컴포넌트가 생긴 이유는 편의가 아니다. 22개 컬럼이 `sys_code (code)` 를 외래키로 참조하는데
 * 화면은 그 값들을 **자유 입력**으로 받고 있었고, 그래서 담당자가 '번역분야아님' 같은 값을 넣고
 * 저장을 누르면 PostgreSQL 이 `customer_cus_field_fkey` 를 거론하는 오류를 냈다. 그 오류에는
 * 담당자가 무엇을 입력해야 하는지가 적혀 있지 않았고, 애초에 `sys_code` 가 비어 있었으므로
 * **어떤 값을 넣어도 저장되지 않았다.** 고를 수 있는 것만 보여 주는 것이 유일한 해결이다.
 *
 * ## 모든 폼이 같은 하나의 요청을 공유한다
 *
 * 내부에서 `useCodeOptions` → `useCodes` 를 쓰고, 다섯 도메인이 한 응답에 함께 온다. 그래서 한
 * 모달에 이 컴포넌트가 네 개 있어도 요청은 하나다 — react-query 가 같은 키의 동시 요청을
 * 합치고, 30분 동안 캐시한다. 도메인별로 받아 오는 설계였다면 모달 하나가 왕복 네 번이 되고,
 * 그 네 번이 각각 Supavisor 커넥션을 하나씩 가져간다.
 *
 * ## 목록이 비면 그 사실을 적는다
 *
 * 씨드(db/007_codes.sql)를 적용하지 않은 환경에서는 고를 것이 없다. 그때 빈 드롭다운만 보여
 * 주면 화면이 고장난 것으로 읽히므로, 무엇을 해야 하는지 — 유지보수 화면에서 코드를 등록하라고 —
 * 적어 둔다.
 */
export function CodeSelect({
  id,
  ariaLabel,
  domain,
  value,
  onChange,
  placeholder = '선택 없음',
  disabled,
  hint,
  silent,
  pinned,
  only,
}: Props) {
  const { options: allOptions, isEmpty, isLoading } = useCodeOptions(domain, value)
  const rawOptions = only ? allOptions.filter((o) => only.includes(o.value) || (o.value !== '' && o.value === value)) : allOptions
  const options = pinned?.length
    ? [
        ...pinned.flatMap((v) => rawOptions.filter((o) => o.value === v).map((o) => ({ ...o, label: `★ ${o.label}` }))),
        ...rawOptions.filter((o) => !pinned.includes(o.value)),
      ]
    : rawOptions
  const label = CODE_DOMAIN_LABELS[domain]

  /**
   * '값 없음' 항목이 없는 자리에서 빈 값을 첫 코드로 채운다. `placeholder` 주석의 두 번째 절을
   * 지키는 코드다.
   *
   * **이펙트인 것이 맞는 드문 경우다.** 이 앱의 폼들은 계산을 `set()` 안에서 하고 이펙트를
   * 피한다(JobFormModal 주석) — 원인이 되는 입력이 바뀌는 자리에서 하면 중간 상태가 없기
   * 때문이다. 그런데 여기서 원인은 입력이 아니라 **도착하는 데이터**다. 첫 코드가 무엇인지는
   * `useCodes` 응답이 오기 전에는 알 수 없으므로 폼이 초기값을 적어 둘 수가 없고, 채울 수
   * 있게 되는 시점이 렌더 바깥에서 온다.
   *
   * 한 번 채우면 `value` 가 비지 않으므로 다시 돌지 않는다. `onChange` 를 의존성에서 빼 둔 것은
   * 호출 자리마다 인라인 화살표 함수라 매 렌더 새 참조가 되기 때문이고, 빼도 안전한 이유는 이
   * 이펙트가 읽는 값이 전부 의존성에 있다는 것이다.
   *
   * 코드 목록이 비어 있으면 아무것도 하지 않는다 — 그때는 고를 것이 정말로 없고, 화면은 아래
   * 경고로 그 사실을 말한다(씨드를 적용하지 않은 환경).
   */
  const first = options.length > 0 ? options[0].value : null
  useEffect(() => {
    if (placeholder !== null || isLoading || first === null) return
    if (value.trim()) return
    onChange(first)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeholder, isLoading, first, value])

  return (
    <>
      <select
        id={id}
        aria-label={ariaLabel}
        className={ui.select}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled || isLoading}
      >
        {/*
         * 로딩 중에도 현재 값은 유지된다 — `useCodeOptions` 가 목록에 없는 현재 값을 끼워
         * 넣으므로, 코드 목록이 도착하기 전에 수정 모달이 열려도 값이 첫 항목으로 튀지 않는다.
         */}
        {placeholder !== null ? <option value="">{placeholder}</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {silent ? null : isEmpty && !isLoading ? (
        <span className={ui.hintWarn}>
          등록된 {label} 코드가 없습니다. 유지보수 화면에서 먼저 코드를 등록해 주십시오.
        </span>
      ) : hint ? (
        <span className={ui.hint}>{hint}</span>
      ) : null}
    </>
  )
}
