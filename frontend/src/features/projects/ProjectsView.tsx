import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useProfile, useProjects } from '@/apis/queries/neotms.query'
import { useDeleteProject } from '@/apis/queries/neotms.mutation'
import { codeOptions, PROJECT_MONEY_STATES, PROJECT_STATES, PROJECT_STATES_CLOSED } from '@/apis/neotms.codes'
import {
  PROJECT_ACCEPTANCE_ACCEPTED,
  PROJECT_ACCEPTANCE_ASSIGNED,
  PROJECT_ACCEPTANCE_REJECTED,
  type ProjectRow,
} from '@/apis/neotms.types'
import { LIST_PAGE_SIZE } from '@/shared/config'
import { useUrlFilters } from '@/shared/hooks/useUrlFilters'
import { may } from '@/shared/permissions'
import {
  NEOTMS_PERMISSION_PROJECT_CREATE,
  NEOTMS_PERMISSION_PROJECT_DELETE,
  NEOTMS_PERMISSION_PROJECT_UPDATE,
} from '@/apis/neotms.authorities'
import { ErrorNotice, LoadMore, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import { AcceptanceChip, StatusChip } from '@/shared/ui/StatusChip'
import { formatDate, formatTime, isOverdue } from '@/shared/utils/format'
import { useRecentSearch } from '@/shared/hooks/useRecentSearch'
import { RecentSearchHints } from '@/shared/ui/RecentSearchHints'
import ui from '@/shared/ui/ui.module.css'
import { JobHandoverFlow } from './JobHandoverFlow'
import { ProjectFormModal } from './ProjectFormModal'
import { DateField } from '@/shared/ui/DateField'
import { DateKindToggle, SearchFieldPick } from '@/shared/ui/SearchFieldPick'
import { searchHint } from '@/shared/utils/searchHint'
import { askConfirmText } from '@/shared/ui/dialogs'

/**
 * 프로젝트 목록.
 *
 * ## 두 가지 상태를 모두 세운다
 *
 * 진행 상태와 입금은 서로 다른 축이고, 담당자가 실제로 찾는 것은 그 **조합**이다 — "완료됐는데
 * 입금이 안 된 프로젝트". 레거시에서 이 조합을 찾는 방법은 목록을 눈으로 훑는 것뿐이었고,
 * 그래서 입금 누락이 몇 달씩 남아 있었다. 두 열을 모두 세우고 두 필터를 모두 주는 이유가 그것이다.
 *
 * 세금계산서는 **세 번째 축이었다가 화면에서 빠졌다.** `project.prj_invoice_state` 와
 * `project.inv_code` 컬럼은 그대로 있고 서버도 `invoiceState` 걸러내기를 그대로 받지만, 그 값을
 * 쓰는 화면이 이제 하나도 없다 — 프로젝트 등록 폼에서 두 칸을 뺐기 때문이다. 아무도 채울 수
 * 없는 값으로 거르는 필터와, 영원히 비어 있는 열은 조건이 듣지 않는다는 오해만 만든다. 발주
 * 쪽은 다르다: `po_invoice_state` 는 결제 화면의 `SettlementModal` 이 계속 쓰므로
 * `PurchaseOrdersView` 의 계산서 필터와 열은 그대로 남아 있다.
 *
 * ## 프로젝트명이 링크다
 *
 * 금액은 이 화면에 없다. 매출은 작업(JOB)에 쌓이므로 프로젝트의 합계는 소속 작업을 모아야 나오고,
 * 그건 상세 화면이 한다. 목록에서 합계를 보여 주려면 행마다 집계 쿼리가 필요하다 — 용량이
 * 고정된 소형 DB 인스턴스에서 50행짜리 목록에 50번의 집계를 붙일 수는 없다.
 *
 * ## 기간 검색은 '기준 + 범위' 다
 *
 * 프로젝트에는 날짜가 둘 있다(시작일 `prj_sday`, 납기일 `prj_eday`). "3월 프로젝트를 보여 달라"
 * 는 요청은 그래서 **두 가지 뜻**이고, 둘 다 실제로 쓰인다 — 영업담당자는 "3월에 **수주한**"
 * 건을 보고, PM 은 "3월에 **납품할**" 건을 본다. 그래서 날짜칸 둘 앞에 기준 드롭다운을 둔다.
 *
 * 날짜칸 **넷**(시작일 범위 + 납기일 범위)을 한 줄에 세우지 않는 이유는 둘이다. 하나는 자리다 —
 * 걸러내기 줄에 이미 검색어와 상태 셋이 있고, 거기에 날짜칸 넷을 더하면 줄이 두 줄로 접힌다.
 * 다른 하나는 그 조합이 거의 쓰이지 않는다는 것이다. 네 칸을 다 채우면 "3월에 시작해서 3월에
 * 끝나는" 이라는 뜻이 되는데, 그 질문을 하는 사람은 드물고 할 수 있는 길은 남아 있다(서버는
 * 두 범위를 독립으로 받는다 — `ProjectListQuery` 주석 참고). 드물게 쓰는 조합 때문에 늘 쓰는
 * 화면을 어지럽히지 않는다는 쪽을 골랐다.
 */

/*
 * 검색 줄 (팀장님 2026-12-01 — PO 목록 검색 줄을 따라):
 *   [시작일|마감일] [날짜 ~ 날짜] [‹ 검색 분류(전체) ▾ ›] [찾을 말] [진행 상태·입금·수락] [검색] [초기화]
 * 기준 토글은 누르면 바로(주소의 `basis`), 나머지는 [검색] 으로. 기준 기본값은 예전처럼 시작일.
 */
const FILTER_KEYS = ['field', 'term', 'state', 'moneyState', 'acceptance', 'basis', 'from', 'to'] as const

// 검색 분류 — '전체' 가 기본(모든 칸에서 찾기, 팀장님 2026-12-01).
type SearchField = 'all' | 'prjCode' | 'prjName' | 'customer' | 'sales' | 'pm'
const SEARCH_FIELDS: { value: SearchField; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'prjCode', label: 'PRCODE' },
  { value: 'prjName', label: '프로젝트명' },
  { value: 'customer', label: '고객사' },
  { value: 'sales', label: '영업담당' },
  { value: 'pm', label: '총괄PM' },
]
const asField = (v: string): SearchField => SEARCH_FIELDS.find((f) => f.value === v)?.value ?? 'all'

