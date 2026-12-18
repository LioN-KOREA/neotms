import { useMemo, useState, type CSSProperties, type FormEvent } from 'react'
import { useReportSummary } from '@/apis/queries/neotms.query'
import { fetchReportSummary } from '@/apis/neotms.api'
import type { ReportGroupBy, ReportQuery } from '@/apis/neotms.types'
import { PeriodButtons } from '@/features/payment/PeriodButtons'
import { periodRange, REPORT_PERIOD_UNITS } from '@/features/payment/settlementView'
import { downloadXlsx } from '@/shared/utils/downloadXlsx'
import { Amount } from '@/shared/ui/Amount'
import { ErrorNotice, InfoNotice, TableState } from '@/shared/ui/Feedback'
import { ShareBar } from '@/shared/ui/ShareBar'
import { formatDateTime, todayKst } from '@/shared/utils/format'
import { cssPercent, decimalPercent, formatMoney, isNegative } from '@/shared/utils/money'
import { barHeight, buildScale } from './reportScale'
import ui from '@/shared/ui/ui.module.css'
import { ReportCustomerInput, type ReportCustomer } from './ReportCustomerInput'
import { DateField } from '@/shared/ui/DateField'
import css from './ReportsView.module.css'

/**
 * 구 TMS 리포트처럼 (팀장님 2026-12-17, 대표님 지시): 위 탭에 보는 기준(기간별매출·법인별·고객별·번역가별·PM별·사업분야별)
 * — 일·월·년 묶음은 기간별매출에서만 '묶는 단위' (2026-12-18). 날짜 범위(달력 아이콘 DateField), 그래프와 표. 표 열 = 매출 · 청구 · 정산 · 지출 · 집행 · 수익 · 수익률.
 * 기간은 작업의 납품일 하나로 모두 묶는다 — 청구·정산은 프로젝트 금액을 작업 매출 몫으로 나눠 붙인 값
 * (서버 NeotmsReport.dbops.ts PFIN_CTE). 번역가별은 PO 단위라 지출·집행만 낸다.
 */
type ReportView = 'period' | 'corp' | 'customer' | 'translator' | 'pm' | 'category'
/** 기간별매출에서 묶는 단위 (팀장님 2026-12-18 — 위 탭은 보기 기준이 되고, 일·월·년은 여기로). */
type ReportTab = 'day' | 'month' | 'year'
const REPORT_VIEWS: readonly { key: ReportView; label: string }[] = [
  { key: 'period', label: '기간별매출' },
  { key: 'corp', label: '법인별' },
  { key: 'customer', label: '고객별' },
  { key: 'translator', label: '번역가별' },
  { key: 'pm', label: 'PM별' },
  { key: 'category', label: '사업분야별' },
]
const REPORT_TABS: readonly { key: ReportTab; label: string }[] = [
  { key: 'day', label: '일별' },
  { key: 'month', label: '월별' },
  { key: 'year', label: '년별' },
]
const groupByOf = (view: ReportView, tab: ReportTab): ReportGroupBy =>
  view === 'period' ? (tab === 'day' ? 'date' : tab === 'month' ? 'month' : 'year') : view
/** 번역가별은 지출·집행만 — 나머지 칸은 '-'. */
const NO_REVENUE = (view: ReportView) => view === 'translator'

