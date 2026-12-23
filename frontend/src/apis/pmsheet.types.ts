/**
 * PM 시트의 꾸밈·조건부 서식 타입. 아무것도 import 하지 않는다 — 서버 테스트(jest)가 화면 코드를
 * 끌어오지 않고 조건부 서식 로직을 시험할 수 있게.
 */
/** 칸·행·열의 꾸밈. 없는 속성은 '물려받음'. */
export interface PmStyle {
  bg?: string | null
  fg?: string | null
  size?: number | null
  bold?: boolean | null
  italic?: boolean | null
  underline?: boolean | null
  strike?: boolean | null
  align?: 'left' | 'center' | 'right' | null
  valign?: 'top' | 'middle' | 'bottom' | null
  border?: 'none' | 'thin' | 'thick' | null
  /** 테두리를 그릴 변: t·b·l·r 조합. */
  borderSides?: string | null
  borderColor?: string | null
  decimals?: number | null
  /** 글자가 넘칠 때: 넘치기(기본) / 자동 줄바꿈 / 자르기. */
  wrap?: 'overflow' | 'wrap' | 'clip' | null
  /** 칸 하이퍼링크 — shared/sheetLink.ts (2026-12-23). */
  link?: string | null
  /** 링크를 넣었을 때의 칸 글 — 글이 바뀌면 링크를 걸지 않는다. */
  linkText?: string | null
}

/** 조건부 서식 규칙 하나. */
export type PmCondOp =
  | 'contains'
  | 'notContains'
  | 'empty'
  | 'notEmpty'
  | 'equals'
  | 'dateBefore'
  | 'dateOn'
  | 'dateAfter'
  /** 맞춤 수식 — value 가 `=` 로 시작하는 수식, 열은 `[열 이름]` (팀장님 2026-12-03). */
  | 'formula'

export interface PmCondClause {
  /** 조건을 볼 열. 비우면 적용할 열의 각 칸이 자기 값을 본다. 맞춤 수식에서는 쓰지 않는다. */
  column?: string | null
  op: PmCondOp
  /** 글자 조건의 값, 날짜 조건의 기준일(`today+1`·`=today()+1`·`1205`·`12월 5일` …), 또는 맞춤 수식. */
  value?: string
}

export interface PmCondRule {
  id: string
  name?: string
  /** 서식을 칠할 열들. */
  columns: string[]
  join: 'and' | 'or'
  clauses: PmCondClause[]
  style: PmStyle
  /** 행 전체를 칠할지. */
  wholeRow?: boolean
  enabled?: boolean
}

/**
 * 진행 상태 하나 (개인 설정 — `prefs.columns.states`, 다른 사람에게는 보이지 않는다).
 *
 * 기본 상태는 이름을 바꿀 수 없고 프로젝트 연동도 정해져 있다(서버가 이름으로 판단).
 * 사용자가 추가한 상태는 `prj` 로 프로젝트 진행상태를 고른다 — null 이면 연동하지 않는다.
 */
export interface PmStateDef {
  name: string
  builtin?: boolean
  /** 목록에서 뺀 기본 상태 (지운 것과 같지만 '기본값' 으로 되살릴 수 있게 남긴다). */
  hidden?: boolean
  /** '완료' 는 2026-12-04 전에 저장된 옛 이름 — 읽을 때 '납품' 으로 바꾼다(effectiveStates). */
  prj?: '진행' | '납품' | '완료' | '보류' | null
  bg?: string | null
  fg?: string | null
  bold?: boolean | null
  /** 칠할 곳: 그 칸만 / 행 전체 / 열 범위. */
  span?: 'cell' | 'row' | 'range'
  from?: string | null
  to?: string | null
}

