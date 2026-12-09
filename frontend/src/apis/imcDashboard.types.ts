/** 대시보드(IMC) 응답 모양 (팀장님 2026-12-09) — 화면 없는 모델·jest 가 쓰도록 API 와 따로. */
import type { ImcSheetFormat } from './imcSheet.types'

export interface ImcDashProject {
  id: string
  prjCode: string
  prjName: string | null
  prjState: string | null
  customer: string | null
  sday: string | null
  eday: string | null
  pmName: string | null
  /** 총괄PM staff id — 기관명을 누르면 그 사람의 IMC 시트에서 이 프로젝트. */
  pmId: string | null
  memberNames: string[]
  touched: string | null
  salesSupply: string
  salesVat: string
  costSupply: string
  costIncl: string
  issuedSupply: string
  done: boolean
}
export interface ImcDashMember {
  id: string
  name: string | null
  position: string | null
}
export interface ImcDashView {
  team: string
  teams: string[]
  year: number
  years: number[]
  mayEdit: boolean
  projects: ImcDashProject[]
  members: ImcDashMember[]
  format: ImcSheetFormat
  updatedAt: string | null
  updatedByName: string | null
}