/**
 * 집계 리포트.
 *
 * ## 숫자는 조회를 누른 그 순간의 숫자다
 *
 * 서버가 `job`·`purchase_order` 를 요청마다 직접 집계한다. 밤에 한 번 돌려 둔 집계표를 읽는
 * 구조였던 적이 있었는데, 그러면 오늘 납품한 건이 리포트에 없다 — 지금 쓰는 TMS 는 당일 작업을
 * 보여 주므로, 그 구조로 넘어가는 것은 최적화가 아니라 **기능 후퇴**였다. 자세한 사정은
 * db/004_rollup.sql 과 NeotmsReport.dbops.ts 의 머리 주석에 있다.
 *
 * 그래서 이 화면에는 "언제 기준 데이터인가" 라는 질문이 없다. 아래 `조회 시각` 은 데이터의
 * 기준일이 아니라 **이 숫자를 뽑은 시각**이고, 두 번 조회하면 두 값이 달라질 수 있다 — 그
 * 사이에 누군가 작업을 등록했다면 그게 맞는 동작이다.
 *
 * ## 화면을 열었다고 조회하지 않는다
 *
 * 이 시스템에서 가장 비싼 쿼리다. 기본 기간으로 자동 조회하면, 사용자가 원하는 기간을 고르는
 * 동안 쓸 일 없는 집계가 이미 한 번 돌아간다. DB 는 용량이 고정된 소형 인스턴스이고 부하에
 * 따라 늘어나지 않으므로, 그 한 번은 같은 순간 목록을 보는 다른 사람의 응답 시간으로 간다.
 * 그래서 `enabled` 를 '조회' 버튼이 통제한다.
 *
 * 기간을 바꾸면 조회 상태가 풀린다. 그러지 않으면 화면에는 새 기간이, 표에는 옛 기간의 숫자가
 * 남는다 — 금액이 틀린 리포트는 없는 리포트보다 나쁘다.
 *
 * ## `truncated` 를 무시하지 않는다
 *
 * 서버가 줄 목록을 자르면 **표와 그래프는 부분이고 합계는 전체다.** 합계를 별도의 무제한
 * 쿼리로 구하기 때문이다(NeotmsReportManager 의 runReport). 둘의 범위가 다르다는 사실을
 * 말하지 않으면, 줄들을 더해 보는 사람이 발견하는 것은 "리포트의 숫자가 안 맞는다" 이고 그
 * 순간 맞는 숫자까지 같이 버려진다. 그래서 경고를 표 위에 띄우고 합계 라벨에도 표시한다.
 *
 * 표시 개수를 사용자가 고르게 된 뒤로 이 상태는 예외가 아니라 **보통**이다 — 고객사가 30곳을
 * 넘는 기간이면 기본값으로 조회해도 잘린다.
 *
 * ## 비율은 계산하되, 0 으로 나누지는 않는다
 *
 * 매출이 0 인 기간(견적만 있는 달)이 실제로 있고, 그때 비율은 0으로 나누는 값이다. 0% 로
 * 적으면 거짓이고 '-' 로 적으면 계산 오류로 읽히므로, 그 경우에는 **막대를 그리지 않고** 왜
 * 못 그리는지 한 줄로 적는다. 비율 계산은 `decimalPercent` 가 BigInt 로 한다 — 이 화면에서
 * `Number()` 를 쓰는 곳은 한 군데도 없다(money.ts 맨 위 주석).
 *
 * ## 숫자 상자 대신 비중 막대
 *
 * 매출·원가·마진·행수를 큰 숫자 네 개로 세워 두면, 읽는 사람이 가장 먼저 알고 싶은 것(마진이
 * 수주액의 몇 %인가)을 머리로 나눗셈해서 구해야 한다. 그래서 상자 네 개를 치우고 **수익/원가
 * 비중 막대 한 개 + 총수주금액 한 줄**로 바꿨다. 정확한 세 금액은 표 바닥의 합계 줄에 그대로
 * 있으므로 잃는 정보는 없다.
 *
 * ## 그래프가 먼저, 비중 막대가 그다음
 *
 * 둘은 같은 숫자를 다르게 자른 그림이고, **범위가 다르다**. 그래프는 줄 하나하나(고객사별)이고
 * 비중 막대는 기간 전체의 합계다. 합계를 위에 두면 읽는 순서가 '전체 → 부분' 이 되는데, 이
 * 화면을 여는 사람의 질문은 거의 항상 "어디가 컸나" 이지 "전부 얼마인가" 가 아니다. 그래서
 * 그래프를 먼저 세우고, 그 아래에서 "그래서 다 합치면 이만큼이고 그중 수익이 이만큼" 으로
 * 닫는다.
 *
 * 두 그림이 **같은 네 색**을 쓰는 것이 이 배치의 전제다(ui.module.css 의 색 주석). 위에서
 * 초록이던 수익이 아래에서 남색이면, 읽는 사람은 두 그림이 서로 다른 것을 잰다고 생각한다.
 *
 * ## 한 줄에 막대 세 개
 *
 * 가로 막대 하나를 수익/원가로 쪼개 그리던 때가 있었는데, 그 그림에는 **크기가 없었다** —
 * 매출 1억에 수익 10%인 고객사와 매출 100만에 수익 10%인 고객사가 같은 모양이고 길이만
 * 달랐다. 지금은 매출·원가·수익을 나란히 세운다. 회색 원가 막대가 매출 막대에 거의 닿은
 * 줄이 "크지만 남지 않는 거래" 이고, 그건 쪼갠 막대 하나로는 볼 수 없던 사실이다.
 *
 * 세로축 눈금 금액은 데이터에 없는 값이다(5,000,000원이라는 줄은 어느 고객사의 매출도 아니다).
 * 그 둥근 수를 만들어 내는 계산이 reportScale.ts 에 있고, 거기서도 `Number` 를 쓰지 않는다.
 */

/** 기본 기간은 올해 (구 TMS 사업분야별 '년별' 처럼). */
const DEFAULT_RANGE = periodRange('year', todayKst())

/**
 * 막대 그래프에 세울 줄 수. 서버의 `REPORT_TOP_N_MAX` 가 30 이므로 그 위는 둘 수 없다.
 *
 * 기본값이 **상한인 30** 인 것이 중요하다. 10 으로 두면 화면을 처음 연 사람이 보는 그래프가
 * 이미 잘린 그래프이고, 잘렸다는 사실은 경고를 읽어야 알 수 있다 — 기본값이 데이터를 숨기는
 * 설정은 리포트에서 가장 하기 싫은 선택이다. 게다가 기본 기간이 30일이므로, '일자별' 로 보면
 * 30 이 곧 "기간 전체" 다. 사용자는 거기서 **좁혀 간다**.
 *
 * 자유 입력(`type="number"`)이 아니라 드롭다운인 이유는 서버가 1~30 만 받기 때문이다. 숫자를
 * 직접 치게 하면 50 을 넣고 '조회' 를 눌러 400 을 받는 길이 열리는데, 그 400 의 메시지는
 * 사용자가 고를 수 있었던 값이 무엇인지 말해 주지 못한다.
 */