/** 글을 적은 빈 줄 (작업이 아닌 행). `pos` 는 시트의 자리, `values` 는 열 키 → 글. */
export interface PmFreeRow {
  pos: number
  values: Record<string, string>
  /** 수식이 이 줄을 가리킬 때 붙는 고유번호 — 줄이 옮겨져도 따라간다 (팀장님 2026-12-23). */
  rid?: string
  /** 칸 꾸밈(칸 색 등) — 글이 없는 줄에도 칠할 수 있다 (팀장님 2026-11-30). 열 키별. */
  styles?: Record<string, PmStyle>
  /** 칸 메모 — 열 키별 (팀장님 2026-11-30, 빈 줄에도 셀 설정이 다 먹게). */
  notes?: Record<string, string>
  /** 별도 관리 프로젝트 라벨의 행 (팀장님 2026-11-30) — 시작(빈 줄이 시작일 때)·추가 행·끝. */
  label?: { id: string; role: 'start' | 'item' | 'end' }
  /** 내 화면에서 숨긴 빈 줄 (팀장님 2026-12-16). 작업 행은 `prefs.view.hiddenRows`. */
  hide?: boolean
  /** 합친 칸 (왼쪽 위 열 키 → `줄 수|열 키,…`, 팀장님 2026-12-16). 작업 행은 `prefs.view.merges`. */
  merges?: Record<string, string>
  /** 구분선 (팀장님 2026-11-30) — 이 빈 줄 위 가장자리에 선을 그린다. 시트에 하나. 무늬: 무지개·바다·바람. */
  divider?: 'rainbow' | 'sea' | 'wind' | 'rain' | 'animals' | 'peek' | 'yoga' | 'coolcat' | 'flower' | 'blossom' | 'ribbon' | 'tomato' | 'teal' | 'meadow' | 'orangevine' | 'sunny' | 'daisy' | 'tangerine' | 'lemon'
}

/** 시작 행 진행 상태 — 간략화한 네 가지 (팀장님 2026-11-30). */
export type PmLabelState = '대기' | '진행' | '완료' | '취소'

/** 라벨의 취합·배치 규칙 (팀장님 2026-12-16 고객사·담당자 추가). */
export type PmLabelRule = 'customer' | 'contact' | 'project' | 'group'

/**
 * 별도 관리 프로젝트 라벨 (팀장님 2026-11-30, 개인 설정 `prefs.view.labels`).
 *
 * 묶음은 시트의 자리로 정해진다: 시작 행(작업 행이면 `jobId`, 빈 줄이면 그 줄의 `label.role = 'start'`)부터
 * 끝 행(빈 줄 `label.role = 'end'`)까지. 그 사이의 모든 행이 라벨에 속한다.
 */
export interface PmLabel {
  id: string
  /** 시작 행이 작업 행이면 그 작업. 빈 줄이면 없음. */
  jobId?: string | null
  /** 인계 건 배치 — 앞으로 인계 받는 작업 중 같은 PRCODE / 같은 작업 그룹을 라벨 안으로. */
  place?: PmLabelRule | null
  /** 마지막 기존 행 취합 (버튼을 누를 때 한 번 옮긴다). */
  gather?: { kind: PmLabelRule; at: string } | null
  /** 손으로 고른 시작 행 상태. `stateAuto` 는 그때의 자동 상태 — 자동 상태가 바뀌면 손으로 고른 것은 물러난다. */
  state?: PmLabelState | null
  stateAuto?: PmLabelState | null
  /** 마지막으로 프로젝트 진행상태에 보낸 값 (작업 행이 시작일 때). */
  prjSynced?: string | null
  /** 월별 머리행 (예전 별도 관리 묶음의 기능). */
  monthly?: boolean
  /** 납품 완료·홀딩/캔슬 행 숨기기 (팀장님 2026-12-16). `doneOpen` = 시작 행 단추로 펼친 상태. */
  hideDone?: boolean
  doneOpen?: boolean
  /** 시작·끝 행과 테두리 색 (팀장님 2026-12-01, ⚙ 에서 고름). 없으면 기본 진한 빨강. */
  color?: string | null
  /** 월별 머리행('26년 12월') 색 (팀장님 2026-12-07, ⚙ 에서 고름). 없으면 기본 주황. */
  monthColor?: string | null
}
