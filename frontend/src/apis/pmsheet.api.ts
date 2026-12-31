/**
 * PM 업무 시트(나의 업무 v2) API — 서버 `pmsheet/` 모듈과 짝.
 *
 * 쿼리 키는 `['workspace', 'pm', …]` 아래에 둔다. 작업·PO 수정 훅(`useUpdateJob`,
 * `useUpdatePurchaseOrder`)이 성공하면 `['workspace']` 를 무효화하므로, 시트에서 연동 칸을 고치면
 * 이 시트도 저절로 새 값을 받는다.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import type { PmCondRule, PmFreeRow, PmLabel, PmStateDef, PmStyle } from './pmsheet.types'

export type { PmCondClause, PmCondOp, PmCondRule, PmFreeRow, PmLabel, PmLabelState, PmStateDef, PmStyle } from './pmsheet.types'

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */


export interface PmPoBrief {
  poId: string
  poCode: string
  translatorId: string | null
  tranName: string | null
  volume: string | null
  eday: string | null
  edayTime: string | null
  approved: boolean
  moneyState: string | null
  coinCode: string | null
  state: string | null
}

export interface PmSheetRow {
  jobId: string
  jobCode: string
  jobName: string | null
  workCode: string | null
  jobType: string | null
  slang: string | null
  elang: string | null
  jobVolume: string | null
  jobEday: string | null
  jobEdayTime: string | null
  jobState: string | null
  /** 작업 그룹 (db/014) — 라벨의 '동일 그룹' 배치·취합 (2026-11-30). */
  jobGroup?: string | null
  projectId: string
  prjCode: string
  prjName: string | null
  prjState: string | null
  customerId: string | null
  cusCodeName: string | null
  cusMgrName: string | null
  prjMgrName: string | null
  handoverAt: string | null
  tr: PmPoBrief | null
  rv: PmPoBrief | null
  pmState: string | null
  fields: Record<string, string>
  rowStyle: PmStyle
  ordNo: number | null
  groupMonthly: boolean
  mergedInto: string | null
  /** 시트 주인이 마지막으로 확인한 뒤 다른 사람이 바꾼 연동 칸 (db/012). */
  changedKeys: string[]
  /** 이 작업의 기다리는 재인계 (있으면). */
  rehandoverId: string | null
  /* 영업 업무 워크시트에서만 오는 값 (팀장님 2026-12-03). */
  jobSday?: string | null
  jobCoin?: string | null
  jobPrice?: string | null
  jobPriceDis?: string | null
  /** 공급가액 (작업 통화). */
  jobPriceSum?: string | null
  prjPmName?: string | null
  /** 프로젝트 청구·정산 줄 (db/026) — 정산 칸. amount null = 전액. */
  billing?: { kind: string; method: string; day: string | null; amount: string | null }[]
  /** 정산 잔액 — 0 이하면 정산 완료, 정산 줄이 없으면 null. */
  settleLeft?: string | null
  /** 청구상태 (db/027): null=미청구 · 일부 청구 요청 · 전체 청구 요청 · 일부 발행 · 전체 발행. */
  billState?: string | null
  /** 정산상태 (db/027): null=미정산 · 일부 정산 · 전체 정산 (선결제 소진 포함). */
  settleState?: string | null
  /** 마지막 정산일 YYYY-MM-DD. */
  settleDay?: string | null
  cusMgrEmail?: string | null
  cusMgrTel?: string | null
  prjPayMethod?: string | null
  prjPayDay?: string | null
  /** 이 프로젝트의 작업이 소진하는 선결제 (팀장님 2026-12-03). 정산 칸에 '선결제 소진·코드' 로. */
  prepays?: { id: string; code: string }[]
  /** 선결제 밖에서 더 받을 금액 — 0 이면 선결제로 다 소진, 0 보다 크면 일부 소진 (db/018). */
  prjPrepayShort?: string | null
}

export interface PmSheetCell {
  jobId: string
  colKey: string
  value: string | null
  style: PmStyle
  note: string | null
}

/** 사용자 열(가제 열). */
export interface PmCustomColumn {
  id: string
  label: string
  /** 열 서식 — 'date' 면 날짜 열: 어떻게 적어도 mm/dd(ddd) (팀장님 2026-12-03, 열 머리 우클릭 '서식: 날짜'). */
  format?: 'date'
}

/** `prefs.columns` — 열 순서·너비·열 꾸밈·추가 열. */
export interface PmColumnsPref {
  order?: string[]
  widths?: Record<string, number>
  styles?: Record<string, PmStyle>
  custom?: PmCustomColumn[]
  hidden?: string[]
  /** 기본 열의 바꾼 이름 (본인 시트, 팀장님 2026-12-29). 기능은 열 키로 돌아가므로 이름과 상관없다. */
  labels?: Record<string, string>
  /** 진행 상태 목록·색·연동 (개인 설정). 없으면 기본 목록. */
  states?: PmStateDef[]
}

