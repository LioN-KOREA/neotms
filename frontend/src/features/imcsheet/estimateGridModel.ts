/**
 * IMC 산출내역서 시트의 칸 배치 (팀장님 2026-12-09 — "시트를 만들어 달라면 시트를"). 화면을 가져오지 않는다 — jest 가 시험한다.
 *
 * 프로젝트 시트와 같은 ReactGrid·도구모음·서식·실행취소·수식을 쓰도록 GridRowModel 로 만든다 (ImcGrid 가 그린다).
 * 예시 엑셀과 같은 배치:
 *
 *   1  ○ 발행일 : 날짜(달력)                          등록번호 : 150-81-01259
 *   2  ○ 고객사 : …                                    상 호 : ㈜워드캣
 *   3  ○ 행사명 : 프로젝트명                           대표자 : 이장석
 *   4  ○ 금 액 : ₩…     (VAT 포함)                     주소 :
 *   5                                         서울특별시 금천구 …(오른쪽 맞춤)
 *   6  (빈 줄)
 *   7  항목 | 내용(담당업무) | 산출내역(단가·수량·단위·수량·단위) | 금액(원) | 비고
 *   8       |               | 단가 | 수량 | 단위 | 수량 | 단위      |          |
 *   …  대분류(묶음 마지막 줄에 이름) · 중분류 · 소분류 · 단가 · 수량 · 단위 · (2차 수량 · 단위) · 금액 · 비고, 대분류마다 소계
 *      ① 소계 합계 / ② 일반관리비 / ③ 이윤 / 합계 / ④ 부가세 / 총계 / 최종 총계(단위 절사) / 소요예산
 *      빈 줄 12개, 오른쪽 빈 열 L·M·N — 모두 자유 입력(글·숫자·'=' 수식)
 *
 * 열 id 는 늘 A~N 그대로(서식 열쇠가 따라감), 중분류(C)·2차 수량(H·I) 열을 빼면 그 열만 빠진다.
 * 행 id·서식 행 열쇠는 'e:' 로 시작한다 — 프로젝트 시트 서식과 섞이지 않는다.
 */
import type { ImcEstimate } from '../../apis/imcSheet.types'
import type { PmStyle } from '../../apis/pmsheet.types'
import { ESTIMATE_COMPANY, estNum, estimateGroups, estimateTotals, sameMidAsAbove } from './estimateModel'
import { applyFreeValuesAndFormulas, formatThousands, makeEmpty, spanBetween, type GridCellModel, type GridRowModel } from './imcGridModel'

export const EST_PREFIX = 'e:'
export const EST_DEFAULT_WIDTH: Record<string, number> = { A: 70, B: 150, C: 110, D: 250, E: 105, F: 70, G: 55, H: 70, I: 55, J: 120, K: 130, L: 90, M: 90, N: 90 }
export const ROUND_UNITS: [string, string][] = [
  ['1', '원'],
  ['1000', '천 원'],
  ['10000', '만 원'],
  ['100000', '십만 원'],
  ['1000000', '백만 원'],
]
export const roundUnitLabel = (v: string) => ROUND_UNITS.find(([k]) => k === v)?.[1] ?? `${formatThousands(v)} 원`
/** '십만 원' · '100000' · '십만' → '100000'. 못 읽으면 null. */
export function readRoundUnit(text: string): string | null {
  const t = text.replace(/\s/g, '').replace(/원$/, '')
  const hit = ROUND_UNITS.find(([k, l]) => k === t.replace(/,/g, '') || l.replace(/\s/g, '').replace(/원$/, '') === t)
  return hit ? hit[0] : null
}
const BLANK_ROWS = 12
const WEEK = ['일', '월', '화', '수', '목', '금', '토']

export function estDayText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso || '-'
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return `${m[1]!}년 ${String(Number(m[2]))}월 ${String(Number(m[3]))}일(${WEEK[d.getDay()]!})`
}

export function estimateCols(est: Pick<ImcEstimate, 'showMid' | 'showQty2'>): string[] {
  return ['A', 'B', ...(est.showMid ? ['C'] : []), 'D', 'E', 'F', 'G', ...(est.showQty2 ? ['H', 'I'] : []), 'J', 'K', 'L', 'M', 'N']
}

export interface EstimateGridInput {
  est: ImcEstimate
  title: string
  customer: string
  /** 금액 = 작업 매출 합계(부가세 포함) — 쉼표 붙은 글. */
  salesText: string
  mayEdit: boolean
  freeValues?: Readonly<Record<string, string | undefined>>
  now?: Date
}

