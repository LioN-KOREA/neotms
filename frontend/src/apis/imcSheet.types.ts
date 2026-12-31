import type { PmCondRule } from './pmsheet.types'
/** IMC 업무 워크시트 모양 (db/033) — 화면 코드를 가져오지 않아 jest·서버 검사가 그대로 읽는다. */
export interface ImcSheetPerson {
  id: string
  name: string | null
  team: string | null
  position: string | null
}

export interface ImcSheetProject {
  id: string
  prjCode: string
  prjName: string | null
  prjState: string | null
  sday: string | null
  eday: string | null
  /** 종료 프로젝트를 묶는 해 — 끝 날짜(없으면 시작 날짜)의 해. */
  year: number
}

export interface ImcSheetSubtask {
  major: string
  minor: string
  face: string | null
  faceVatIncl: boolean
  real: string | null
  realVatIncl: boolean
}

export interface ImcSheetJob {
  id: string
  jobCode: string | null
  jobName: string | null
  subtasks: ImcSheetSubtask[]
  /** MICE 시트 (2026-12-10) — 세부작업 원본(JobSubtask 모양: 내용·단가·수량·금액·맞춤 줄·계산 설정). */
  miceSubtasks?: unknown[]
  /**
   * 작업 매출액 (부가세 포함) — 두 시트 모두 받는다. MICE 산출내역서는 맞춤 줄·최종 총계의 기준으로,
   * IMC 시트는 세부작업이 하나도 없을 때 총 예산이 기댈 곳으로 쓴다.
   * job_price_ksum + neotms_job_vat_effective(...): 세액이 NULL 인 원화 작업(ETL 로 들여온 작업이 모두 그렇다)은
   * 공급가의 10% 를 매긴다 — 정산·청구와 같은 기준. 영세율이면 공급가 그대로라 salesIncl === salesSupply 다.
   */
  salesIncl?: string | null
  /** 작업 매출액 (공급가 = job_price_ksum 그대로) — salesIncl 을 ÷1.1 해서 공급가를 되돌리지 않으려고 쓴다. */
  salesSupply?: string | null
}

export interface ImcSheetPo {
  id: string
  poCode: string
  jobId: string
  subtask: string | null
  day: string | null
  memo: string | null
  /** 지출금액 — 공제 전. */
  amount: string | null
  /** 공제 후 금액. */
  after: string | null
  /** 공제율 10 / 3.3 / 0. */
  rate: string | null
  approved: boolean
  moneyState: string | null
  /** MICE PO 칸 (db/042). */
  major?: string | null
  vendor?: string | null
  payMethod?: string | null
  spender?: string | null
}

/** 'etc'(8.8%) 는 MICE PO 줄에만 — 시트에만 적은 줄은 DB 제약(ck_imc_sheet_line_deduct)으로 저장 못 함. */
export type ImcDeduct = 'vat' | 'wht' | 'none' | 'etc'

export interface ImcSheetLine {
  id: string
  jobId: string | null
  subtask: string | null
  day: string | null
  memo: string | null
  amount: string | null
  kind: ImcDeduct
  poId: string | null
}

/** 시트 종류 (2026-12-10) — 프로젝트 분야. */
export type ImcSheetKind = 'IMC' | 'MICE'

/** MICE 시트 머리 정보 기본값 (2026-12-10). */
export interface ImcSheetMiceInfo {
  leadName: string | null
  extraNames: string[]
  customer: string | null
  contactName: string | null
  contactPosition: string | null
  contactDept: string | null
  contactPhone: string | null
  contactMobile: string | null
  contactEmail: string | null
}

export interface ImcSheetView {
  project: ImcSheetProject & { pmNames: string[] }
  /** 시트 종류 (없으면 IMC — 예전 서버). */
  kind?: ImcSheetKind
  mice?: ImcSheetMiceInfo
  mayEdit: boolean
  jobs: ImcSheetJob[]
  pos: ImcSheetPo[]
  lines: ImcSheetLine[]
  /** 작업 매출액 합계 — 부가세 포함가 (팀장님 2026-12-08). */
  salesIncl: string | null
  /** 시트 서식 (db/034). */
  format: ImcSheetFormat
}

