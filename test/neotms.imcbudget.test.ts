/**
 * IMC 업무 워크시트의 총 예산 — 세부작업이 없으면 작업 매출액으로 본다 (팀장님 2026-12-31).
 *
 * 화면에서 본 증상: ETL 로 들여왔거나 LINGUISTICS 에서 IMC 로 바꾼 프로젝트는 job_subtasks 가 비어 있어
 * 총 예산 0 · 잔여 금액 −(쓴 돈) 으로 보였다 — 매출 2,200,000 짜리 프로젝트가 319,000 을 쓰고 초과 지출로
 * 빨갛게 나왔다(WPJ_000703).
 */
import { summary } from '../frontend/src/features/imcsheet/imcSheetCalc'
import type { ImcSheetJob, ImcSheetSubtask } from '../frontend/src/apis/imcSheet.types'

const sub = (face: string | null, faceVatIncl = false): ImcSheetSubtask => ({
  major: '홍보',
  minor: '언론보도',
  face,
  faceVatIncl,
  real: null,
  realVatIncl: false,
})

const job = (o: Partial<ImcSheetJob> = {}): ImcSheetJob => ({
  id: '1',
  jobCode: 'WJB_001529',
  jobName: '언론보도',
  subtasks: [],
  salesIncl: '2200000',
  salesSupply: '2000000',
  ...o,
})

/** 지출 한 줄 — SpendRow 중 summary 가 읽는 칸만. */
const spend = (amount: string) =>
  ({ key: 'po:1', jobId: '1', subtask: '', day: '', memo: '', amount, kind: 'none' }) as unknown as Parameters<
    typeof summary
  >[1][number]

describe('세부작업이 없는 IMC 프로젝트의 총 예산', () => {
  it('세부작업이 하나도 없으면 작업 매출액 합계(부·포)를 총 예산으로 쓴다', () => {
    const s = summary([job()], [spend('319000')])
    expect(s.budget).toBe(2_200_000_00n)
    expect(s.used).toBe(319_000_00n)
    expect(s.left).toBe(1_881_000_00n)
  })

  it('잔여 금액이 음수로 뒤집히지 않는다 — 예산을 안 잡았을 뿐 매출이 없는 게 아니다', () => {
    expect(summary([job()], [spend('319000')]).left).toBeGreaterThan(0n)
  })

  it('작업이 여럿이면 매출액을 모두 더한다', () => {
    const a = job({ id: '1', salesIncl: '2200000' })
    const b = job({ id: '2', salesIncl: '1100000' })
    expect(summary([a, b], []).budget).toBe(3_300_000_00n)
  })

  it('대분류·소분류만 적고 금액이 비면 아직 예산이 아니다 — 매출액으로 본다', () => {
    const j = job({ subtasks: [sub(null)] })
    expect(summary([j], []).budget).toBe(2_200_000_00n)
  })

  it('매출액이 없으면(외화 등으로 서버가 못 주면) 0 — 없는 돈을 만들지 않는다', () => {
    const j = job({ salesIncl: null })
    expect(summary([j], [spend('319000')]).budget).toBe(0n)
  })
})

describe('액면 예산을 적으면 적은 값이 총 예산이다', () => {
  it('한 줄이라도 적으면 바로 그 합으로 돌아간다 — 매출액으로 가지 않는다', () => {
    const j = job({ subtasks: [sub('500000'), sub(null)] })
    // 공급가로 적었으니 부·포 기준은 550,000.
    expect(summary([j], []).budget).toBe(550_000_00n)
  })

  it('0 원을 일부러 적은 줄도 적은 것으로 본다', () => {
    const j = job({ subtasks: [sub('0')] })
    expect(summary([j], []).budget).toBe(0n)
  })

  it('부가세 포함가로 적은 줄은 그대로 더한다', () => {
    const j = job({ subtasks: [sub('550000', true)] })
    expect(summary([j], []).budget).toBe(550_000_00n)
  })
})