const BOX: PmStyle = { border: 'thin', borderSides: 'tblr', borderColor: '#000000' }
const HEAD: PmStyle = { ...BOX, bg: '#DCE9F7', bold: true, align: 'center', valign: 'middle' }
const SUB: PmStyle = { ...BOX, bg: '#EFEFEF', bold: true }
const SUM_A: PmStyle = { ...BOX, bg: '#DCE9F7', bold: true }
const SUM_B: PmStyle = { ...BOX, bold: true }
const SUM_C: PmStyle = { ...BOX, bg: '#0B5394', fg: '#FFFFFF', bold: true }
const won = (n: number) => formatThousands(String(Math.round(n)))
const numText = (t: string) => (estNum(t) === null ? t : formatThousands(t))

export function buildEstimateGrid(input: EstimateGridInput): { cols: string[]; rows: GridRowModel[] } {
  const { est, mayEdit } = input
  const cols = estimateCols(est)
  const rows: GridRowModel[] = []
  const empty = () => makeEmpty(cols, mayEdit)
  const fixed = (text: string, base: PmStyle = {}, extra: Partial<GridCellModel> = {}): GridCellModel => ({ text, editable: false, base, ...extra })
  const edit = (est: GridCellModel['est'], text: string, raw: string, base: PmStyle = {}, extra: Partial<GridCellModel> = {}): GridCellModel => ({
    text,
    raw,
    editable: mayEdit,
    base,
    est,
    ...extra,
  })
  const push = (id: string, cells: Record<string, GridCellModel>, extra: Partial<GridRowModel> = {}) =>
    rows.push({ id: `${EST_PREFIX}${id}`, kind: 'est', fmtRow: `${EST_PREFIX}${id}`, cells, ...extra })

  /** 오른쪽 회사 정보의 이름 칸 = J 앞 두 열을 합친 칸 (한 열은 좁아 '등록번호 :' 가 잘렸다 — 2026-12-09 점검). */
  const rightLabel = cols[cols.indexOf('J') - 2]!
  const RIGHT_LABEL_SPAN = 2
  const leftVal = spanBetween(cols, 'B', rightLabel) - 1
  const bold: PmStyle = { bold: true }

  // 1~5행 머리
  const head = (no: number, label: string, value: GridCellModel, rLabel: string, rValue: string) => {
    const c = empty()
    c.A = fixed(label, bold)
    c.B = { ...value, colspan: leftVal }
    c[rightLabel] = fixed(rLabel, { bold: true, align: 'right' }, { colspan: RIGHT_LABEL_SPAN })
    c.J = fixed(rValue, bold, { colspan: 2 })
    push(`h${String(no)}`, c)
  }
  head(1, '○ 발행일 :', edit('issued', estDayText(est.issued), est.issued, bold), '등록번호 :', ESTIMATE_COMPANY.regNo)
  head(2, '○ 고객사 :', fixed(input.customer || '-', bold), '상 호 :', ESTIMATE_COMPANY.name)
  head(3, '○ 행사명 :', fixed(input.title || '-', bold), '대표자 :', ESTIMATE_COMPANY.ceo)
  {
    const c = empty()
    const amountSpan = est.showMid ? 2 : 1
    c.A = fixed('○ 금 액 :', bold)
    c.B = fixed(`₩${input.salesText || '0'}`, bold, { colspan: amountSpan })
    c.D = fixed('(VAT 포함)', bold)
    c[rightLabel] = fixed('주소 :', { bold: true, align: 'right' }, { colspan: RIGHT_LABEL_SPAN })
    push('h4', c)
  }
  {
    const c = empty()
    c.E = fixed(ESTIMATE_COMPANY.address, { bold: true, align: 'right' }, { colspan: spanBetween(cols, 'E', 'K') })
    push('h5', c)
  }
  push('h6', empty())

  // 7·8행 표 머리 — 세로로 합친 칸은 사이 선을 덮고 글은 아래 줄에 (예시 엑셀처럼)
  const itemSpan = 2
  const contentSpan = est.showMid ? 2 : 1
  const contentCol = est.showMid ? 'C' : 'D'
  const calcSpan = spanBetween(cols, 'E', est.showQty2 ? 'I' : 'G')
  {
    const c = empty()
    c.A = fixed('', HEAD, { colspan: itemSpan, joinBottom: true })
    c[contentCol] = fixed('', HEAD, { colspan: contentSpan, joinBottom: true })
    c.E = fixed('산출내역', HEAD, { colspan: calcSpan })
    c.J = fixed('', HEAD, { joinBottom: true })
    c.K = fixed('', HEAD, { joinBottom: true })
    push('t1', c)
  }
  {
    const c = empty()
    c.A = fixed('항목', HEAD, { colspan: itemSpan, joinTop: true })
    c[contentCol] = fixed('내용(담당업무)', HEAD, { colspan: contentSpan, joinTop: true })
    c.E = fixed('단가', HEAD)
    c.F = fixed('수량', HEAD)
    c.G = fixed('단위', HEAD)
    if (est.showQty2) {
      c.H = fixed('수량', HEAD)
      c.I = fixed('단위', HEAD)
    }
    c.J = fixed('금액(원)', HEAD, { joinTop: true })
    c.K = fixed('비고', HEAD, { joinTop: true })
    push('t2', c)
  }

  // 줄 · 소계
  const labelSpan = spanBetween(cols, 'A', est.showQty2 ? 'I' : 'G')
  for (const g of estimateGroups(est.lines)) {
    g.lines.forEach(({ line, index }, k) => {
      const first = k === 0
      const last = k === g.lines.length - 1
      const c = empty()
      c.A = fixed(last ? g.label : '', { ...BOX, bold: true, align: 'center', valign: 'middle' }, { colspan: itemSpan, joinTop: !first, joinBottom: !last })
      if (est.showMid) {
        const up = sameMidAsAbove(g, k)
        const down = !last && sameMidAsAbove(g, k + 1)
        c.C = edit('mid', up ? '' : line.mid, line.mid, { ...BOX, bold: true, align: 'center' }, { joinTop: up, joinBottom: down })
      }
      c.D = fixed(line.minor || '-', BOX)
      c.E = edit('price', numText(line.price), line.price, { ...BOX, align: 'right' })
      c.F = edit('qty', numText(line.qty), line.qty, { ...BOX, align: 'center' })
      c.G = edit('unit', line.unit, line.unit, { ...BOX, align: 'center' })
      if (est.showQty2) {
        c.H = edit('qty2', numText(line.qty2), line.qty2, { ...BOX, align: 'center' })
        c.I = edit('unit2', line.unit2, line.unit2, { ...BOX, align: 'center' })
      }
      c.J = fixed(won(estNum(line.amount) ?? 0), { ...BOX, align: 'right' })
      c.K = edit('note', line.note, line.note, BOX)
      push(`l:${line.key}`, c, { estIndex: index })
    })
    const c = empty()
    c.A = fixed('소계', { ...SUB, align: 'center' }, { colspan: labelSpan })
    c.J = fixed(won(g.subtotal), { ...SUB, align: 'right' })
    c.K = fixed('', SUB)
    push(`s:${g.major}`, c)
  }

  // 아래 합계 — 비율·절사 단위는 그 이름 칸을 고친다 (두 번 누르면 숫자만)
  const t = estimateTotals(est)
  const sumRow = (id: string, cell: GridCellModel, value: number, style: PmStyle) => {
    const c = empty()
    c.A = { ...cell, base: { ...style, align: 'center' }, colspan: labelSpan }
    c.J = fixed(won(value), { ...style, align: 'right' })
    c.K = fixed('', style)
    push(id, c)
  }
  sumRow('m1', fixed('① 소계 합계'), t.sub, SUM_A)
  sumRow('m2', edit('adminRate', `② 일반관리비(①×${est.adminRate}%)`, est.adminRate), t.admin, SUM_B)
  sumRow('m3', edit('profitRate', `③ 이윤((①+②)×${est.profitRate}%)`, est.profitRate), t.profit, SUM_B)
  sumRow('m4', fixed('합계(①+②+③)'), t.total, SUM_A)
  sumRow('m5', fixed('④ 부가세(10%)'), t.vat, SUM_B)
  sumRow('m6', fixed('총계(부가세 포함)'), t.grand, SUM_C)
  sumRow('m7', edit('roundUnit', `최종 총계(${roundUnitLabel(est.roundUnit)} 단위 절사)`, roundUnitLabel(est.roundUnit)), t.final, SUM_C)
  {
    const c = empty()
    c.J = fixed('소요예산', { bold: true, align: 'right', size: 13 })
    c.K = edit('budget', numText(est.budget), est.budget, { bold: true, align: 'right', size: 13, border: 'thin', borderSides: 'b', borderColor: '#000000' })
    push('m8', c)
  }
  if (est.lines.length === 0) {
    const c = empty()
    c.A = fixed('세부작업이 없습니다 — 작업 창에서 세부작업을 넣고 [⟳ 세부작업 다시 가져오기] 를 누르세요.', { fg: '#888888' }, { colspan: spanBetween(cols, 'A', 'K') })
    push('none', c)
  }
  for (let i = 0; i < BLANK_ROWS; i++) push(`b${String(i)}`, empty())

  applyFreeValuesAndFormulas(rows, cols, input.freeValues, input.now ?? new Date())
  return { cols, rows }
}