export interface PmFilterFavorite {
  id: string
  label: string
  filters: Record<string, string[]>
}

export interface PmViewPref {
  freezeCols?: number
  /** 내 업무 [월별 라벨링] (팀장님 2026-12-31) — 보기만 바꾼다. */
  monthView?: boolean
  freezeRows?: number
  /** 글을 적은 빈 줄들. */
  freeRows?: PmFreeRow[]
  /** 시트 배율 (%) — 100 기준, 5 단위 (시트 주인 기준). */
  zoom?: number
  /** 작업 등록 창의 언어 즐겨찾기 (나만 적용). */
  langFav?: LangFav
  /** 인계정보 입력의 자주쓰는 참조 메일 (나만 적용, 팀장님 2026-11-26). */
  ccFav?: CcFavorite[]
  /** 숨긴 작업 행 jobId (나만 적용, 팀장님 2026-12-16). */
  hiddenRows?: string[]
  /** 작업 행에서 시작하는 합친 칸 — `jobId|열 키` → `줄 수|열 키,…`. */
  merges?: Record<string, string>
  /** 끌어서 정한 행 높이 — 행 id(작업 id·빈 줄 id) → px(100% 기준) (나만 적용, 팀장님 2026-12-22). 글이 더 길면 자동으로 더 키운다. */
  rowHeights?: Record<string, number>
  /** 편집업무 등록 창의 시간 단추·담당자 단추 (나만 적용, 팀장님 2026-12-29). */
  editTimes?: string[]
  editPersons?: string[]
  /** PO 창 시간 단추 두 개 'HH:MM' (나만 적용, 팀장님 2026-12-16). */
  poTimes?: string[]
  /** 작업 등록 창 시간 단추 두 개 'HH:MM' (나만 적용, 화면마다 따로 — 팀장님 2026-12-17). */
  jobTimes?: string[]
  /** 프로젝트 등록 창 시간 단추 두 개 'HH:MM' (나만 적용, 화면마다 따로 — 팀장님 2026-12-17). */
  prjTimes?: string[]
  /** 품의 기안·지출결의서 창의 자주 쓰는 결재선 (나만 적용, 팀장님 2026-12-14). */
  approvalFav?: ApprovalFavorite[]
  /** 별도 관리 프로젝트 라벨 (팀장님 2026-11-30). 묶음의 시작·끝 자리는 행(작업 id·빈 줄 표시)이 정한다. */
  labels?: PmLabel[]
  /** 아래 탭 줄에 열어 둔 타PM 시트 묶음 — 직원 id 순서대로 (나만 적용, 팀장님 2026-12-02). */
  otherPms?: string[]
  /** 영업 시트의 '타 영업 업무' 에 열어 둔 사람들 (2026-12-03). */
  otherSales?: string[]
  /** 데일리리스트 탭을 숨긴 시트 묶음 — 'me'(내 묶음) 또는 직원 id (나만 적용, 팀장님 2026-12-17). */
  hiddenDaily?: string[]
  /**
   * IMC 작업 창의 공급가/부가세 포함 토글 기억 (나만 적용, 팀장님 2026-12-08) — 새 작업 창이 이 값으로 열린다.
   * price = 매출액 입력 기준, face = 세부작업 액면 예산 기준, real = 세부작업 실 예산 기준, diff = 차액 보기 기준. true = 부가세 포함.
   */
  imcVat?: { price?: boolean; face?: boolean; real?: boolean; diff?: boolean }
  /** 카카오 시트 '업무 생성' 창 (나만 적용, 팀장님 2026-12-23) — 도착어 묶음 단추, 마지막으로 저장한 PRCODE. */
  kakao?: { langSets?: KakaoLangSet[]; lastPrj?: string }
}

export interface KakaoLangSet {
  id: string
  /** 우클릭으로 바꾼 이름. 없으면 `auto`. */
  label?: string | null
  auto: string
  /** 도착어 — 카카오 시트의 언어 열 문자. */
  cols: string[]
}

/** 자주 쓰는 결재선 하나 — 사람·순서·역할(결재자/합의/재무합의/참조)을 통째로 (팀장님 2026-12-14). */
export interface ApprovalFavorite {
  id: string
  /** 우클릭으로 바꾼 이름. 없으면 `auto`. */
  label?: string | null
  /** 만들 때의 이름 — 첫 사람, 여럿이면 '… 외 n명'. */
  auto: string
  /** 위에서부터 결재 순서. name·group·position 은 단추 설명용(하이웍스 목록에서 사람이 빠졌을 때도 이름을 보이려고). */
  items: { userId: string; role: 'approver' | 'consent' | 'financial' | 'cc'; name: string; group?: string; position?: string }[]
}

