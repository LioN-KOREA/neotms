/** 대시보드(MICE) 모양 (팀장님 2026-12-14) — 서버 `imcsheet/NeotmsMiceDashboard.ts` 와 짝. 화면 코드 없이 jest 가 쓴다. */
import type { ImcSheetFormat } from './imcSheet.types'

export const MICE_DASH_BASE = '/api/v0/mice-dashboard'

export interface MiceDashPeriod {
  start: string
  end: string
}
export interface MiceDashContact {
  dept: string | null
  name: string | null
  position: string | null
  phone: string | null
  email: string | null
}
export interface MiceDashProject {
  id: string
  prjCode: string
  prjName: string | null
  customer: string | null
  pmName: string | null
  extraPmNames: string[]
  pmId: string | null
  extraPmIds: string[]
  /** 작업(보류·취소 제외)이 딱 1건이면 그 번호 — 계약금액을 여기서 고칠 수 있다. */
  soleJobId: string | null
  sday: string | null
  eday: string | null
  periods: MiceDashPeriod[]
  path: string | null
  contact: MiceDashContact | null
  salesSupply: string
  salesVat: string
  costSupply: string
  costIncl: string
  issuedSupply: string
}
export interface MiceDashView {
  team: string
  year: number
  years: number[]
  mayEdit: boolean
  projects: MiceDashProject[]
  format: ImcSheetFormat
  updatedAt: string | null
  updatedByName: string | null
}

