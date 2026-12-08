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