/**
 * The acceptance filter's three answers, plus "all".
 *
 * The values are the integers the column holds, as strings, because they travel in the URL and in a
 * `<select>`. They are written out rather than built from `PROJECT_ACCEPTANCE_*` so that the ORDER
 * is the one a reader wants - waiting first, because "what am I being asked to take on" is the
 * question this filter exists for.
 */
const ACCEPTANCE_FILTERS = [
  { value: '', label: '전체' },
  { value: String(PROJECT_ACCEPTANCE_ASSIGNED), label: '수락 대기' },
  { value: String(PROJECT_ACCEPTANCE_ACCEPTED), label: '수락' },
  { value: String(PROJECT_ACCEPTANCE_REJECTED), label: '거절' },
] as const

/*
 * 기간 검색의 기준 기본값은 시작일 — 납기는 '지난 납기 붉게' 로 이미 눈에 띄고, "이 기간에 시작한 일" 은
 * 목록을 훑어서는 알 수 없기 때문이다. 화면에서는 [시작일|마감일] 토글(DateKindToggle).
 */

export function ProjectsView() {
  const { data: profile } = useProfile()
  const { filters, setFilters, resetFilters, activeCount } = useUrlFilters(FILTER_KEYS)

  /** 입력 중인 값. 주소로 옮기는 것은 '조회' 를 누를 때만 한다. */
  const [draft, setDraft] = useState({
    field: asField(filters.field),
    term: filters.term,
    state: filters.state,
    moneyState: filters.moneyState,
    acceptance: filters.acceptance,
    from: filters.from,
    to: filters.to,
  })
  const [editing, setEditing] = useState<ProjectRow | null | undefined>(undefined)
  /*
   * The project whose handover mail is being sent. Kept separate from `editing` because the two
   * dialogs DO DIFFERENT THINGS - the form edits the project, while this one edits nothing and
   * sends a mail. Merged into one, a window opened to send a mail would be carrying a stale draft
   * of the project.
   */
  const [handingOver, setHandingOver] = useState<ProjectRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  /*
   * 주소의 기간을 서버 파라미터 한 쌍으로 옮긴다.
   *
   * 고른 기준의 한 쌍만 채우고 **나머지 한 쌍은 undefined 로 남긴다.** 둘 다 채우면 서버가 두
   * 범위를 AND 로 묶으므로(의도된 동작이다) "3월에 시작해서 3월에 끝나는" 으로 뜻이 바뀌고,
   * 사용자는 기준을 '시작일' 로 골랐는데 납기가 다음 달인 프로젝트가 사라진 이유를 알 수 없다.
   *
   * `|| undefined` 가 필요한 이유: 주소에서 읽은 값은 없을 때 빈 문자열이고, 빈 문자열을
   * 그대로 넘기면 쿼리 키가 `{ startFrom: '' }` 과 `{}` 로 갈라져 **같은 목록을 두 번 캐시**한다
   * (api 레이어가 빈 값을 URL 에서 떨어뜨리므로 서버로는 같은 요청이 간다).
   */
  const useDueBasis = filters.basis === 'due'
  const periodFrom = filters.from || undefined
  const periodTo = filters.to || undefined

  const projectsQuery = useProjects({
    limit: LIST_PAGE_SIZE,
    searchField: filters.term ? asField(filters.field) : undefined,
    searchTerm: filters.term || undefined,
    state: filters.state || undefined,
    moneyState: filters.moneyState || undefined,
    acceptanceStatus: filters.acceptance || undefined,
    startFrom: useDueBasis ? undefined : periodFrom,
    startTo: useDueBasis ? undefined : periodTo,
    dueFrom: useDueBasis ? periodFrom : undefined,
    dueTo: useDueBasis ? periodTo : undefined,
  })
  const deleteProject = useDeleteProject()

  const rows = useMemo(
    () => projectsQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [projectsQuery.data],
  )

  const mayCreate = may(profile, NEOTMS_PERMISSION_PROJECT_CREATE)
  const mayUpdate = may(profile, NEOTMS_PERMISSION_PROJECT_UPDATE)
  const mayDelete = may(profile, NEOTMS_PERMISSION_PROJECT_DELETE)

  /*
   * 기간의 앞뒤가 뒤집혔는지. `YYYY-MM-DD` 는 사전순 비교가 곧 날짜순 비교다.
   *
   * 막지 않고 알려만 준다. 서버는 이 조건으로 **빈 목록**을 돌려주는데, 빈 목록은 "그 기간에
   * 프로젝트가 없다" 와 생김새가 똑같다 — 날짜를 거꾸로 넣은 사람은 조건이 틀렸다는 사실을
   * 알 길이 없고 "데이터가 없네" 로 결론을 낸다. 그 오해가 이 한 줄보다 비싸다.
   */
  const rangeReversed = !!draft.from && !!draft.to && draft.from > draft.to

  // 이 화면의 최근 검색어. scope 는 이 화면의 라우트 경로다.
  const recent = useRecentSearch('projects')

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    // 제출이 곧 '이 말로 검색하겠다' 다. 입력 중에 기록하면 한 단어의 접두사들이
    // 다섯 칸을 모두 차지한다 — useRecentSearch 의 주석 참고.
    recent.record(draft.term)
    setFilters({ ...draft, field: draft.field === 'all' ? '' : draft.field })
  }

  const onReset = () => {
    setDraft({ field: 'all', term: '', state: '', moneyState: '', acceptance: '', from: '', to: '' })
    resetFilters()
  }

  /*
   * 삭제는 소속 작업이 있으면 서버가 거절한다(FK).
   *
   * 그 409 를 미리 막으려 하지 않는다 — 막으려면 작업 수를 세야 하고, 그러면 목록마다 집계가
   * 붙는다. 대신 확인 문구에서 그 가능성을 미리 알려 준다. 실패하면 `ErrorNotice` 가 서버
   * 메시지를 번역해 보여 준다(shared/utils/errors.ts).
   */
  const onDelete = async (row: ProjectRow) => {
    const label = row.prjName || row.prjCode
    if (
      !(await askConfirmText(
        `${label} 프로젝트를 삭제할까요?\n소속 작업이 있으면 삭제할 수 없습니다. 먼저 작업을 정리해 주세요.`,
        { title: '프로젝트 삭제', confirmLabel: '삭제', tone: 'danger' },
      ))
    ) {
      return
    }
    await deleteProject.mutateAsync(row.id)
    setNotice(`${label} 프로젝트를 삭제했습니다.`)
  }

  return (
    <div className={ui.page}>
      {/*
       * 제목이 없다. 경로 표시줄(셸)과 좌측 패널이 이미 '프로젝트' 라고 두 번 적고 있으므로,
       * 여기서는 그 메뉴 이름으로는 알 수 없는 것 — 이 화면의 한 건이 무엇인지 — 만 적는다.
       */}
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          프로젝트를 조회, 등록 및 확인합니다.
        </p>
        {mayCreate ? (
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => setEditing(null)}
          >
            <Icon name="plus" size={13} />
            프로젝트 등록
          </button>
        ) : null}
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      <ErrorNotice error={deleteProject.error} />

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>{rows.length}건 표시</span>
        </div>

        <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
          <DateKindToggle value={useDueBasis ? 'due' : 'start'} onChange={(k) => setFilters({ basis: k === 'start' ? '' : k })} onReset={onReset} resetTitle={activeCount > 0 ? `걸린 조건 ${String(activeCount)}개를 모두 풉니다` : '검색 조건을 처음 상태로'} />

          <div className={ui.poDateRange}>
            <DateField id="pf-from" label="날짜 범위" value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} />
            <DateField id="pf-to" label="까지" quietLabel value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} />
          </div>

          <div className={ui.filterField}>
            {/* 검색 분류 위, 검색어 아래로 한 칸에 쌓는다 (팀장님 2026-12-01). */}
            <label className={ui.label} htmlFor="pf-field">
              검색분류·검색어
            </label>
            <div className={ui.searchStack}>
              <SearchFieldPick id="pf-field" value={draft.field} fields={SEARCH_FIELDS} onChange={(v) => setDraft((p) => ({ ...p, field: v }))} />
              {/* `autoComplete="off"` 가 있어야 최근 검색어가 보인다 — 브라우저 입력 기록이 가리지 않게. */}
              <input
                id="pf-q"
                aria-label="검색어"
                className={`${ui.input} ${ui.searchInput}`}
                type="search"
                placeholder={searchHint(SEARCH_FIELDS, draft.field)}
                value={draft.term}
                onChange={(e) => setDraft((p) => ({ ...p, term: e.target.value }))}
                list="pf-q-recent"
                autoComplete="off"
              />
              <RecentSearchHints id="pf-q-recent" recent={recent} clearable={false} />
            </div>
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="pf-state">
              진행 상태
            </label>
            <select
              id="pf-state"
              className={ui.select}
              value={draft.state}
              onChange={(e) => setDraft((p) => ({ ...p, state: e.target.value }))}
            >
              <option value="">전체</option>
              {codeOptions(PROJECT_STATES, draft.state).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {/* 세금계산서 걸러내기가 있던 자리. 파일 머리말의 마지막 문단 참고. */}

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="pf-money">
              입금
            </label>
            <select
              id="pf-money"
              className={ui.select}
              value={draft.moneyState}
              onChange={(e) => setDraft((p) => ({ ...p, moneyState: e.target.value }))}
            >
              <option value="">전체</option>
              {codeOptions(PROJECT_MONEY_STATES, draft.moneyState).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {/*
            기간 검색: 기준 하나 + 날짜 둘.
            세 칸을 연달아 두는 이유는 이 셋이 **한 조건**이기 때문이다. 사이에 상태 드롭다운이
            끼면 '기준' 이 무엇의 기준인지 읽히지 않는다.
          */}
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="pf-acceptance">
              수락
            </label>
            <select
              id="pf-acceptance"
              className={ui.select}
              value={draft.acceptance}
              onChange={(e) => setDraft((p) => ({ ...p, acceptance: e.target.value }))}
            >
              {ACCEPTANCE_FILTERS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div className={ui.spacer} />

          {/* [검색 조건 초기화] 는 시작일/마감일 토글 밑으로 (팀장님 2026-12-02). */}
          <div className={ui.poSearchActions}>
            <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
              조회
            </button>
          </div>

          {rangeReversed ? (
            <p className={`${ui.filterNote} ${ui.hintWarn}`}>
              기간 시작이 종료보다 뒤입니다. 이대로 조회하면 결과가 항상 비어 있습니다.
            </p>
          ) : null}
        </form>

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>코드</th>
                <th>프로젝트명</th>
                <th>고객사</th>
                {/* '담당' 한 칸을 영업담당·총괄PM 두 칸으로 (팀장님 2026-12-01). */}
                <th>영업담당</th>
                <th>총괄PM</th>
                <th>기간</th>
                <th>진행</th>
                {/* Between state and payment on purpose: it belongs with the other two "where is this
                    now" columns rather than next to the buttons, and it is read in the same sweep. */}
                <th>수락</th>
                <th>입금</th>
                {/* This column header named the edit button alone. With the handover-mail button added
                    to the cell it became narrower than its contents - a heading naming one of
                    three buttons says nothing about the other two. */}
                <th>관리</th>
              </tr>
            </thead>
            <tbody>
              <TableState
                isLoading={projectsQuery.isLoading}
                error={projectsQuery.error}
                isEmpty={rows.length === 0}
                emptyText={
                  activeCount > 0
                    ? '조건에 맞는 프로젝트가 없습니다.'
                    : '등록된 프로젝트가 없습니다. 먼저 고객사를 등록한 뒤 프로젝트를 만듭니다.'
                }
                colSpan={10}
              />
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className={ui.cellMono}>
                    {/* 프로젝트 코드는 어디든 상세 링크 (팀장님 2026-12-09, QA-04). */}
                    <Link className={ui.btnLink} to={`/projects/${row.id}`}>
                      {row.prjCode}
                    </Link>
                  </td>
                  <td>
                    {/*
                     * 상세로 가는 링크. `<a href>` 가 아니라 `<Link>` 다 — href 를 쓰면 클릭마다
                     * 전체 문서가 다시 로드되고, 그때 프로필·목록 캐시가 전부 날아간 뒤 다시
                     * 읽힌다. 그 재조회는 람다 호출과 DB 쿼리를 그만큼 더 쓴다.
                     */}
                    <Link className={ui.btnLink} to={`/projects/${row.id}`}>
                      {row.prjName || '(이름 없음)'}
                    </Link>
                  </td>
                  <td>{row.cusCodeName || '-'}</td>
                  <td className={ui.cellMuted}>{row.prjMgrName || '-'}</td>
                  <td className={ui.cellMuted}>{[...new Set([row.prjPmName, ...(row.prjPmExtraNames ?? [])].filter(Boolean))].join(', ') || '-'}</td>
                  {/*
                   * 지난 납기를 붉게 표시한다. 완료·취소된 프로젝트는 제외한다 — 끝난 일의
                   * 납기가 지난 것은 당연한 사실이고, 그걸 빨갛게 칠하면 목록의 절반이 빨개져서
                   * 정말 늦은 건이 묻힌다.
                   */}
                  <td className={ui.cellMuted}>
                    <div>{formatDate(row.prjSday)} →</div>
                    <div
                      className={
                        isOverdue(row.prjEday) && !PROJECT_STATES_CLOSED.includes(row.prjState ?? '')
                          ? ui.amountNeg
                          : undefined
                      }
                    >
                      {formatDate(row.prjEday)}
                      {row.prjEdayTime ? ` ${formatTime(row.prjEdayTime)}` : ''}
                    </div>
                  </td>
                  {/*
                   * 색은 StatusChip 의 표가 정한다.
                   *
                   * 여기서 삼항 연산자로 고르던 것을 옮긴 이유는, 같은 '정산완료' 가 이 화면과
                   * 발주 목록·프로젝트 상세에서 각각 따로 적혀 있었기 때문이다. 한 곳만 고치면
                   * 같은 값이 화면에 따라 다른 색으로 나오고, 담당자는 그걸 데이터의 차이로
                   * 읽는다.
                   */}
                  <td>
                    <StatusChip value={row.prjState} />
                  </td>
                  <td>
                    <AcceptanceChip status={row.acceptanceStatus} />
                  </td>
                  {/* 계산서 열이 있던 자리. 파일 머리말의 마지막 문단 참고. */}
                  <td>
                    <StatusChip value={row.prjMoneyState} />
                  </td>
                  <td>
                    <div className={ui.rowActions}>
                      {/*
                       * Handover mail. No separate permission check - the server route is
                       * `PROJECT:read` (see the header of NeotmsHandoverManager: everything leaving
                       * the server is already readable on this screen, and the mail goes out from
                       * the sender's own Hiworks account), so looking at this table IS holding that
                       * permission. An extra condition here alone would leave the screen hiding
                       * something the server permits, and the next person could not tell which of
                       * the two is the intended answer.
                       *
                       * First in the row. Delete has to stay last (the irreversible action is best
                       * kept away from where hands land often), and pushing the edit button
                       * along would move the one people press every day.
                       */}
                      {/* 인계 (팀장님 2026-11-25) — 작업 선택 → 인계정보 입력. 인계는 프로젝트 수정 권한. */}
                      {mayUpdate ? (
                        <button
                          type="button"
                          className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                          onClick={() => setHandingOver(row)}
                        >
                          인계
                        </button>
                      ) : null}
                      {mayUpdate ? (
                        <button
                          type="button"
                          className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                          onClick={() => setEditing(row)}
                        >
                          수정
                        </button>
                      ) : null}
                      {mayDelete ? (
                        <button
                          type="button"
                          className={`${ui.btn} ${ui.btnDanger} ${ui.btnSm}`}
                          onClick={() => void onDelete(row)}
                          disabled={deleteProject.isPending}
                        >
                          삭제
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <LoadMore
          hasNextPage={!!projectsQuery.hasNextPage}
          isFetchingNextPage={projectsQuery.isFetchingNextPage}
          onClick={() => void projectsQuery.fetchNextPage()}
        />
      </div>

      {editing !== undefined ? (
        <ProjectFormModal
          project={editing}
          onClose={() => setEditing(undefined)}
          onSaved={setNotice}
        />
      ) : null}

      {handingOver ? (
        <JobHandoverFlow
          projectId={handingOver.id}
          projectLabel={`${handingOver.prjCode} ${handingOver.prjName ?? ''}`.trim()}
          projectPath={handingOver.prjPath ?? ''}
          onClose={() => setHandingOver(null)}
          onDone={setNotice}
        />
      ) : null}
    </div>
  )
}