const LINE_LIMITS = ['5', '10', '15', '20', '30'] as const

/**
 * 그래프의 세 계열. **막대와 범례가 이 목록 하나를 같이 읽는다.**
 *
 * 둘을 따로 적어 두면 색이 거짓말을 할 수 있다 — 막대의 순서나 색을 고치고 범례를 안 고치면
 * 아무 오류 없이 "원가가 제일 큰 고객사" 가 "매출이 제일 큰 고객사" 로 읽힌다. 그래프에서
 * 범례가 틀리는 것은 숫자가 틀리는 것과 같다.
 *
 * 순서가 매출 → 원가 → 수익인 것은 표의 열 순서와 같기 때문이다. 그래프에서 두 번째 막대를
 * 보고 표로 눈을 옮기면 두 번째 열이 그 숫자다.
 */
const SERIES_ALL = {
  revenue: { key: 'revenue', label: '매출', tone: ui.chartColRevenue },
  billed: { key: 'billed', label: '청구', tone: css.colBilled },
  settled: { key: 'settled', label: '정산', tone: css.colSettled },
  cost: { key: 'cost', label: '지출', tone: ui.chartColCost },
  executed: { key: 'executed', label: '집행', tone: css.colExecuted },
  margin: { key: 'margin', label: '수익', tone: ui.chartColMargin },
} as const

/** 그래프 종류 (팀장님 2026-12-18) — 표와 합계 카드는 그대로, 그래프에 그릴 계열만 바뀐다. */
const CHART_KINDS = [
  { key: 'rcm', label: '매출·지출·수익', series: [SERIES_ALL.revenue, SERIES_ALL.cost, SERIES_ALL.margin] },
  { key: 'se', label: '정산·집행', series: [SERIES_ALL.settled, SERIES_ALL.executed] },
  { key: 'rbs', label: '매출·청구·정산', series: [SERIES_ALL.revenue, SERIES_ALL.billed, SERIES_ALL.settled] },
  { key: 'ce', label: '지출·집행', series: [SERIES_ALL.cost, SERIES_ALL.executed] },
] as const
type ChartKind = (typeof CHART_KINDS)[number]['key']

/** 합계 카드 항목 설명 (팀장님 2026-12-18). */
const STAT_HELP: Record<string, string> = {
  매출: '프로젝트 시작일이 기간 안에 드는 작업의 금액 합계입니다. 견적·취소 프로젝트와 취소된 작업은 뺍니다.',
  청구: '매출 중 세금계산서·나라빌로 청구한 금액입니다. 선결제된 금액은 포함하지 않으며, 다만 선결제 소진액만 청구된 걸로 봅니다.',
  정산: '청구한 금액 중 실제로 입금 처리된 금액입니다. 선결제된 금액은 포함하지 않으며, 다만 선결제 소진액만 정산된 걸로 봅니다.',
  지출: '매출을 위해 발주한 PO 금액의 합계입니다. 승인 여부와 관계없이 잡힙니다.',
  집행: '지출 중 실제로 나간 금액입니다. IMC·MICE는 PO 전부, 번역은 승인 후 정산완료된 PO만 셉니다.',
  수익: '매출에서 지출을 뺀 금액입니다. 마이너스면 손실이고, 수익률은 수익을 매출로 나눈 값입니다.',
}