export interface CcFavorite {
  id: string
  /** 우클릭으로 바꾼 이름. 없으면 `auto`. */
  label?: string | null
  /** 만들 때의 이름 — 이름 / @ 앞 글자, 여럿이면 '… 외 n명'. */
  auto: string
  /** `이름 <주소>` 또는 `주소`. */
  mails: string[]
}

/**
 * 작업 등록 창의 나만의 설정 (2026-11-25).
 *   langs — ☆ 한 언어 (목록 맨 위)
 *   src / tgt — 출발어 · 도착어 바로가기 단추 (`label` 은 우클릭으로 바꾼 이름)
 *   pmPresets — 담당PM 한 글자 빠른 단추 (예: '윤' = 김재윤)
 *   pairs — 예전(언어쌍 단추) 값. 더는 쓰지 않는다.
 */
export interface LangFav {
  langs?: string[]
  src?: { code: string; label?: string | null }[]
  tgt?: { code: string; label?: string | null }[]
  pmPresets?: { label: string; staffId: string; name: string }[]
  pairs?: { s: string; e: string; label?: string | null }[]
  /** 언어·PM 템플릿 (팀장님 2026-11-26) — 출발어 + 도착어별 담당PM 을 한 번에. 나만 보는 개인 설정. */
  templates?: LangTemplate[]
}

export interface LangTemplate {
  id: string
  /** 우클릭으로 바꾼 이름. 없으면 `auto`. */
  label?: string | null
  /** 저장할 때 만든 이름 — `고객사명·언어명` (도착어 둘 이상이면 `고객사명·23L`). */
  auto: string
  src: string
  targets: { lang: string; pmId: string | null; pmName: string | null }[]
}

export interface PmPrefs {
  columns?: PmColumnsPref
  cf?: { rules?: PmCondRule[]; defaults?: boolean }
  filters?: { favorites?: PmFilterFavorite[] }
  shortcuts?: { map?: Record<string, string> }
  view?: PmViewPref
}

export interface PmSheetView {
  staff: { id: string; name: string }
  mine: boolean
  rows: PmSheetRow[]
  cells: PmSheetCell[]
  prefs: PmPrefs
  pendingHandovers: number
}

export interface PmHandover {
  id: string
  jobId: string
  status: number
  message: string | null
  reply: string | null
  snapshot: Record<string, unknown>
  changedKeys: string[]
  fromStaffId: string | null
  fromName: string | null
  toStaffId: string
  toName: string | null
  createdAt: string
  answeredAt: string | null
  /** 이미 받는 사람 시트에 있는 작업을 다시 넘긴 인계 — 확인·수정 요청만 (db/012). */
  rehandover: boolean
}

export interface PmNotice {
  id: string
  /**
   * 알림의 종류.
   *
   * 앞의 다섯 개는 작업 인계에 관한 것이고 `jobId`·`handoverId` 를 들고 온다. 뒤의 두 개는
   * 발주 요청 메일의 결과이고(db/014) 둘 다 들고 오지 않는다 — 메일 한 통이 여러 PO 를
   * 덮으므로 PO 코드는 `message` 안에 적혀 온다.
   */
  kind: 'handover' | 'rehandover' | 'revision' | 'reject' | 'accept' | 'mail_sent' | 'mail_failed' | 'billing_request' | 'billing_issued' | 'billing_reject' | 'invoice_check' | 'invoice_submit' | 'invoice_return' | 'invoice_paid' | 'error_report'
  jobId: string | null
  handoverId: string | null
  message: string | null
  fromName: string | null
  createdAt: string
  read: boolean
  jobCode: string | null
  jobName: string | null
  prjCode: string | null
  /** 청구 알림(db/027)의 프로젝트. */
  projectId?: string | null
}

export interface PmStaff {
  id: string
  name: string
  rows: number
}

export interface PmTranslatorSuggestion {
  translatorId: string
  name: string
  lastHandoverAt: string | null
  prjCode: string | null
  times: number
}

/** PM 진행 상태(기획서). 서버 `PM_STATES` 와 같은 목록·순서. */
export const PM_STATES = [
  '인계 수령',
  '배포 대기',
  '선편집 요청',
  '선편집 중',
  '선편집 완',
  '번역 의뢰',
  '번역 중',
  '번역 완',
  '감수 의뢰',
  '감수 중',
  '감수 완',
  '후편집 요청',
  '후편집 중',
  '후편집 완',
  '납품 대기',
  '납품 완료',
  '홀딩/캔슬',
  '별도 관리 프로젝트(시작)',
  '별도 관리 프로젝트(종료)',
] as const

export const GROUP_START = '별도 관리 프로젝트(시작)'
export const GROUP_END = '별도 관리 프로젝트(종료)'

