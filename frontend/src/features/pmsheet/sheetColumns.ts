/**
 * PM 업무 시트의 기본 열 — 기획서 예시 시트("TMS 운영 PM 업무시트")의 열 구성 그대로.
 *
 * 한 행 = 작업(JOB) 하나. 번역가와 감수자가 한 줄에 같이 있다: 번역 PO 는 작업의 첫 '감수가 아닌'
 * PO, 감수 PO 는 첫 '감수' PO 다(서버 `NeotmsPmSheet.dbops` 머리말).
 *
 * `source` 는 이 칸을 고치면 **무엇이 바뀌는지**:
 *   * `readonly` — 못 고친다. 프로젝트·고객 값과 코드값. 그건 프로젝트 화면의 일이다.
 *   * `job`      — 작업이 바뀐다 (PATCH /jobs/:id) — TMS 연동.
 *   * `tr`/`rv`  — 번역/감수 PO 가 바뀐다 (PATCH /purchase-orders/:id) — TMS 연동.
 *   * `row`      — 이 시트의 행 값 (진행 상태, 업무, 비고, 백업, 경로). 진행 상태는 프로젝트
 *                  진행상태를 함께 바꾼다(서버가 계산).
 *   * `project`  — 프로젝트가 바뀐다 (PATCH /projects/:id) — 영업 업무 워크시트의 프로젝트명·담당자·정산.
 *   * `custom`   — 사용자가 만든 가제 열.
 *
 * 영업 업무 워크시트(팀장님 2026-12-03)는 `SALES_COLUMNS` 를 쓴다 — 같은 화면, 다른 열.
 */
import type { PmColumnsPref, PmStyle } from '@/apis/pmsheet.api'
import { DEFAULT_COLUMN_STYLES } from './columnDefaults'

export type SheetKind = 'text' | 'date' | 'hour' | 'number' | 'dropdown' | 'combo' | 'picker' | 'link' | 'flag'
export type SheetSource = 'readonly' | 'job' | 'tr' | 'rv' | 'row' | 'project' | 'custom'
/** 시트 종류 — PM 업무 워크시트 / 영업 업무 워크시트. */
export type SheetMode = 'pm' | 'sales'

export interface SheetColumnSpec {
  key: string
  label: string
  width: number
  kind: SheetKind
  source: SheetSource
  /** 날짜 칸과 짝인 시간 칸이 보는 날짜 열 (당시/과시 판정). */
  pairDate?: string
  /** 기본 조건부 서식(오늘·지난 날짜/시각)을 받는 칸. 기획서: 날짜·시간 '입력란'. */
  defaultCf?: 'date' | 'hour'
  hint?: string
}

export const TASK_OPTIONS = ['번역', '대조감수', '교정교열', 'LQA', 'LSO']

// PM 시트 기본 열 폭 = 팀장님(kjy) 시트에 저장된 폭 (2026-12-29). 개인이 저장한 폭은 그대로 이긴다.
export const FIXED_COLUMNS: readonly SheetColumnSpec[] = [
  { key: 'rowNo', label: '행ID', width: 40, kind: 'text', source: 'readonly' },
  { key: 'handoverAt', label: '인계일', width: 57, kind: 'date', source: 'readonly', hint: '인계 받은 날 (인계 시트에서 "인계 받기"를 누른 날)' },
  { key: 'cusCodeName', label: '업체명', width: 140, kind: 'text', source: 'readonly' },
  { key: 'cusMgrName', label: '업체 담당', width: 61, kind: 'text', source: 'readonly' },
  { key: 'prjMgrName', label: '영업 담당', width: 61, kind: 'text', source: 'readonly' },
  { key: 'lang', label: '번역어', width: 91, kind: 'text', source: 'readonly', hint: '출발어→도착어 (작업 화면에서 바꿉니다)' },
  { key: 'task', label: '업무', width: 49, kind: 'combo', source: 'row', hint: '누르면 작업 종류 목록(프로젝트 작업에도 반영) · 더블클릭은 직접 입력(시트에만)' },
  { key: 'translator', label: '번역가', width: 106, kind: 'picker', source: 'tr', hint: '더블클릭: 번역가 찾기(목록에 없는 이름도 됨) · 발행/보기/변경' },
  { key: 'trVolume', label: '원본 분량', width: 88, kind: 'number', source: 'tr' },
  { key: 'trPo', label: 'T·PO', width: 49, kind: 'text', source: 'tr', hint: '번역 PO — PO 를 발행하면 "발행", 타 발행 처리하면 "-" 로 바뀝니다(발행하면 고친 글자는 덮어씀)' },
  { key: 'trEday', label: '번역본 도착일', width: 61, kind: 'date', source: 'tr', defaultCf: 'date' },
  { key: 'trTime', label: 'T·시간', width: 52, kind: 'hour', source: 'tr', pairDate: 'trEday', defaultCf: 'hour' },
  { key: 'reviewer', label: '감수자', width: 106, kind: 'picker', source: 'rv', hint: '더블클릭: 감수자 찾기(목록에 없는 이름도 됨) · 발행/보기/변경' },
  { key: 'rvVolume', label: '감수 분량', width: 88, kind: 'number', source: 'rv' },
  { key: 'rvPo', label: 'E·PO', width: 49, kind: 'text', source: 'rv', hint: '감수 PO — PO 를 발행하면 "발행", 타 발행 처리하면 "-" 로 바뀝니다(발행하면 고친 글자는 덮어씀)' },
  { key: 'rvEday', label: '감수본 도착일', width: 75, kind: 'date', source: 'rv', defaultCf: 'date' },
  { key: 'rvTime', label: 'E·시간', width: 52, kind: 'hour', source: 'rv', pairDate: 'rvEday', defaultCf: 'hour' },
  { key: 'jobEday', label: '납품일', width: 61, kind: 'date', source: 'job', defaultCf: 'date' },
  { key: 'jobTime', label: 'D·시간', width: 52, kind: 'hour', source: 'job', pairDate: 'jobEday', defaultCf: 'hour' },
  { key: 'pmState', label: '진행 상태', width: 72, kind: 'dropdown', source: 'row' },
  { key: 'remark', label: '비고', width: 180, kind: 'text', source: 'row' },
  { key: 'backup', label: '백업', width: 55, kind: 'text', source: 'row' },
  { key: 'prjCode', label: 'PRCODE', width: 72, kind: 'link', source: 'readonly', hint: '누르면 프로젝트 화면이 열립니다' },
  { key: 'path', label: '경로', width: 180, kind: 'text', source: 'row' },
]

