import { freshKakaoItems } from '../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsPmKakao'
import { planKakaoAccept } from '../frontend/src/features/kakao/kakaoAccept'
import { buildKakaoGrid, expandKakaoRow, cellKeyOfHandover, fixKakaoEdits, HIDE_DONE_KEY, hourText, kakaoRowMenu, KAKAO_COLS, MONTH_KEY, mergeFolds, normalizeKakaoCols, planKakaoStatus, rowSig } from '../frontend/src/features/kakao/kakaoModel'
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
  it("인계 받기(take) — 내 이름이 1행에 적힌 언어 열의 '착수' 칸만 가져가고, 내 열이 아닌 착수 칸은 notMine 으로 막는다", () => {
    // 이수림(1)은 H(영어) 열 담당, 김재윤(2)은 L·Q 열 담당 — d1: H 착수, L 착수, Q 진행중
    const v = { ...values, 'd1:H': '착수' }
    const mine = expandKakaoRow({ values: v, rowId: 'd1', staff, today: '2026-12-20', take: { me: '2' } })
    expect(mine.items.map((i) => [i.to, i.key, i.values.lang])).toEqual([['2', 'd1|L', '한국어→인도네시아어']]) // Q 는 진행중이라 빠진다
    expect(mine.notMine).toEqual(['영어'])
    // 고른 칸(cols)만 본다 — H 만 골랐는데 내 열이 아니면 아무것도 안 가져간다.
    const onlyH = expandKakaoRow({ values: v, rowId: 'd1', staff, today: '2026-12-20', take: { me: '2', cols: ['H'] } })
    expect(onlyH.items).toEqual([])
    expect(onlyH.notMine).toEqual(['영어'])
    // 이미 인계한 건(내용 그대로)은 다시 안 가져간다.
    const sig = rowSig(v, 'd1')
    const again = expandKakaoRow({ values: v, rowId: 'd1', staff, today: '2026-12-20', take: { me: '2', cols: ['L'] }, handovers: { 'd1|L': { status: 'pending', toName: '김재윤', sig } } })
    expect(again.items).toEqual([])
    expect(again.already).toEqual(['인도네시아'])
  })
  it('줄 우클릭 메뉴 — 3행부터 인계 받기·번역완료 처리·납품완료 처리', () => {
    expect(kakaoRowMenu('d3', {}, 'H').map((m) => m.action)).toEqual(['create', 'take-mine', 'translated', 'delivered'])
    expect(kakaoRowMenu('d3', {}, '').map((m) => m.label)).toEqual(['업무 생성', '인계 받기', '번역완료 처리', '납품완료 처리'])
    // 업무 생성은 빈 줄 하나일 때만
    expect(kakaoRowMenu('d3', { 'd4:B': '01/02' }, 'H')[0]!.disabled).toBe(false)
    expect(kakaoRowMenu('d3', { 'd3:AB': '* 메모' }, 'H')[0]!.disabled).toBe(true)
    expect(kakaoRowMenu('d3', {}, 'H', ['d3', 'd4'])[0]!.disabled).toBe(true)
    expect(kakaoRowMenu('mon-2026-12', {}, 'H')).toEqual([])
    expect(kakaoRowMenu('h1', {}, 'H')).toEqual([])
    expect(kakaoRowMenu('h2', {}, 'H')).toEqual([])
  })
  it("번역완료 처리 — 내 언어 열의 '진행중' 칸만, 납품완료 처리 — 줄의 모든 언어 열 중 착수·진행중·번역완료만", () => {
    const v = { ...values, 'd1:H': '진행중', 'd1:I': '번역완료', 'd1:J': '컨펌', 'd1:K': '취소', 'd1:L': '진행중', 'd1:Q': '진행중', 'd1:R': '착수', 'd2:L': '진행중' }
    // 김재윤(2) = L·Q 담당 → 두 줄 중 d1 의 L·Q 만 (d2:L 은 줄을 안 골랐으니 안 바뀐다)
    expect(planKakaoStatus('translated', v, ['d1'], '2')).toEqual({ 'd1:L': '번역완료', 'd1:Q': '번역완료' })
    expect(planKakaoStatus('translated', v, ['d1', 'd2'], '2')).toEqual({ 'd1:L': '번역완료', 'd1:Q': '번역완료', 'd2:L': '번역완료' })
    // 이수림(1) = H 담당 — H 가 진행중이면 H 만
    expect(planKakaoStatus('translated', v, ['d1'], '1')).toEqual({ 'd1:H': '번역완료' })
    // 납품완료: 누구 열이든 착수·진행중·번역완료만 — 컨펌·취소·빈 칸은 그대로
    expect(planKakaoStatus('delivered', v, ['d1'], '2')).toEqual({ 'd1:H': '납품완료', 'd1:I': '납품완료', 'd1:L': '납품완료', 'd1:Q': '납품완료', 'd1:R': '납품완료' })
    expect(planKakaoStatus('delivered', v, ['h1'], '2')).toEqual({})
  })
  it('인계 열쇠 → 칸 열쇠', () => {
    expect(cellKeyOfHandover('d1|L')).toBe('d1:L')
  })
  it('reads hours', () => {
    expect([hourText('18'), hourText('9:30'), hourText('24'), hourText('오전')]).toEqual(['18:00', '09:30', '23:59', ''])
  })
})