/* -------------------------------------------------------------------------- */
/* Fetchers                                                                   */
/* -------------------------------------------------------------------------- */

const qs = (staffId?: string | null) => (staffId ? `?staffId=${encodeURIComponent(staffId)}` : '')

export const fetchPmSheet = (staffId: string | null, signal?: AbortSignal) =>
  neotmsApi<PmSheetView>(`/api/v0/pm-sheet${qs(staffId)}`, { signal })

/**
 * 영업 업무 워크시트 (팀장님 2026-12-03). 서버는 설정을 종류 이름 그대로 주므로, 화면이 쓰는 모양
 * (`columns`·`cf`·`filters`·`view` = 영업 것, `shortcuts` = 함께 쓰는 것)으로 바꿔 돌려준다.
 */
export const fetchSalesSheet = async (staffId: string | null, signal?: AbortSignal): Promise<PmSheetView> => {
  const raw = await neotmsApi<PmSheetView>(`/api/v0/pm-sheet${qs(staffId)}${staffId ? '&' : '?'}sheet=sales`, { signal })
  const p = raw.prefs as Record<string, unknown>
  const prefs: PmPrefs = {
    columns: p.sales_columns as PmPrefs['columns'],
    cf: p.sales_cf as PmPrefs['cf'],
    filters: p.sales_filters as PmPrefs['filters'],
    shortcuts: p.shortcuts as PmPrefs['shortcuts'],
    view: p.sales_view as PmPrefs['view'],
  }
  return { ...raw, prefs }
}

/** 시트 직원 목록 — `sales` 면 영업담당자들(줄 수 = 영업 시트 기준, 2026-12-03). */
export const fetchPmStaff = (signal?: AbortSignal, sheet: 'pm' | 'sales' = 'pm') =>
  neotmsApi<PmStaff[]>(`/api/v0/pm-sheet/staff${sheet === 'sales' ? '?sheet=sales' : ''}`, { signal })

export const fetchPendingHandovers = (staffId: string | null, signal?: AbortSignal) =>
  neotmsApi<(PmHandover & { row: PmSheetRow })[]>(`/api/v0/pm-sheet/handovers${qs(staffId)}`, { signal })

export const fetchNotices = (signal?: AbortSignal) =>
  neotmsApi<{ items: PmNotice[]; unread: number; pendingHandovers: number }>('/api/v0/me/notices', { signal })

export const fetchProjectHandovers = (projectId: string, signal?: AbortSignal) =>
  neotmsApi<PmHandover[]>(`/api/v0/projects/${encodeURIComponent(projectId)}/job-handovers`, { signal })

export const fetchTranslatorSuggestions = (jobId: string, signal?: AbortSignal) =>
  neotmsApi<PmTranslatorSuggestion[]>(
    `/api/v0/pm-sheet/translator-suggestions?jobId=${encodeURIComponent(jobId)}`,
    { signal },
  )

export type PmRowPatch = {
  staffId?: string
  jobId: string
  pmState?: string | null
  fields?: Record<string, string>
  rowStyle?: PmStyle
  ordNo?: number | null
  groupMonthly?: boolean
  mergedInto?: string | null
  hidden?: boolean
}

export type PmCellWrite = {
  jobId: string
  colKey: string
  value?: string | null
  style?: PmStyle
  note?: string | null
}

export const patchPmRow = (input: PmRowPatch) =>
  neotmsApi<{ saved: boolean; prjState: string | null }>('/api/v0/pm-sheet/rows', { method: 'PUT', body: input })

export const writePmCells = (staffId: string | undefined, items: PmCellWrite[]) =>
  neotmsApi<{ saved: number }>('/api/v0/pm-sheet/cells', { method: 'PUT', body: { staffId, items } })

/** 여러 행의 행 꾸밈을 한 요청으로 (팀장님 2026-12-03 — 행마다 요청하던 것이 느렸다). */
export const writePmRowStyles = (staffId: string | undefined, items: { jobId: string; rowStyle: PmStyle }[]) =>
  neotmsApi<{ saved: number }>('/api/v0/pm-sheet/rows/style', { method: 'PUT', body: { staffId, items } })

export const orderPmRows = (staffId: string | undefined, items: { jobId: string; ordNo: number }[]) =>
  neotmsApi<{ saved: number }>('/api/v0/pm-sheet/rows/order', { method: 'PUT', body: { staffId, items } })

/** 바뀐 칸 확인 — `keys` 가 없으면 그 행의 모든 칸. 남은 칸이 없으면 기다리는 재인계도 확인된다. */
export const confirmPmSeen = (staffId: string | undefined, jobIds: string[], keys?: string[]) =>
  neotmsApi<{ confirmed: number; rehandoversConfirmed: number }>('/api/v0/pm-sheet/seen', { method: 'POST', body: { staffId, jobIds, keys } })