/**
 * 영업 업무 워크시트의 기본 열 (팀장님 2026-12-03). 한 행 = 작업 하나, 내가 영업담당자인 프로젝트의 작업.
 * 2026-12-04: 진행 상태(작업 진행상태)·착수일·납품일·운영PM·물량·단가·할인액을 시트에서 고친다 — 작업·프로젝트에 저장.
 *   금액은 물량 × 단가 − 할인액으로 다시 계산된다(직접 고치지 않음). 외화·부가세 포함 단가·비언어 작업의 금액은 작업 창에서.
 *   운영PM 을 바꾸면 프로젝트의 총괄PM 이 바뀌고, 새 PM 이 인계 확인(수락)을 한다 — 프로젝트 창에서 PM 을 바꾸는 것과 같다.
 *   정산 칸은 청구·정산 줄을 보여 주기만 한다 — 누르면 프로젝트 창의 [청구·정산] 탭.
 */
export const SALES_COLUMNS: readonly SheetColumnSpec[] = [
  { key: 'rowNo', label: '행ID', width: 56, kind: 'text', source: 'readonly' },
  { key: 'jobGroup', label: '작업 그룹', width: 64, kind: 'text', source: 'readonly', hint: '작업 그룹 코드' },
  { key: 'prjCode', label: 'PRCODE', width: 112, kind: 'link', source: 'readonly', hint: '누르면 프로젝트 화면이 열립니다' },
  { key: 'jobState', label: '진행 상태', width: 84, kind: 'dropdown', source: 'job', hint: '작업 진행상태 (작업에 저장) — 한 번 누르면 목록' },
  { key: 'jobSday', label: '착수일', width: 104, kind: 'date', source: 'job', hint: '작업 시작일 (작업에 저장)' },
  { key: 'jobEday', label: '납품일', width: 104, kind: 'date', source: 'job', defaultCf: 'date', hint: '작업 납품일 (작업에 저장)' },
  { key: 'prjPmName', label: '운영PM', width: 84, kind: 'dropdown', source: 'project', hint: '프로젝트 총괄PM — 바꾸면 새 PM 이 인계 확인(수락)을 합니다' },
  { key: 'cusCodeName', label: '업체명', width: 140, kind: 'text', source: 'readonly' },
  { key: 'prjName', label: '프로젝트명', width: 200, kind: 'text', source: 'project', hint: '프로젝트에 저장 — 같은 프로젝트의 행이 함께 바뀝니다' },
  { key: 'salesCusMgr', label: '담당자', width: 96, kind: 'text', source: 'project', hint: '업체 담당자 (프로젝트에 저장)' },
  { key: 'cusMgrEmail', label: 'Email', width: 170, kind: 'text', source: 'readonly', hint: '고객사 담당자 정보 (고객사 화면에서 고칩니다)' },
  { key: 'cusMgrTel', label: '연락처', width: 120, kind: 'text', source: 'readonly', hint: '고객사 담당자 정보 (고객사 화면에서 고칩니다)' },
  { key: 'salesVolume', label: '물량', width: 84, kind: 'number', source: 'job', hint: '작업에 저장 — 금액이 다시 계산됩니다 (외화·부가세 포함 단가 작업은 작업 창에서)' },
  { key: 'salesPrice', label: '단가', width: 84, kind: 'number', source: 'job', hint: '작업에 저장 — 금액이 다시 계산됩니다 (외화·부가세 포함 단가 작업은 작업 창에서)' },
  { key: 'salesDis', label: '할인액', width: 84, kind: 'number', source: 'job', hint: '작업에 저장 — 금액이 다시 계산됩니다 (외화·부가세 포함 단가 작업은 작업 창에서)' },
  { key: 'salesSum', label: '금액', width: 100, kind: 'number', source: 'readonly', hint: '공급가액 = 물량 × 단가 − 할인액 (자동 계산)' },
  { key: 'bill', label: '청구', width: 150, kind: 'text', source: 'readonly', hint: '청구상태 (자동) — 오른쪽 [청구] 로 경영지원부에 청구 요청' },
  { key: 'settle', label: '정산', width: 120, kind: 'text', source: 'readonly', hint: '정산상태 (자동) — [선] 은 선결제 장부, 칸을 누르면 프로젝트 창의 [청구·정산] 탭이 열립니다' },
  { key: 'salesRemark', label: '비고', width: 180, kind: 'text', source: 'row' },
]

