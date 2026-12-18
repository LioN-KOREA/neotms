/**
 * 템플릿 프로젝트 타입 (팀장님 2026-12-18, db/055) — 서버 `projecttemplates/NeotmsProjectTemplate.ts` 와 짝.
 * 브라우저 코드를 불러오지 않는 순수 타입 파일이다: 시험(jest)과 루트 타입 검사가 `templateRun.ts` 를 따라 들어오기 때문.
 */

/** PO 한 줄. unit 이 null 이면 '단어', price 가 null 이면 '기본 조회'(번역가 단가표), 숫자 글자면 그 값(고정). */
export interface TemplatePoLine {
  translator: string
  work: string
  unit: string | null
  price: string | null
}

export type TemplateGroup = 'weekly' | 'extra'

export interface ProjectTemplate {
  id: string
  key: string
  label: string
  group: TemplateGroup
  ordNo: number
  /** {ymd}=yymmdd, {ym}=yymm */
  nameFmt: string
  customerName: string
  coinCode: string
  cusMgrName: string | null
  fieldName: string | null
  taskType: string
  srcLang: string
  tgtLang: string
  /** 세부작업(작업) 단가 — Facebook 0.055. null 이면 고정가격(0). */
  jobUnitPrice: string | null
  leadPmName: string | null
  salesName: string | null
  poLines: TemplatePoLine[]
  active: boolean
}

export type ProjectTemplateInput = Omit<ProjectTemplate, 'id' | 'key' | 'ordNo'> & { ordNo?: number }