/** 설정 문서 종류 — 영업 시트는 `sales_` 를 붙인 따로의 문서 (db/024, 단축키는 함께). */
export type PmPrefKind = keyof PmPrefs | 'sales_columns' | 'sales_cf' | 'sales_filters' | 'sales_view'
/** 시트 종류에 맞는 설정 문서 이름. */
export const prefKindFor = (mode: 'pm' | 'sales', kind: keyof PmPrefs): PmPrefKind =>
  mode === 'sales' && kind !== 'shortcuts' ? `sales_${kind}` : kind

export const writePmPref = (staffId: string | undefined, kind: PmPrefKind, data: unknown) =>
  neotmsApi<{ saved: boolean }>(`/api/v0/pm-sheet/prefs/${kind}`, { method: 'PUT', body: { staffId, data } })

export const createHandovers = (jobIds: string[], message: string | null) =>
  neotmsApi<{ created: number; skipped: { jobId: string; reason: string }[] }>('/api/v0/pm-sheet/handovers', {
    method: 'POST',
    body: { jobIds, message },
  })

/** 프로젝트의 '인계' — 고른 작업을 담당PM 에게, `send` 면 PM 마다 인계 메일까지 (팀장님 2026-11-25). */
export type JobHandoverInput = {
  jobIds: string[]
  formats: string[]
  formatText: string
  layouts: string[]
  layoutText: string
  note: string
  /** 경로 — 기본은 프로젝트 경로. 이 인계에만 쓴다. */
  path: string
  /** 받는 사람 (2026-12-02) — 비면 서버가 담당PM 메일로. */
  to: string[]
  cc: string[]
  /** 숨은 참조 (팀장님 2026-12-07). */
  bcc?: string[]
  send: boolean
  /** 보내는 사람 서명 (팀장님 2026-12-07) — 인계 양식 아래에 붙는다, 미리보기에도. */
  signatureHtml?: string
  /** 미리보기에서 확인·수정한 메일 (팀장님 2026-12-10) — 있으면 서버가 그대로 보낸다. */
  mailSubject?: string
  mailHtml?: string
  hiworksId?: string
  hiworksPassword?: string
}
export type JobHandoverResult = {
  created: number
  skipped: { jobId: string; reason: string }[]
  mails: { pmName: string; recipient: string; subject: string; sent: boolean; error?: string }[]
}
export const sendJobHandover = (projectId: string, input: JobHandoverInput) =>
  neotmsApi<JobHandoverResult>(`/api/v0/projects/${encodeURIComponent(projectId)}/handover`, { method: 'POST', body: input })

/** 인계 메일 미리보기 — 저장·발송 없음 (팀장님 2026-11-25). */
export const previewJobHandover = (projectId: string, input: JobHandoverInput) =>
  neotmsApi<{ subject: string; html: string; recipients: string[]; pmEmails: string[] }>(
    `/api/v0/projects/${encodeURIComponent(projectId)}/handover/preview`,
    { method: 'POST', body: input },
  )

export const answerHandover = (id: string, action: 'accept' | 'revision' | 'reject', reply: string | null) =>
  neotmsApi<{ status: number }>(`/api/v0/pm-sheet/handovers/${encodeURIComponent(id)}/answer`, {
    method: 'POST',
    body: { action, reply },
  })

export const readNotices = (ids: string[] | null) =>
  neotmsApi<{ read: number }>('/api/v0/me/notices/read', { method: 'POST', body: { ids } })

/* -------------------------------------------------------------------------- */
/* Hooks                                                                      */
/* -------------------------------------------------------------------------- */

export const pmKeys = {
  all: ['workspace', 'pm'] as const,
  sheet: (staffId: string | null) => ['workspace', 'pm', 'sheet', staffId ?? 'me'] as const,
  /** 영업 업무 워크시트 — 'workspace','pm' 아래라 pmKeys.all 로 함께 새로 읽힌다. */
  salesSheet: (staffId: string | null) => ['workspace', 'pm', 'sales', staffId ?? 'me'] as const,
  staff: ['workspace', 'pm', 'staff'] as const,
  handovers: (staffId: string | null) => ['workspace', 'pm', 'handovers', staffId ?? 'me'] as const,
  notices: ['workspace', 'pm', 'notices'] as const,
  project: (id: string) => ['workspace', 'pm', 'project', id] as const,
  suggestions: (jobId: string) => ['workspace', 'pm', 'suggest', jobId] as const,
  archive: (staffId: string | null, sheet: 'pm' | 'sales' = 'pm') => ['workspace', 'pm', 'archive', staffId ?? 'me', sheet] as const,
}

/** 내 개인 설정 문서들 (시트 없이). 시트 밖 화면(작업 등록의 언어 즐겨찾기)이 쓴다. */
export const fetchMyPmPrefs = (signal?: AbortSignal) => neotmsApi<PmPrefs>('/api/v0/pm-sheet/prefs', { signal })

