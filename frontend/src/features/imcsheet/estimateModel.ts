/**
 * IMC 산출내역서 (팀장님 2026-12-09) — 프로젝트 시트의 [산출내역서 생성] 으로 만드는 두 번째 시트.
 * 화면을 가져오지 않는다 — jest 가 그대로 시험한다 (상대 경로 import 만).
 *
 * 열: A·B 항목(대분류, 대분류마다 소계 행) / C 중분류(사람 입력, 열 보이기·숨기기) / D 소분류 /
 *     E 단가 · F 수량 · G 단위 · H 수량 · I 단위 (H·I 는 2차 수량, 열 보이기·숨기기) / J 금액(액면 예산 공급가) / K 비고
 * 금액 J 는 고정이고 J = E × F × H:
 *   - 단가(E)를 넣으면 수량(F) = J ÷ (E × H)
 *   - 수량(F)을 넣으면 단가(E) = J ÷ (F × H)
 *   - 2차 수량(H)을 넣으면 수량(F) = J ÷ (E × H) (단가가 비었으면 단가 = J ÷ (F × H))
 *   2차 수량 열을 숨기면 H 는 1 로 본다. 단가는 원 단위 반올림, 수량은 소수 둘째 자리까지.
 * 아래 합계: ① 소계 합계 · ② 일반관리비(①×5%) · ③ 이윤((①+②)×10%) · 합계(①+②+③) · ④ 부가세(10%) ·
 *   총계(부가세 포함) · 최종 총계(단위 절사, 기본 십만 원) · 소요예산(사람 입력).
 */
import type { ImcEstimate, ImcEstimateLine, ImcSheetJob } from '../../apis/imcSheet.types'
import { faceSupply } from '../imc/imc'

/** 오른쪽 위 회사 정보 — 고정 (팀장님 2026-12-09). */
export const ESTIMATE_COMPANY = {
  regNo: '150-81-01259',
  name: '㈜워드캣',
  ceo: '이장석',
  address: '서울특별시 금천구 디지털로 178, 에이동 5층 502, 503, 504호(가산동)',
} as const

export const ESTIMATE_DEFAULTS = { adminRate: '5', profitRate: '10', roundUnit: '100000', unit: '회', unit2: '식' } as const