/** 칸 꾸밈 — PM 시트 PmStyle 과 같은 모양. */
export type ImcCellStyle = Record<string, string | number | boolean | null>
/** 미연동 자유 행 — 기준 행 id(after) 바로 아래에 붙는다 (팀장님 2026-12-08). */
export interface ImcExtraRow {
  id: string
  after: string
}
export interface ImcCellData {
  s?: ImcCellStyle
  n?: string
  /** 미연동 자유 셀 값(일반 글·숫자·'=' 수식). */
  v?: string
}
/** db/034 — 칸 열쇠 '<행>:<열>' → { s: 꾸밈, n: 메모, v: 자유 값 }, 열 → 폭(px), 열 순서, 자유 행. */
export interface ImcSheetFormat {
  cells: Record<string, ImcCellData>
  cols: Record<string, number>
  /** 끌어서 정한 행 높이(px, 100% 기준) — 행 id → 높이 (팀장님 2026-12-22). */
  rowH?: Record<string, number>
  colOrder?: string[]
  extraRows?: ImcExtraRow[]
  /** 산출내역서 시트 (팀장님 2026-12-09) — 만들기 전에는 없다. */
  estimate?: ImcEstimate
  /** 지운 빈 줄 행 id (팀장님 2026-12-09). */
  hiddenRows?: string[]
  /** 예산 사용내역 끝 빈 입력 줄 수 — 없으면 기본. */
  blankTail?: number
  /** 조건부 서식 (2026-12-09) — PM 시트와 같은 규칙. */
  cf?: { rules: PmCondRule[]; defaults: boolean }
}
export interface ImcSheetFormatPatch {
  cells?: Record<string, ImcCellData | null>
  cols?: Record<string, number | null>
  /** null 이면 자동 높이로. */
  rowH?: Record<string, number | null>
  colOrder?: string[]
  extraRows?: ImcExtraRow[]
  /** 통째로 덮어쓰기, null 이면 지우기. */
  estimate?: ImcEstimate | null
  hiddenRows?: string[]
  /** null 이면 기본으로. */
  blankTail?: number | null
  cf?: { rules: PmCondRule[]; defaults: boolean } | null
}

/**
 * 산출내역서 한 줄 (팀장님 2026-12-09) — 세부작업 하나.
 * 대분류·소분류·금액(액면 예산 공급가)은 세부작업에서, 나머지는 사람이 넣는다. 값은 모두 글자(빈 값 '').
 * 숫자 칸(amount·price·qty·qty2)은 쉼표 없는 숫자 글.
 */
export interface ImcEstimateLine {
  /** 다시 생성할 때 같은 줄을 찾는 열쇠 — 작업·대분류·소분류·같은 이름 순번. */
  key: string
  jobId: string
  major: string
  minor: string
  /** 중분류 (C열) — 사람이 넣는다. */
  mid: string
  /** 금액 (J열) — 액면 예산 공급가, 원. */
  amount: string
  /** 단가 (E열). */
  price: string
  /** 수량 (F열). */
  qty: string
  /** 단위 (G열). */
  unit: string
  /** 2차 수량 (H열). */
  qty2: string
  /** 2차 단위 (I열). */
  unit2: string
  /** 비고 (K열). */
  note: string
}
export interface ImcEstimate {
  /** 발행일 yyyy-mm-dd. */
  issued: string
  /** 중분류 열(C) 보이기. */
  showMid: boolean
  /** 2차 수량 열(H·I) 보이기. */
  showQty2: boolean
  /** 일반관리비 %(기본 5). */
  adminRate: string
  /** 이윤 %(기본 10). */
  profitRate: string
  /** 최종 총계 절사 단위(원, 기본 100000). */
  roundUnit: string
  /** 소요예산 (사람이 넣는다). */
  budget: string
  lines: ImcEstimateLine[]
}

export interface ImcSheetLineInput {
  jobId?: string | null
  subtask?: string | null
  day?: string | null
  memo?: string | null
  amount?: string | null
  kind?: ImcDeduct
  poId?: string | null
}