const myPrefsKey = ['workspace', 'pm', 'myprefs'] as const

export function useMyPmPrefs() {
  return useQuery({ queryKey: myPrefsKey, queryFn: ({ signal }) => fetchMyPmPrefs(signal), staleTime: 60_000, retry: false })
}

/**
 * 언어 즐겨찾기 저장. `view` 문서를 통째로 쓰므로, 쓰기 직전에 최신 문서를 다시 읽어 다른 값
 * (시트의 틀 고정·빈 줄)을 지우지 않는다.
 */
export function useSaveLangFav() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (langFav: LangFav) => {
      const fresh = await fetchMyPmPrefs()
      await writePmPref(undefined, 'view', { ...(fresh.view ?? {}), langFav })
    },
    onMutate: (langFav) => {
      qc.setQueryData<PmPrefs>(myPrefsKey, (old) => ({ ...(old ?? {}), view: { ...(old?.view ?? {}), langFav } }))
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: pmKeys.all }),
  })
}

/** 카카오 '업무 생성' 창의 개인 설정 — 최신 `view` 를 다시 읽고 `kakao` 안에서 바꾼 값만 덮는다. */
export function useSaveKakaoPref() {
  const qc = useQueryClient()
  return useMutation({
    // 연달아 저장해도 서로 지우지 않게 차례로.
    scope: { id: 'kakao-pref' },
    mutationFn: async (patch: NonNullable<PmViewPref['kakao']>) => {
      const fresh = await fetchMyPmPrefs()
      await writePmPref(undefined, 'view', { ...(fresh.view ?? {}), kakao: { ...(fresh.view?.kakao ?? {}), ...patch } })
    },
    onMutate: (patch) => {
      qc.setQueryData<PmPrefs>(myPrefsKey, (old) => ({ ...(old ?? {}), view: { ...(old?.view ?? {}), kakao: { ...(old?.view?.kakao ?? {}), ...patch } } }))
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: pmKeys.all }),
  })
}

/** PO 창 시간 단추 저장 — 참조 메일 즐겨찾기와 같은 방식. */
export function useSavePoTimes() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (poTimes: string[]) => {
      const fresh = await fetchMyPmPrefs()
      await writePmPref(undefined, 'view', { ...(fresh.view ?? {}), poTimes })
    },
    onMutate: (poTimes) => {
      qc.setQueryData<PmPrefs>(myPrefsKey, (old) => ({ ...(old ?? {}), view: { ...(old?.view ?? {}), poTimes } }))
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: pmKeys.all }),
  })
}

/** 작업·프로젝트 창 시간 단추 저장 — PO 창과 같은 방식, 화면마다 다른 열쇠(팀장님 2026-12-17). */
export function useSaveViewTimes(key: 'jobTimes' | 'prjTimes') {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (times: string[]) => {
      const fresh = await fetchMyPmPrefs()
      await writePmPref(undefined, 'view', { ...(fresh.view ?? {}), [key]: times })
    },
    onMutate: (times) => {
      qc.setQueryData<PmPrefs>(myPrefsKey, (old) => ({ ...(old ?? {}), view: { ...(old?.view ?? {}), [key]: times } }))
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: pmKeys.all }),
  })
}

/** 자주쓰는 참조 메일 저장 — 언어 즐겨찾기와 같은 방식(최신 `view` 를 다시 읽고 그 안의 이 값만 바꾼다). */
export function useSaveCcFav() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ccFav: CcFavorite[]) => {
      const fresh = await fetchMyPmPrefs()
      await writePmPref(undefined, 'view', { ...(fresh.view ?? {}), ccFav })
    },
    onMutate: (ccFav) => {
      qc.setQueryData<PmPrefs>(myPrefsKey, (old) => ({ ...(old ?? {}), view: { ...(old?.view ?? {}), ccFav } }))
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: pmKeys.all }),
  })
}

/** 자주 쓰는 결재선 저장 — 참조 메일 즐겨찾기와 같은 방식(최신 `view` 를 다시 읽고 그 안의 이 값만 바꾼다). */
export function useSaveApprovalFav() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (approvalFav: ApprovalFavorite[]) => {
      const fresh = await fetchMyPmPrefs()
      await writePmPref(undefined, 'view', { ...(fresh.view ?? {}), approvalFav })
    },
    onMutate: (approvalFav) => {
      qc.setQueryData<PmPrefs>(myPrefsKey, (old) => ({ ...(old ?? {}), view: { ...(old?.view ?? {}), approvalFav } }))
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: pmKeys.all }),
  })
}