/** 쉼표 없는 숫자 글 → 수. 비었거나 못 읽으면 null. */
export function estNum(text: string | null | undefined): number | null {
  const t = (text ?? '').replace(/[,\s원₩]/g, '')
  if (t === '' || !/^-?\d*\.?\d+$/.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** 수 → 저장 글 (소수 둘째 자리까지, 끝의 0 없음). */
export function estText(n: number, frac = 2): string {
  const f = 10 ** frac
  const r = Math.round(n * f) / f
  return String(Object.is(r, -0) ? 0 : r)
}

/** 세부작업 액면 예산(공급가, 센트) → 원 글. */
function faceWon(s: ImcSheetJob['subtasks'][number]): string {
  const c = faceSupply(s)
  if (c === null) return '0'
  // 센트 → 원 반올림
  const won = (c + (c >= 0n ? 50n : -50n)) / 100n
  return won.toString()
}

const isBlankSub = (s: ImcSheetJob['subtasks'][number]) => !s.major.trim() && !s.minor.trim() && !(s.face ?? '').trim()

/** 단가·수량 관계로 한 칸을 고친다. */
export function editLine(line: ImcEstimateLine, field: 'price' | 'qty' | 'qty2', text: string, showQty2: boolean): ImcEstimateLine {
  const next = { ...line, [field]: text }
  const amount = estNum(next.amount) ?? 0
  const q2 = showQty2 ? (estNum(next.qty2) ?? 0) : 1
  const price = estNum(next.price)
  const qty = estNum(next.qty)
  if (field === 'price') {
    if (price && q2) next.qty = estText(amount / (price * q2))
  } else if (field === 'qty') {
    if (qty && q2) next.price = estText(amount / (qty * q2), 0)
  } else if (price && q2) {
    next.qty = estText(amount / (price * q2))
  } else if (qty && q2) {
    next.price = estText(amount / (qty * q2), 0)
  }
  return next
}

/** 금액이 바뀌었을 때 — 사람이 넣은 수량(F·H)은 두고 단가를 다시 맞춘다. */
function refit(line: ImcEstimateLine, showQty2: boolean): ImcEstimateLine {
  const amount = estNum(line.amount) ?? 0
  const qty = estNum(line.qty)
  const q2 = showQty2 ? (estNum(line.qty2) ?? 0) : 1
  if (qty && q2) return { ...line, price: estText(amount / (qty * q2), 0) }
  return { ...line, price: estText(amount, 0), qty: '1' }
}

/**
 * 세부작업에서 산출내역서를 만든다. prev 가 있으면 같은 줄(작업·대분류·소분류·순번)의 사람 입력(중분류·단가·수량·단위·
 * 2차 수량·단위·비고)과 설정을 그대로 살리고, 금액이 바뀐 줄은 단가를 다시 맞춘다 (팀장님 2026-12-09 '입력값 살리고 새로고침').
 */
export function generateEstimate(jobs: readonly ImcSheetJob[], prev: ImcEstimate | null | undefined, today: string): ImcEstimate {
  const showQty2 = prev?.showQty2 ?? true
  const old = new Map((prev?.lines ?? []).map((l) => [l.key, l]))
  const seen = new Map<string, number>()
  const lines: ImcEstimateLine[] = []
  for (const j of jobs) {
    for (const s of j.subtasks) {
      if (isBlankSub(s)) continue
      const base = `${j.id}|${s.major.trim()}|${s.minor.trim()}`
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      const key = `${base}|${String(n)}`
      const amount = faceWon(s)
      const was = old.get(key)
      if (was) {
        const kept = { ...was, jobId: j.id, major: s.major.trim(), minor: s.minor.trim(), amount }
        lines.push(was.amount === amount ? kept : refit(kept, showQty2))
      } else {
        lines.push({
          key,
          jobId: j.id,
          major: s.major.trim(),
          minor: s.minor.trim(),
          mid: '',
          amount,
          price: amount,
          qty: '1',
          unit: ESTIMATE_DEFAULTS.unit,
          qty2: '1',
          unit2: ESTIMATE_DEFAULTS.unit2,
          note: '',
        })
      }
    }
  }
  return {
    issued: prev?.issued || today,
    showMid: prev?.showMid ?? true,
    showQty2,
    adminRate: prev?.adminRate || ESTIMATE_DEFAULTS.adminRate,
    profitRate: prev?.profitRate || ESTIMATE_DEFAULTS.profitRate,
    roundUnit: prev?.roundUnit || ESTIMATE_DEFAULTS.roundUnit,
    budget: prev?.budget ?? '',
    lines,
  }
}

export interface EstimateGroup {
  /** 화면에 보이는 대분류 이름 — 앞에 '1. ' 같은 번호. */
  label: string
  major: string
  lines: { line: ImcEstimateLine; index: number }[]
  subtotal: number
}

/** 대분류별 묶음 — 처음 나온 순서대로, 대분류마다 소계. */
export function estimateGroups(lines: readonly ImcEstimateLine[]): EstimateGroup[] {
  const map = new Map<string, EstimateGroup>()
  lines.forEach((line, index) => {
    const major = line.major || '(대분류 없음)'
    let g = map.get(major)
    if (!g) {
      g = { label: '', major, lines: [], subtotal: 0 }
      map.set(major, g)
    }
    g.lines.push({ line, index })
    g.subtotal += estNum(line.amount) ?? 0
  })
  const out = [...map.values()]
  out.forEach((g, i) => (g.label = `${String(i + 1)}. ${g.major}`))
  return out
}

const roundWon = (n: number) => Math.round(n)

export interface EstimateTotals {
  sub: number
  admin: number
  profit: number
  total: number
  vat: number
  grand: number
  final: number
}

export function estimateTotals(est: Pick<ImcEstimate, 'lines' | 'adminRate' | 'profitRate' | 'roundUnit'>): EstimateTotals {
  const sub = est.lines.reduce((a, l) => a + (estNum(l.amount) ?? 0), 0)
  const admin = roundWon((sub * (estNum(est.adminRate) ?? 0)) / 100)
  const profit = roundWon(((sub + admin) * (estNum(est.profitRate) ?? 0)) / 100)
  const total = sub + admin + profit
  const vat = roundWon(total * 0.1)
  const grand = total + vat
  const unit = estNum(est.roundUnit) ?? 0
  const final = unit > 0 ? Math.floor(grand / unit) * unit : grand
  return { sub, admin, profit, total, vat, grand, final }
}

/** 중분류 칸 합쳐 보이기 — 같은 대분류 안에서 바로 위 줄과 중분류가 같으면 true (빈 값은 합치지 않음). */
export function sameMidAsAbove(group: EstimateGroup, k: number): boolean {
  if (k === 0) return false
  const a = group.lines[k - 1]!.line.mid.trim()
  return a !== '' && a === group.lines[k]!.line.mid.trim()
}
