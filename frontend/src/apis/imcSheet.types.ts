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
}

export type ImcDeduct = 'vat' | 'wht' | 'none'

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

export interface ImcSheetView {
  project: ImcSheetProject & { pmNames: string[] }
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
  colOrder?: string[]
  extraRows?: ImcExtraRow[]
}
export interface ImcSheetFormatPatch {
  cells?: Record<string, ImcCellData | null>
  cols?: Record<string, number | null>
  colOrder?: string[]
  extraRows?: ImcExtraRow[]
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