/** IMC 작업 창 토글 기억 저장 — 언어 즐겨찾기와 같은 방식, 바뀐 칸만 덮는다 (팀장님 2026-12-08). */
export function useSaveImcVat() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (patch: NonNullable<PmViewPref['imcVat']>) => {
      const fresh = await fetchMyPmPrefs()
      const view = fresh.view ?? {}
      await writePmPref(undefined, 'view', { ...view, imcVat: { ...(view.imcVat ?? {}), ...patch } })
    },
    onMutate: (patch) => {
      qc.setQueryData<PmPrefs>(myPrefsKey, (old) => ({
        ...(old ?? {}),
        view: { ...(old?.view ?? {}), imcVat: { ...(old?.view?.imcVat ?? {}), ...patch } },
      }))
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: myPrefsKey }),
  })
}

/** 타PM 시트 묶음 저장 — 언어 즐겨찾기와 같은 방식 (팀장님 2026-12-02). */
export function useSaveOtherPms(key: 'otherPms' | 'otherSales' | 'hiddenDaily' = 'otherPms') {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const fresh = await fetchMyPmPrefs()
      await writePmPref(undefined, 'view', { ...(fresh.view ?? {}), [key]: ids })
    },
    onMutate: (ids) => {
      qc.setQueryData<PmPrefs>(myPrefsKey, (old) => ({ ...(old ?? {}), view: { ...(old?.view ?? {}), [key]: ids } }))
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: myPrefsKey }),
  })
}

/** 셀 수정 기록 한 줄 (팀장님 2026-12-02, db/022). */
export type CellHistoryEntry = {
  changedAt: string
  changedBy: string | null
  changedByName: string | null
  oldValue: string | null
  newValue: string | null
  source: 'sheet' | 'job' | 'po'
}
export const fetchCellHistory = (jobId: string, colKeys: string[], signal?: AbortSignal) =>
  neotmsApi<CellHistoryEntry[]>(
    `/api/v0/pm-sheet/history?jobId=${encodeURIComponent(jobId)}&colKey=${encodeURIComponent(colKeys.join(','))}`,
    { signal },
  )
export function useCellHistory(jobId: string, colKeys: string[]) {
  return useQuery({
    queryKey: ['workspace', 'pm', 'history', jobId, colKeys.join(',')] as const,
    queryFn: ({ signal }) => fetchCellHistory(jobId, colKeys, signal),
    staleTime: 0,
  })
}

/** 시트 종류에 맞는 시트 읽기 (PM / 영업). */
export const fetchSheetOf = (mode: 'pm' | 'sales', staffId: string | null, signal?: AbortSignal) =>
  mode === 'sales' ? fetchSalesSheet(staffId, signal) : fetchPmSheet(staffId, signal)
export const sheetKeyOf = (mode: 'pm' | 'sales', staffId: string | null) =>
  mode === 'sales' ? pmKeys.salesSheet(staffId) : pmKeys.sheet(staffId)
export function useSheetOf(mode: 'pm' | 'sales', staffId: string | null) {
  return useQuery({
    queryKey: sheetKeyOf(mode, staffId),
    queryFn: ({ signal }) => fetchSheetOf(mode, staffId, signal),
    staleTime: 15_000,
    refetchInterval: 120_000,
  })
}

export function useSalesSheet(staffId: string | null) {
  return useQuery({
    queryKey: pmKeys.salesSheet(staffId),
    queryFn: ({ signal }) => fetchSalesSheet(staffId, signal),
    staleTime: 15_000,
    refetchInterval: 120_000,
  })
}

export function usePmSheet(staffId: string | null) {
  return useQuery({
    queryKey: pmKeys.sheet(staffId),
    queryFn: ({ signal }) => fetchPmSheet(staffId, signal),
    staleTime: 15_000,
    // 다른 사람이 프로젝트·작업 창에서 바꾼 값이 보이도록 2분마다 다시 읽는다 (팀장님 2026-11-25).
    refetchInterval: 120_000,
  })
}

export function usePmStaff(enabled = true, sheet: 'pm' | 'sales' = 'pm') {
  return useQuery({ queryKey: [...pmKeys.staff, sheet], queryFn: ({ signal }) => fetchPmStaff(signal, sheet), enabled })
}

export function usePendingHandovers(staffId: string | null) {
  return useQuery({
    queryKey: pmKeys.handovers(staffId),
    queryFn: ({ signal }) => fetchPendingHandovers(staffId, signal),
    refetchInterval: 60_000,
  })
}

/** 알림. 1분마다 다시 묻는다 — 브라우저 알림과 배지가 이것을 본다. */
export function useNotices(enabled = true) {
  return useQuery({
    queryKey: pmKeys.notices,
    queryFn: ({ signal }) => fetchNotices(signal),
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    enabled,
  })
}

export function useProjectHandovers(projectId: string) {
  return useQuery({
    queryKey: pmKeys.project(projectId),
    queryFn: ({ signal }) => fetchProjectHandovers(projectId, signal),
  })
}