/** 시트 종류의 기본 열. */
export const fixedColumnsOf = (mode: SheetMode = 'pm'): readonly SheetColumnSpec[] => (mode === 'sales' ? SALES_COLUMNS : FIXED_COLUMNS)


/** 행 값(`fields`)에 저장되는 기본 열. */
export const ROW_FIELD_KEYS = new Set(['task', 'remark', 'backup', 'path', 'salesRemark'])

/**
 * 고칠 수 없는 열에 덧붙이는 글 (팀장님 2026-11-26). 원래 글자는 그대로 두고, 시트에만 남는 덧붙임
 * (파란 글씨)을 칸 값(`pm_sheet_cell.value`, 열 키 그대로)에 둔다. 프로젝트에는 쓰지 않고, 정렬·필터는
 * 원래 글자로만 한다.
 */
export const APPEND_KEYS = new Set(['cusCodeName', 'cusMgrName', 'prjMgrName', 'lang'])
/** 저장 중인 덧붙임을 담는 `overrides` 키의 열 이름 — 원래 값의 키와 섞이지 않게. */
export const appendKey = (key: string) => `${key}+`

export const CUSTOM_PREFIX = 'c:'
export const isCustomKey = (key: string) => key.startsWith(CUSTOM_PREFIX)

export interface SheetColumn {
  key: string
  label: string
  width: number
  spec: SheetColumnSpec
  style: PmStyle
}

export const CUSTOM_WIDTH = 140

/**
 * 코드의 기본 열 + 사용자 설정(순서·너비·열 꾸밈·가제 열·숨긴 열)을 합친다.
 * 설정에 없는 기본 열은 코드 순서대로 뒤에 붙는다 — 새 기본 열이 남의 시트 맨 앞에 끼어들지 않게.
 */
export function buildColumns(pref: PmColumnsPref | undefined, mode: SheetMode = 'pm'): SheetColumn[] {
  const custom = (pref?.custom ?? []).map(
    (c): SheetColumnSpec =>
      c.format === 'date'
        ? { key: `${CUSTOM_PREFIX}${c.id}`, label: c.label, width: CUSTOM_WIDTH, kind: 'date', source: 'custom', defaultCf: 'date' }
        : { key: `${CUSTOM_PREFIX}${c.id}`, label: c.label, width: CUSTOM_WIDTH, kind: 'text', source: 'custom' },
  )
  const all = [...fixedColumnsOf(mode), ...custom]
  const byKey = new Map(all.map((s) => [s.key, s]))
  const hidden = new Set(pref?.hidden ?? [])
  const order: string[] = []
  for (const key of pref?.order ?? []) if (byKey.has(key) && !order.includes(key)) order.push(key)
  for (const s of all) if (!order.includes(s.key)) order.push(s.key)
  return order
    .filter((key) => !hidden.has(key))
    .map((key) => {
      const spec = byKey.get(key)!
      return {
        key,
        label: pref?.labels?.[key]?.trim() || spec.label,
        width: pref?.widths?.[key] ?? spec.width,
        spec,
        style: { ...(DEFAULT_COLUMN_STYLES[key] ?? {}), ...(pref?.styles?.[key] ?? {}) },
      }
    })
}

/** 칸 → 행 → 열 순서로 꾸밈을 합친다. 가장 좁은 것이 이긴다, 속성마다 따로. */
export function mergeStyle(...layers: (PmStyle | null | undefined)[]): PmStyle {
  const out: PmStyle = {}
  for (const layer of layers) {
    if (!layer) continue
    for (const [k, v] of Object.entries(layer) as [keyof PmStyle, unknown][]) {
      if (v !== null && v !== undefined && out[k] === undefined) (out as Record<string, unknown>)[k] = v
    }
  }
  return out
}