export function ReportsView() {
  const [draft, setDraft] = useState({
    from: DEFAULT_RANGE.from,
    to: DEFAULT_RANGE.to,
    view: 'period' as ReportView,
    tab: 'month' as ReportTab,
    limit: '30',
  })
  /** 기간별매출의 고객사 검색 — 글자와, 그 글자가 정확히 맞은 고객사. */
  const [custText, setCustText] = useState('')
  const [cust, setCust] = useState<ReportCustomer | null>(null)
  const [custInvalid, setCustInvalid] = useState(false)
  const [chartKind, setChartKind] = useState<ChartKind>('rcm')
  const kind = CHART_KINDS.find((k) => k.key === chartKind) ?? CHART_KINDS[0]
  const groupBy = groupByOf(draft.view, draft.tab)

  /** '조회' 를 눌러 확정된 조건. 이 값만 쿼리에 들어간다. */
  const [query, setQuery] = useState<ReportQuery | null>(() => ({
    from: draft.from,
    to: draft.to,
    groupBy: groupByOf(draft.view, draft.tab),
    limit: draft.limit,
  }))

  const summaryQuery = useReportSummary(
    query ?? { from: draft.from, to: draft.to, groupBy, limit: draft.limit },
    !!query,
  )


  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!draft.from || !draft.to) return
    if (draft.view === 'period' && custText.trim() && !cust) {
      setCustInvalid(true)
      return
    }
    setQuery({
      from: draft.from,
      to: draft.to,
      groupBy,
      limit: draft.limit,
      ...(draft.view === 'period' && cust ? { customerId: cust.id } : {}),
    })
  }

  /** 기간별매출의 묶는 단위(일·월·년). */
  const pickTab = (tab: ReportTab) => {
    setDraft((prev) => ({ ...prev, tab }))
    setQuery({ from: draft.from, to: draft.to, groupBy: groupByOf(draft.view, tab), limit: draft.limit, ...(draft.view === 'period' && cust ? { customerId: cust.id } : {}) })
  }
  /** 탭을 누르면 지금 날짜 범위로 바로 조회한다 (팀장님 2026-12-18). 처음 열 때도 올해 기준으로 바로 나온다. */
  const pickView = (view: ReportView) => {
    setDraft((prev) => ({ ...prev, view }))
    setQuery({ from: draft.from, to: draft.to, groupBy: groupByOf(view, draft.tab), limit: draft.limit, ...(view === 'period' && cust ? { customerId: cust.id } : {}) })
  }
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<unknown>(null)

  /** 조건을 고치면 이전 결과를 가리킨 상태를 버린다. 위 주석 참고. */
  const change = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) => {
    setQuery(null)
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  const result = summaryQuery.data
  const viewLabel = REPORT_VIEWS.find((v) => v.key === draft.view)?.label ?? '집계'
  const groupLabel = viewLabel
  const noRevenue = NO_REVENUE(draft.view)
  const marginRate = (m: string, r: string) => {
    const p = decimalPercent(m, r, 0)
    return p === null ? '-' : `${p}%`
  }

  /** 엑셀 — 잘린 결과가 전체처럼 쓰이지 않게 줄 수 제한 없이(서버 상한까지) 다시 읽어 만든다. */
  const exportXlsx = async () => {
    if (!query) return
    setExporting(true)
    setExportError(null)
    try {
      const full = await fetchReportSummary({ ...query, limit: undefined })
      const head = [viewLabel.replace(/별$/, ''), '매출', '청구', '정산', '지출', '집행', '수익', '수익률']
      const n = (v: string) => Number(v)
      const rows = full.lines.map((l) =>
        noRevenue
          ? [l.label || '(미지정)', '-', '-', '-', n(l.cost), n(l.executed), '-', '-']
          : [l.label || '(미지정)', n(l.revenue), n(l.billed), n(l.settled), n(l.cost), n(l.executed), n(l.margin), marginRate(l.margin, l.revenue)],
      )
      const t = full.totals
      const total = noRevenue
        ? [{ v: '합계', bold: true }, '-', '-', '-', n(t.cost), n(t.executed), '-', '-']
        : [{ v: '합계', bold: true }, n(t.revenue), n(t.billed), n(t.settled), n(t.cost), n(t.executed), n(t.margin), marginRate(t.margin, t.revenue)]
      downloadXlsx(`리포트_${viewLabel}_${query.from}~${query.to}`, {
        name: viewLabel,
        widths: [28, 16, 16, 16, 16, 16, 16, 10],
        rows: [
          [{ v: `${viewLabel} (${query.from} ~ ${query.to}, 작업 납품일 기준)`, bold: true }],
          head.map((h) => ({ v: h, bold: true })),
          ...rows,
          total,
          ...(full.truncated ? [['※ 줄이 많아 일부만 담았습니다. 합계는 기간 전체입니다.']] : []),
        ],
      })
    } catch (e) {
      setExportError(e)
    } finally {
      setExporting(false)
    }
  }

  /*
   * 세로 막대 그래프.
   *
   * 축은 **세 계열 전부**를 보고 만든다. 매출만 보고 상한을 잡으면 안 되는 이유는 원가가
   * 매출을 넘긴 줄 때문이다 — 그 줄의 회색 막대가 축 위로 삐져나가 잘리면, 이 그래프가
   * 알려 줄 수 있는 가장 중요한 사실이 바로 그 잘린 부분에 들어 있다.
   *
   * `buildScale` 이 null 이면 그릴 것이 없다(전부 0원이거나 금액이 아예 없다). 그때 축을
   * 억지로 만들면 상한이 10원인 그래프에 0원짜리 막대가 깔리고, 그 그림은 "데이터가 없다" 가
   * 아니라 "전부 0원이다" 로 읽힌다.
   */
  const chart = useMemo(() => {
    const lines = result?.lines
    if (!lines || lines.length === 0) return null

    const scale = buildScale(lines.flatMap((line) => kind.series.map((series) => line[series.key])))
    if (!scale) return null

    const columns = lines.map((line) => ({
      line,
      bars: kind.series.map((series) => {
        const value = line[series.key]
        return {
          series,
          value,
          height: barHeight(value, scale),
          /** 0 선 아래로 자라는 막대. 수익이 음수인 줄뿐이다. */
          down: isNegative(value),
        }
      }),
    }))

    /*
     * 손실 막대가 하나라도 있을 때만 범례에 '손실' 을 더한다.
     *
     * 항상 띄워 두면 빨간 막대가 없는 날에도 찾게 되고, 빼 두면 빨간 막대가 나온 날에 그 색이
     * 무슨 뜻인지 화면 어디에도 없다. 범례는 **지금 화면에 있는 색**을 설명하는 것이다.
     */
    return { scale, columns }
  }, [result, kind])

  return (
    <div className={css.shell}>
      <div className={`${ui.page} ${css.main}`}>


      <div className={ui.card}>
        <div className={css.tabs} role="tablist" aria-label="보기 기준">
          {REPORT_VIEWS.map((v) => (
            <button key={v.key} type="button" role="tab" aria-selected={draft.view === v.key} className={`${css.tab} ${draft.view === v.key ? css.tabOn : ''}`} onClick={() => pickView(v.key)}>
              {v.label}
            </button>
          ))}
        </div>

        <form className={`${ui.filterBar} ${css.bar}`} onSubmit={onSubmit}>
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="rf-from">
              날짜 범위
            </label>
            <div className={css.rangeBox}>
            <div className={css.range}>
              <DateField id="rf-from" label="시작일" noLabel noButtons yearNav value={draft.from} onChange={(v) => change('from', v)} />
              <span aria-hidden="true">~</span>
              <DateField id="rf-to" label="종료일" noLabel noButtons yearNav value={draft.to} onChange={(v) => change('to', v)} />
            </div>
              <PeriodButtons
                wide
                units={REPORT_PERIOD_UNITS}
                from={draft.from}
                to={draft.to}
                today={todayKst()}
                onPick={(r) => {
                  setQuery(null)
                  setDraft((prev) => ({ ...prev, from: r.from, to: r.to }))
                }}
              />
            </div>
          </div>

          {draft.view === 'period' ? (
            <div className={ui.filterField}>
              <span className={ui.label}>묶는 단위</span>
              <span className={ui.jobTabs} role="group" aria-label="묶는 단위">
                {REPORT_TABS.map((tb) => (
                  <button key={tb.key} type="button" className={`${ui.jobTab} ${draft.tab === tb.key ? ui.jobTabOn : ''}`} aria-pressed={draft.tab === tb.key} onClick={() => pickTab(tb.key)}>
                    {tb.label}
                  </button>
                ))}
              </span>
            </div>
          ) : null}

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="rf-limit">
              표시 개수
            </label>
            <select id="rf-limit" className={ui.select} value={draft.limit} onChange={(e) => change('limit', e.target.value)}>
              {LINE_LIMITS.map((n) => (
                <option key={n} value={n}>
                  {n}개
                </option>
              ))}
            </select>
          </div>

          <span className={css.vbar} aria-hidden="true" />

          <div className={ui.filterField}>
            <span className={ui.label}>그래프 종류</span>
            <span className={ui.jobTabs} role="group" aria-label="그래프 종류">
              {CHART_KINDS.map((k) => (
                <button key={k.key} type="button" className={`${ui.jobTab} ${chartKind === k.key ? ui.jobTabOn : ''}`} aria-pressed={chartKind === k.key} onClick={() => setChartKind(k.key)}>
                  {k.label}
                </button>
              ))}
            </span>
          </div>

          {draft.view === 'period' ? (
            <>
              <span className={css.vbar} aria-hidden="true" />
              <div className={ui.filterField}>
                <label className={ui.label} htmlFor="rf-customer">
                  고객별 조회
                </label>
                <div className={css.custRow}>
                  <ReportCustomerInput
                    text={custText}
                    invalid={custInvalid}
                    onTextChange={(t) => {
                      setCustText(t)
                      setCustInvalid(false)
                      setQuery(null)
                    }}
                    onResolve={setCust}
                  />
                  <button
                    type="button"
                    className={`${ui.btn} ${ui.btnGhost}`}
                    disabled={!custText}
                    onClick={() => {
                      setCustText('')
                      setCust(null)
                      setCustInvalid(false)
                      setQuery(null)
                    }}
                  >
                    비우기
                  </button>
                  <span className={css.custHelp}>고객사 란을 비우고 조회하면 다시 회사 전체 기준으로 그래프를 보여줍니다.</span>
                </div>
                {custInvalid ? <span className={css.custMsg}>목록의 고객사 이름을 골라 주세요 (Tab 으로 추천 완성).</span> : null}
              </div>
            </>
          ) : null}

          <div className={ui.spacer} />

          <button type="button" className={ui.btn} disabled={!query || exporting} onClick={() => void exportXlsx()} title="조회한 결과를 엑셀로 받습니다 (줄 수 제한 없이)">
            {exporting ? '만드는 중…' : '엑셀'}
          </button>
          <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`} disabled={summaryQuery.isFetching || !draft.from || !draft.to}>
            {summaryQuery.isFetching ? '집계 중…' : '조회'}
          </button>
        </form>

        <div className={ui.cardBody}>
          <ErrorNotice error={summaryQuery.error} sticky />

          {!query ? (
            <p className={ui.hint}>
              기간과 집계 기준을 고른 뒤 '조회' 를 누르세요.
            </p>
          ) : null}

          {/*
           * 잘림 경고의 방향을 틀리지 않는 것이 중요하다.
           *
           * 서버는 합계를 **표와 무관한 별도 쿼리**로 구한다(NeotmsReportManager 의 runReport
           * 주석: "Two queries, deliberately"). 즉 잘린 것은 **줄 목록**이고 합계는 기간
           * 전체다. 그래서 "합계가 부분합이다" 라고 적으면 정확히 거꾸로 된 말이 되고, 읽는
           * 사람은 맞는 숫자를 틀린 숫자로 알고 버린다.
           *
           * 말해야 하는 사실은 하나다: **보이는 줄을 더해도 합계가 되지 않는다.** 그걸 미리
           * 말하지 않으면, 더해 보는 사람이 발견하는 것은 "리포트의 숫자가 안 맞는다" 다.
           */}
          {result?.truncated ? (
            <InfoNotice>
              줄이 {result.lines.length}개로 잘렸습니다. 아래 <strong>총수주금액과 표 바닥의 합계는
              기간 전체</strong> 금액이므로, 보이는 줄을 모두 더해도 합계와 같아지지 않습니다. 전체
              줄을 보려면 표시 개수를 늘리거나 기간을 좁혀 주세요.
            </InfoNotice>
          ) : null}

          {/*
           * 결과가 0줄일 때 **왜** 0줄인지 말한다. 표 안의 한 줄짜리 '없습니다' 는 이 질문에
           * 답하지 못한다.
           *
           * 이 화면에서 실제로 제일 먼저 겪은 문제가 이것이었다 — 10/01~11/01 로 잡아 둔
           * 프로젝트가 정산까지 끝났는데 리포트가 계속 비어 있었다. 리포트의 기준 날짜는
           * 프로젝트 기간이 아니라 **작업의 납품일(job_eday)** 이어서, 작업에 납품일이 비어
           * 있으면 어떤 기간으로 조회해도 그 작업은 어디에도 나오지 않는다. 날짜가 없는 건은
           * 속할 기간이 없기 때문이다.
           *
           * 비어 있는 리포트는 "이번 분기는 조용했다" 로 읽힌다. 그게 사실일 때도 있지만
           * 데이터가 잘못 들어가 있을 때도 똑같이 그렇게 읽히고, 그 둘을 화면이 구분해 주지
           * 않으면 사람은 틀린 쪽을 믿는다. 그래서 세 가지 원인을 전부 적는다 — 셋 다 화면
           * 어디에도 단서가 없는 것들이다(권한 범위는 특히 그렇다: 남의 일감은 애초에 보이지
           * 않으므로 "없다" 와 구분되지 않는다).
           */}
          {result && result.lines.length === 0 ? (
            <InfoNotice>
              이 기간에 집계할 건이 없습니다. 데이터가 있는데도 비어 있다면 다음을 확인해 주세요 —
              리포트의 기준 날짜는 프로젝트 기간이 아니라 <strong>작업의 납품일</strong>입니다.
              납품일이 비어 있는 작업은 어떤 기간으로 조회해도 나오지 않습니다. 또한 삭제된
              프로젝트의 작업은 제외되며, 전체 열람 권한이 없으면 <strong>본인이 담당한 작업·프로젝트</strong>만
              집계됩니다.
            </InfoNotice>
          ) : null}

        </div>

        {/*
         * 막대 그래프. 표와 **같은 데이터**를 같은 순서로 그린다.
         *
         * 표를 없애지 않고 위에 그래프를 얹는 이유는 두 가지가 서로 다른 질문에 답하기 때문이다.
         * 그래프는 "어디가 큰가" 에 눈으로 답하고, 표는 "정확히 얼마인가" 에 숫자로 답한다.
         * 그래프만 두면 금액을 베껴 쓸 수 없고(길이는 복사할 수 없다), 표만 두면 서른 줄 중에서
         * 1위를 찾는 일을 사람이 한다.
         *
         * `cardBody` 를 따로 쓴다 — 표는 `cardBodyFlush` 로 카드 끝까지 붙지만 그래프는 안쪽
         * 여백이 있어야 막대 끝이 카드 테두리에 닿지 않는다.
         */}
        {chart ? (
          <div className={ui.cardBody}>
            <figure className={ui.chart}>
              {/*
               * `<figure>` + `<figcaption>` 이다. 제목이 그래프에 **묶여** 있어야, 화면을
               * 읽어 주는 도구가 "그림 하나와 그 설명" 으로 전달한다. `<div>` 두 개면 제목은
               * 그래프와 무관한 앞 문단이 된다.
               */}
              <figcaption className={ui.chartTitle}>{groupLabel} 매출</figcaption>

              <div className={ui.chartMain}>
                <span className={ui.chartYTitle}>금액</span>

                {/*
                 * 눈금 금액. 스크롤 칸 **밖**에 있으므로 가로로 밀어도 축이 따라가지 않는다 —
                 * 눈금이 같이 밀려 나가면 오른쪽 끝 막대의 높이를 읽을 기준이 사라진다.
                 */}
                <div className={ui.chartTicks}>
                  {chart.scale.ticks.map((tick) => (
                    <span
                      className={ui.chartTickLabel}
                      key={tick.value}
                      style={{ bottom: `${tick.pos}%` }}
                    >
                      {formatMoney(tick.value)}원
                    </span>
                  ))}
                </div>

                <div className={ui.chartScroll}>
                  {/*
                   * 묶음 수를 CSS 에 넘긴다. 폭 계산(`--chart-slot × --chart-cols`)은 CSS 가
                   * 하고, 거기에 `min-width: 100%` 가 걸려 있다 — 묶음이 적으면 늘어나 카드를
                   * 채우고, 많으면 넘쳐서 스크롤된다. 한 묶음의 최소 폭(58px)을 JS 가 알 필요가
                   * 없으므로, 그 숫자는 CSS 한 곳에만 있다.
                   *
                   * 타입 단언이 필요한 이유는 `CSSProperties` 에 사용자 정의 속성이 없기
                   * 때문이다. React 는 `--` 로 시작하는 키를 그대로 인라인 스타일에 넣는다.
                   */}
                  <div
                    className={ui.chartCanvas}
                    style={{ '--chart-cols': chart.columns.length } as CSSProperties}
                  >
                    <div className={ui.chartArea}>
                      {chart.scale.ticks.map((tick) => (
                        <div
                          key={tick.value}
                          className={`${ui.chartRule} ${tick.value === '0' ? ui.chartRuleZero : ''}`}
                          style={{ bottom: `${tick.pos}%` }}
                        />
                      ))}

                      <div className={ui.chartCols}>
                        {chart.columns.map((column) => (
                          <div className={ui.chartGroup} key={column.line.key}>
                            {column.bars.map((bar) => (
                              <div className={ui.chartSlot} key={bar.series.key}>
                                {/*
                                 * 0 선에 붙여 자란다. 양수는 0 선에서 **위로**(`bottom`),
                                 * 음수는 0 선에서 **아래로**(`top`). 음수 막대는 계열색이
                                 * 아니라 손실색이다 — 수익 계열의 초록 막대가 0 선 아래에
                                 * 있으면 "좋은 값" 과 "나쁜 값" 이 같은 색이 된다.
                                 *
                                 * `title` 로 정확한 금액을 띄운다. 막대가 가늘어 눈으로는
                                 * 어느 줄인지 알기 어려운 상태가 실제로 생기고(30개 조회),
                                 * 그때 표까지 내려가지 않고 확인할 길이 필요하다.
                                 */}
                                <div
                                  className={`${ui.chartCol} ${
                                    bar.down ? `${ui.chartColDown} ${ui.chartColCost}` : bar.series.tone
                                  }`}
                                  style={
                                    bar.down
                                      ? {
                                          top: `calc(100% - ${chart.scale.zero}%)`,
                                          height: cssPercent(bar.height),
                                        }
                                      : {
                                          bottom: `${chart.scale.zero}%`,
                                          height: cssPercent(bar.height),
                                        }
                                  }
                                  title={`${column.line.label || '(미지정)'} · ${bar.series.label} ${formatMoney(bar.value)}`}
                                />
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* 가로축 라벨. 스크롤 칸 **안**에 있어야 막대와 같이 밀린다. */}
                    <div className={ui.chartXLabels}>
                      {chart.columns.map((column) => (
                        <span
                          className={ui.chartXLabel}
                          key={column.line.key}
                          title={column.line.label || '(미지정)'}
                        >
                          {/* 표의 첫 칸과 같은 규칙으로 비운 라벨을 적는다 — 아래 `(미지정)` 주석. */}
                          {column.line.label || '(미지정)'}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className={ui.chartLegend}>
                {kind.series.map((series) => (
                  <span className={ui.chartLegendItem} key={series.key}>
                    <span className={`${ui.chartSwatch} ${series.tone}`} />
                    {series.label}
                  </span>
                ))}
              </div>
            </figure>
          </div>
        ) : null}

        {/*
         * 기간 전체의 수익/원가 비중. 그래프 **아래**에 둔다 — 줄별 그림을 다 본 뒤에 합계로
         * 닫는 순서다(맨 위 주석).
         */}
        {result ? (
          <div className={ui.cardBody}>
            {/*
             * 라벨에 '(일부)' 를 붙이지 않는다. 이 금액은 표시 개수와 무관한 기간 전체 합계다 —
             * 위 잘림 경고 주석 참고.
             *
             * 손실·0원 처리는 `ShareBar` 안에 있다. 대시보드가 같은 막대를 쓰는데, 그 판단을
             * 화면마다 다시 쓰면 빠뜨린 쪽이 오류 없이 틀린 그림을 그린다(ShareBar 머리 주석).
             */}
            <div className={css.statRow}>
              {(
                [
                  ['매출', result.totals.revenue],
                  ['청구', result.totals.billed],
                  ['정산', result.totals.settled],
                  ['지출', result.totals.cost],
                  ['집행', result.totals.executed],
                  ['수익', result.totals.margin],
                ] as const
              )
                .filter(([label]) => !(noRevenue && label !== '지출' && label !== '집행'))
                .map(([label, value]) => (
                  <div className={css.stat} key={label}>
                    <span className={css.statLabel}>
                      <strong>{label}</strong>
                    </span>
                    <span className={css.statHelp}>{STAT_HELP[label]}</span>
                    <span className={css.statValue}>{formatMoney(value)}원</span>
                  </div>
                ))}
            </div>
            {noRevenue ? null : (
            <ShareBar
              total={result.totals.revenue}
              margin={result.totals.margin}
              cost={result.totals.cost}
              totalLabel="총 수주금액"
              emptyHint="이 기간의 수주금액이 0원이어서 수익·원가 비중을 그릴 수 없습니다."
            />
            )}

            {/*
             * 표시 줄 수는 `result.lines.length` 로 센다. `result.query.limit` 을 쓰지 않는
             * 이유는 서버가 그 값을 valibot 으로 **숫자**로 바꿔 되돌려 주는데 프런트 타입은
             * `string` 이기 때문이다 — 그 자리에 들어 있는 것은 타입이 말하는 것과 다르다.
             * 실제로 그려진 줄 수를 세면 그 불일치를 지나칠 수 있고, 표시 개수보다 줄이 적은
             * 경우(고객사가 7곳인데 30개 요청)에도 맞는 숫자가 나온다.
             */}
            {/*
             * `조회 시각` 이고 '집계 시각' 이 아니다.
             *
             * 리포트 화면의 이런 시각 표시는 보통 "데이터가 어디까지 반영됐는가" 를 뜻하고,
             * 야간 집계 구조에서는 실제로 그 뜻이었다. 지금은 요청마다 원본을 집계하므로
             * 반영 시점이라는 개념이 없다 — 저 시각은 이 숫자를 뽑은 시각이다. 같은 라벨에
             * 다른 뜻을 담아 두면, 오후 3시로 적힌 시각을 보고 "오후 3시까지의 매출" 이라고
             * 읽는 사람이 생긴다.
             */}
            <p className={ui.hint}>
              {result.query.from} ~ {result.query.to} · 전체 {result.totals.rows}개 행 집계 ·{' '}
              {result.lines.length}개 줄 표시 · 조회 시각 {formatDateTime(result.computedAt)}
            </p>
          </div>
        ) : null}

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>번호</th>
                <th>{groupLabel.replace(/별$/, '')}</th>
                <th>매출</th>
                <th>청구</th>
                <th>정산</th>
                <th>지출</th>
                <th>집행</th>
                <th>수익</th>
                <th>수익률</th>
              </tr>
            </thead>
            <tbody>
              <TableState
                isLoading={summaryQuery.isFetching}
                error={summaryQuery.error}
                isEmpty={!result || result.lines.length === 0}
                emptyText={query ? '이 기간에 집계할 매출·지출이 없습니다.' : '조회 조건을 선택한 뒤 조회해 주세요.'}
                colSpan={9}
              />
              {result?.lines.map((line, i) => (
                <tr key={line.key}>
                  <td>{i + 1}</td>
                  <td>{line.label || '(미지정)'}</td>
                  <td>{noRevenue ? <span className={css.dash}>-</span> : <Amount value={line.revenue} kind="revenue" />}</td>
                  <td>{noRevenue ? <span className={css.dash}>-</span> : <Amount value={line.billed} />}</td>
                  <td>{noRevenue ? <span className={css.dash}>-</span> : <Amount value={line.settled} />}</td>
                  <td>
                    <Amount value={line.cost} kind="cost" />
                  </td>
                  <td>
                    <Amount value={line.executed} kind="cost" />
                  </td>
                  <td>{noRevenue ? <span className={css.dash}>-</span> : <Amount value={line.margin} kind="margin" />}</td>
                  <td className={css.rate}>{noRevenue ? <span className={css.dash}>-</span> : marginRate(line.margin, line.revenue)}</td>
                </tr>
              ))}
            </tbody>
            {result && result.lines.length > 0 ? (
              <tfoot>
                <tr>
                  <td />
                  <td>합계{result.truncated ? ' (기간 전체)' : ''}</td>
                  <td>{noRevenue ? <span className={css.dash}>-</span> : <Amount value={result.totals.revenue} kind="revenue" />}</td>
                  <td>{noRevenue ? <span className={css.dash}>-</span> : <Amount value={result.totals.billed} />}</td>
                  <td>{noRevenue ? <span className={css.dash}>-</span> : <Amount value={result.totals.settled} />}</td>
                  <td>
                    <Amount value={result.totals.cost} kind="cost" />
                  </td>
                  <td>
                    <Amount value={result.totals.executed} kind="cost" />
                  </td>
                  <td>{noRevenue ? <span className={css.dash}>-</span> : <Amount value={result.totals.margin} kind="margin" />}</td>
                  <td className={css.rate}>{noRevenue ? <span className={css.dash}>-</span> : marginRate(result.totals.margin, result.totals.revenue)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </div>

      <ErrorNotice error={exportError} />
      <p className={ui.pageHint}>
        모든 금액은 작업의 납품일이 기간 안에 든 건 기준이고, 취소된 작업은 뺍니다. 청구는 세금계산서·나라빌(현금영수증 제외)과 선결제 소진액,
        정산은 정산 입력과 선결제 소진액, 집행은 IMC·MICE PO 전부와 승인·정산완료된 번역 PO 입니다. 프로젝트 하나에 입력된 청구·정산은 작업 매출 몫으로 나눠 붙입니다.
        수익은 매출에서 지출을 뺀 값입니다.
      </p>
      </div>
    </div>
  )
}