export function useTranslatorSuggestions(jobId: string | null) {
  return useQuery({
    queryKey: pmKeys.suggestions(jobId ?? ''),
    queryFn: ({ signal }) => fetchTranslatorSuggestions(jobId ?? '', signal),
    enabled: !!jobId,
    staleTime: 60_000,
  })
}

export function useCreateHandovers() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ jobIds, message }: { jobIds: string[]; message: string | null }) =>
      createHandovers(jobIds, message),
    onSuccess: () => void qc.invalidateQueries({ queryKey: pmKeys.all }),
  })
}

export function useSendJobHandover() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ projectId, input }: { projectId: string; input: JobHandoverInput }) => sendJobHandover(projectId, input),
    // 인계는 작업 상태(대기→진행)와 인계 여부도 바꾼다 — 작업 목록까지 모두 새로.
    onSuccess: () => void qc.invalidateQueries(),
  })
}

export function useAnswerHandover() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, action, reply }: { id: string; action: 'accept' | 'revision' | 'reject'; reply: string | null }) =>
      answerHandover(id, action, reply),
    onSuccess: () => void qc.invalidateQueries({ queryKey: pmKeys.all }),
  })
}

export function useReadNotices() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[] | null) => readNotices(ids),
    onSuccess: () => void qc.invalidateQueries({ queryKey: pmKeys.notices }),
  })
}

/* -------------------------------------------------------------------------- */
/* 완료 업무 (db/016) · 발행 단가 (팀장님 2026-11-26)                            */
/* -------------------------------------------------------------------------- */

export interface PmArchiveCell {
  /** 옮길 때 보이던 글자. */
  t: string
  s?: PmStyle
}

export interface PmArchiveRow {
  id: string
  jobId: string | null
  handoverAt: string | null
  cells: Record<string, PmArchiveCell>
  rowStyle: PmStyle
  archivedAt: string
}

export interface PmArchiveItem {
  jobId: string | null
  handoverAt: string | null
  cells: Record<string, PmArchiveCell>
  rowStyle?: PmStyle
}

export const fetchPmArchive = (staffId: string | null, signal?: AbortSignal, sheet: 'pm' | 'sales' = 'pm') =>
  neotmsApi<PmArchiveRow[]>(`/api/v0/pm-sheet/archive${qs(staffId)}${sheet === 'sales' ? `${staffId ? '&' : '?'}sheet=sales` : ''}`, { signal })

export const archivePmRows = (staffId: string | undefined, items: PmArchiveItem[], alsoHide: string[], sheet: 'pm' | 'sales' = 'pm') =>
  neotmsApi<{ archived: number; ids: string[] }>('/api/v0/pm-sheet/archive', { method: 'POST', body: { staffId, items, alsoHide, sheet } })

/** [아카이빙] 실행 취소 (팀장님 2026-11-26) — 그때 만든 보관 행을 지우고 작업 행을 시트로 되돌린다. */
export const undoArchivePmRows = (staffId: string | undefined, ids: string[], jobIds: string[]) =>
  neotmsApi<{ removed: number; restored: number }>('/api/v0/pm-sheet/archive/undo', { method: 'POST', body: { staffId, ids, jobIds } })

export function usePmArchive(staffId: string | null, sheet: 'pm' | 'sales' = 'pm') {
  return useQuery({
    queryKey: pmKeys.archive(staffId, sheet),
    queryFn: ({ signal }) => fetchPmArchive(staffId, signal, sheet),
  })
}

/**
 * 새 발주에 넣을 단가 (없으면 null).
 *
 * 서버가 두 곳을 **이 순서로** 본다 — 번역가의 단가표(`translator_rate`, 약속한 값)가 먼저고,
 * 그 언어쌍의 줄이 없으면 같은 언어쌍·같은 작업 종류의 **가장 최근 발주** 단가다. 어디서 온
 * 값인지는 `source` 로 온다('rate' | 'po').
 *
 * `source` 가 없을 수도 있다 — 람다보다 화면이 먼저 올라간 경우다. 그래서 선택 항목이다.
 * 경로 이름이 `last-price` 로 남은 이유는 서버 쪽 `poPriceSuggestion` 주석에 있다.
 */
export const fetchPoPriceSuggestion = (q: { translatorId: string; slang?: string | null; elang?: string | null; workCode?: string | null }) => {
  const params = new URLSearchParams({ translatorId: q.translatorId })
  if (q.slang) params.set('slang', q.slang)
  if (q.elang) params.set('elang', q.elang)
  if (q.workCode) params.set('workCode', q.workCode)
  return neotmsApi<{ price: string; unit: string | null; coin: string | null; source?: 'rate' | 'po' } | null>(`/api/v0/pm-sheet/last-price?${params.toString()}`)
}
