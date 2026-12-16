import { freshKakaoItems } from '../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsPmKakao'
import { planKakaoAccept } from '../frontend/src/features/kakao/kakaoAccept'
import { buildKakaoGrid, expandKakaoRow, fixKakaoEdits, HIDE_DONE_KEY, hourText, MONTH_KEY, rowSig } from '../frontend/src/features/kakao/kakaoModel'
import { labelSpans } from '../frontend/src/features/pmsheet/labels'
import { slotsOf } from '../frontend/src/features/pmsheet/freeRows'

const staff = [
  { id: '1', name: '이수림' },
  { id: '2', name: '김재윤' },
]
const values = {
  'h1:_pm_H': '1',
  'h1:_pm_L': '2',
  'h1:_pm_Q': '2',
  'd1:B': '12/16',
  'd1:_dB': '2026-12-16',
  'd1:D': '홍길동',
  'd1:E': '공지문',
  'd1:F': '한-',
  'd1:G': 'PRJ_1',
  'd1:H': '취소',
  'd1:L': '착수',
  'd1:Q': '진행중',
  'd1:X': '1500',
  'd1:AA': '18시',
  'd1:AB': '급함',
}

describe('카카오 공용시트 인계', () => {
  it('makes one row per status language for that column PM, 상동 from the second', () => {
    const r = expandKakaoRow({ values, rowId: 'd1', staff, today: '2026-12-20' })
    expect(r.items.map((i) => [i.to, i.values.lang, i.values.remark])).toEqual([
      ['2', '한국어→인도네시아어', '급함'],
      ['2', '한국어→러시아어', '상동'],
    ])
    expect(r.items[0]!.values).toMatchObject({ handoverAt: '2026-12-16', cusCodeName: '공지문', cusMgrName: '홍길동', trVolume: '1500', jobTime: '18:00', prjCode: 'PRJ_1', pmState: '인계 수령' })
  })
  it('uses 영어 as source, skips no-PM and already-sent, resends rejected or changed rows', () => {
    const v = { ...values, 'd1:F': '영', 'd1:I': '착수' }
    const sig = rowSig(v, 'd1')
    const handovers = { 'd1|L': { status: 'pending' as const, toName: '김재윤', sig }, 'd1|Q': { status: 'rejected' as const, toName: '김재윤', sig } }
    const r = expandKakaoRow({ values: v, rowId: 'd1', staff, handovers, today: '2026-12-20' })
    expect(r.items.map((i) => i.values.lang)).toEqual(['영어→러시아어'])
    expect(r.noPm).toEqual(['일본어'])
    expect(r.already).toEqual(['인도네시아'])
    const changed = expandKakaoRow({ values: { ...v, 'd1:E': '새 내용' }, rowId: 'd1', staff, handovers, today: '2026-12-20' })
    expect(changed.items).toHaveLength(2)
  })
  it('reads hours', () => {
    expect([hourText('18'), hourText('9:30'), hourText('24'), hourText('오전')]).toEqual(['18:00', '09:30', '23:59', ''])
  })
})

describe('카카오 시트 칸', () => {
  it('keeps the full date behind mm/dd and the PM id behind the name', () => {
    const r = fixKakaoEdits(
      [
        { rowId: 'd1', col: 'B', text: '2027-01-05' },
        { rowId: 'h1', col: 'H', text: '김재윤' },
        { rowId: 'd1', col: 'X', text: '1,500' },
      ],
      staff,
      2026,
    )
    expect(r.edits.map((e) => e.text)).toEqual(['01/05', '김재윤', '1500'])
    expect(r.keys).toEqual({ 'd1:_dB': '2027-01-05', 'h1:_pm_H': '2' })
  })
  it('groups by month only when labelling is on', () => {
    const v = { 'd1:B': '01/05', 'd1:_dB': '2027-01-05', 'd2:B': '12/16', 'd2:_dB': '2026-12-16' }
    const build = (x: Record<string, string>) => buildKakaoGrid({ mayEdit: true, values: x, staff, year: 2026 }).map((r) => r.id)
    expect(build(v).slice(0, 4)).toEqual(['h1', 'h2', 'd1', 'd2'])
    expect(build({ ...v, [MONTH_KEY]: '1' }).slice(0, 6)).toEqual(['h1', 'h2', 'mon-2026-12', 'd2', 'mon-2027-01', 'd1'])
  })
})

describe('카카오 완료 업무 숨김', () => {
  it('hides only rows whose every entered language is 납품완료, and brings them back', () => {
    const v = { 'd1:H': '납품완료', 'd1:I': '취소', 'd2:H': '납품완료', 'd2:I': '진행중', 'd3:E': '상태 없음', 'd4:H': '납품완료', 'd4:L': '납품완료' }
    const ids = (x: Record<string, string>) => buildKakaoGrid({ mayEdit: true, values: x, staff, year: 2026 }).map((r) => r.id).slice(2, 6)
    expect(ids({ ...v, [HIDE_DONE_KEY]: '1' })).toEqual(['d2', 'd3', 'd5', 'd6'])
    expect(ids(v)).toEqual(['d1', 'd2', 'd3', 'd4'])
  })
})

describe('카카오 인계 받기', () => {
  const jobs = [{ jobId: 'a', ordNo: 0, cusCodeName: '서울시청' }]
  const items = [{ lang: '한국어→러시아어' }, { lang: '한국어→인도네시아어' }]
  const spansOf = (p: ReturnType<typeof planKakaoAccept>) => labelSpans(slotsOf(p.jobPos, p.freeRows), p.freeRows, p.labels)
  it('creates the 카카오 label, then adds inside it', () => {
    const first = planKakaoAccept({ jobs, freeRows: [], labels: [], items, newLabelId: 'k1' })
    expect(spansOf(first)).toHaveLength(1)
    expect(spansOf(first)[0]!.members).toHaveLength(2)
    const again = planKakaoAccept({ jobs, freeRows: first.freeRows, labels: first.labels, items: [{ lang: '영어→일본어' }], newLabelId: 'k2' })
    expect(again.labels).toHaveLength(1)
    expect(spansOf(again)[0]!.members).toHaveLength(3)
    expect(again.positions).toEqual([spansOf(again)[0]!.endIdx - 1])
  })
})

describe('카카오 인계 서버', () => {
  it('never re-opens an accepted or pending entry', () => {
    const items = ['a|H', 'b|H', 'c|H', 'd|H'].map((key) => ({ key, sig: 's' }))
    const existing = { 'a|H': { sig: 's', status: 'accepted' }, 'b|H': { sig: 's', status: 'rejected' }, 'c|H': { sig: 'old', status: 'pending' } }
    expect(freshKakaoItems(items, existing).map((i) => i.key)).toEqual(['b|H', 'c|H', 'd|H'])
  })
})