describe('카카오 시트 칸', () => {
  it('A 열(인계 단추)은 없다 — 저장된 열 순서에 남아 있어도 뺀다', () => {
    expect(KAKAO_COLS).not.toContain('A')
    expect(normalizeKakaoCols(['A', 'C', 'B'])).not.toContain('A')
    expect(normalizeKakaoCols(['A', 'C', 'B']).slice(0, 2)).toEqual(['C', 'B'])
  })
  it('1행 B~E 를 합쳐 왼쪽에 단추 셋 (월별 라벨링·완료 업무 숨김·인계 받기)', () => {
    const rows = buildKakaoGrid({ mayEdit: true, values: {}, staff, handovers: {}, year: 2026 })
    const b = rows[0]!.cells.B!
    expect(b.colspan).toBe(4)
    expect(b.base?.align).toBe('left')
    expect(b.buttons?.map((x) => x.label)).toEqual(['월별 라벨링 표시', '완료 업무 숨김', '인계 받기'])
    expect(rows[0]!.cells.A).toBeUndefined()
  })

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
    const build = (x: Record<string, string>) => buildKakaoGrid({ mayEdit: true, values: x, staff, year: 2026, now: new Date('2026-12-23T03:00:00Z') }).map((r) => r.id)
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

describe('카카오 경로 복사·링크', () => {
  it('칸에 붙는다', () => {
    const rows = buildKakaoGrid({ mayEdit: true, staff, year: 2026, values: { 'd1:AC': 'Z:\\PM', 'd1:AD': 'https://a.agit.in/1', 'd1:AE': '없음' } })
    const d1 = rows.find((r) => r.id === 'd1')!
    expect(d1.cells.AC!.copy).toBe('Z:\\PM')
    expect(d1.cells.AD!.looseLink).toBe(true)
    expect(d1.cells.AE!.looseLink).toBe(true)
  })
})

describe('카카오 행 번호·월별 접기', () => {
  const now = new Date('2026-12-23T03:00:00Z')
  const day = (id: string, iso: string) => ({ [`${id}:B`]: `${iso.slice(5, 7)}/${iso.slice(8)}`, [`${id}:_dB`]: iso })
  const build = (values: Record<string, string>, folds?: Record<string, boolean>) => buildKakaoGrid({ mayEdit: true, values, staff, year: 2026, now, folds })
  const list = (rows: ReturnType<typeof build>, n: number) => rows.slice(2, 2 + n).map((r) => `${r.id}@${String(r.no)}`)

  it('숨긴 완료 줄의 번호는 건너뛴다', () => {
    const rows = build({ 'd1:E': 'a', 'd2:H': '납품완료', 'd3:E': 'c', [HIDE_DONE_KEY]: '1' })
    expect(list(rows, 3)).toEqual(['d1@3', 'd3@5', 'd4@6'])
  })
  it('지난 달은 접고 이번 달·앞으로의 달은 편다, 눌러서 바꾼다', () => {
    const v = { ...day('d1', '2026-11-02'), ...day('d2', '2026-12-01'), ...day('d3', '2027-01-05'), 'd4:E': '날짜 없음', [MONTH_KEY]: '1' }
    expect(list(build(v), 7)).toEqual(['mon-2026-11@3', 'mon-2026-12@5', 'd2@6', 'mon-2027-01@7', 'd3@8', 'mon-none@9', 'd4@10'])
    expect(list(build(v, { 'mon-2026-11': true, 'mon-2026-12': false }), 4)).toEqual(['mon-2026-11@3', 'd1@4', 'mon-2026-12@5', 'mon-2027-01@7'])
  })
  it('지난해는 반기로 접는다, 같은 날짜는 원래 순서, 월별에서는 지난 달의 완료 줄을 빼지 않는다', () => {
    const v = { ...day('d2', '2025-03-01'), ...day('d10', '2025-03-01'), ...day('d3', '2026-10-01'), 'd3:H': '납품완료', [MONTH_KEY]: '1', [HIDE_DONE_KEY]: '1' }
    expect(list(build(v), 3)).toEqual(['mon-2025-h1@3', 'mon-2026-10@7', 'd1@9'])
    const open = build(v, { 'mon-2025-h1': true })
    expect(list(open, 4)).toEqual(['mon-2025-h1@3', 'mon-2025-03@4', 'd2@5', 'd10@6'])
    expect(open.some((r) => r.id === 'mon-2026-10')).toBe(true)
    expect(open[2]!.cells.B!.text).toBe('2025년 상반기  ·  2건')
  })
  it('기본과 같아진 접기 상태는 지워 다음 달에 다시 접힌다', () => {
    const closed = mergeFolds({}, { 'mon-2026-12': false }, '2026-12')
    expect(closed).toEqual({ 'mon-2026-12': false })
    expect(mergeFolds(closed, { 'mon-2026-12': true }, '2026-12')).toEqual({})
    const v = { ...day('d1', '2026-12-01'), [MONTH_KEY]: '1' }
    const jan = buildKakaoGrid({ mayEdit: true, values: v, staff, year: 2027, now: new Date('2027-01-05T03:00:00Z'), folds: {} })
    expect(jan.some((r) => r.id === 'd1')).toBe(false)
  })
})

describe('월별 + 완료 숨김', () => {
  it('이번 달의 완료 줄만 숨긴다', () => {
    const values = { 'd1:B': '12/01', 'd1:_dB': '2026-12-01', 'd1:H': '납품완료', 'd2:B': '11/01', 'd2:_dB': '2026-11-01', 'd2:H': '납품완료', [MONTH_KEY]: '1', [HIDE_DONE_KEY]: '1' }
    const ids = buildKakaoGrid({ mayEdit: true, values, staff, year: 2026, now: new Date('2026-12-23T03:00:00Z'), folds: { 'mon-2026-11': true } }).map((r) => r.id)
    expect(ids).toContain('d2')
    expect(ids).not.toContain('d1')
  })
})

