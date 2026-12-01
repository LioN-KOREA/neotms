import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useCodeNames, useJobs, useProfile } from '@/apis/queries/neotms.query'
import { useDeleteJob } from '@/apis/queries/neotms.mutation'
import { CODE_DOMAIN, codeOptions, isLinguistic, JOB_STATES } from '@/apis/neotms.codes'
import type { JobRow } from '@/apis/neotms.types'
import { LIST_PAGE_SIZE } from '@/shared/config'
import { useUrlFilters } from '@/shared/hooks/useUrlFilters'
import { may } from '@/shared/permissions'
import {
  NEOTMS_PERMISSION_JOB_CREATE,
  NEOTMS_PERMISSION_JOB_DELETE,
  NEOTMS_PERMISSION_JOB_UPDATE,
} from '@/apis/neotms.authorities'
import { Amount } from '@/shared/ui/Amount'
import { CodeSelect } from '@/shared/ui/CodeSelect'
import { LangCombo } from '@/shared/ui/LangCombo'
import { ErrorNotice, LoadMore, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import { InlinePickerCell } from '@/shared/ui/InlineEditCell'
import { KindTag } from '@/shared/ui/StatusChip'
import { groupDigits } from '@/shared/utils/format'
import { decimalSum, krwToShow } from '@/shared/utils/money'
import { useRecentSearch } from '@/shared/hooks/useRecentSearch'
import { RecentSearchHints } from '@/shared/ui/RecentSearchHints'
import { DateField } from '@/shared/ui/DateField'
import { DateKindToggle, SearchFieldPick } from '@/shared/ui/SearchFieldPick'
import ui from '@/shared/ui/ui.module.css'
import { JobFormModal } from './JobFormModal'
import { JobPmName, JobPmSwapModal } from './JobPmSwapModal'
import { JobTypeSwapModal, jobLangCells } from './JobTypeSwapModal'
import { tidyWordVolume } from './targetPricing'

/**
 * 작업 목록. **이 화면의 금액이 매출이다.**
 *
 * ## 표시된 건의 합계를 머리에 둔다
 *
 * 전체 합계는 리포트가 준다. 여기 띄우는 것은 **지금 화면에 올라온 행들의 합**이고, 그래서
 * 라벨에 건수를 함께 쓴다("37건 합계"). 그 건수가 없으면 사용자는 이 숫자를 조건에 맞는 전체
 * 합계로 읽는다 — '더 보기' 를 누르지 않은 상태에서는 전체가 아니다.
 *
 * 금액이 비어 있는 행은 합계에서 빠지고(`decimalSum` 의 `skipped`), 빠진 건수도 같이 보여 준다.
 * 단가를 아직 입력하지 않은 작업이 섞여 있으면 합계는 실제보다 작고, 그 사실을 모르면 "매출이
 * 왜 이것밖에 안 되지" 로 끝난다.
 *
 * ## 납기 지난 행을 표시한다
 *
 * 이 목록이 열리는 가장 흔한 이유가 "뭐가 늦었나" 다. 완료·취소된 작업은 제외한다 — 끝난 일의
 * 납기가 지난 것은 당연하고, 그걸 칠하면 목록 절반이 붉어져서 정말 늦은 건이 묻힌다.
 */

/*
 * 걸러낼 수 있는 조건들. URL 에 그대로 실린다(`useUrlFilters`).
 *
 * `jobType` 이 들어오면서 나머지 중 셋의 쓰임이 갈렸다 — 언어 작업에는 출발어·도착어, 비언어 작업에는
 * 업무 분류다. 셋을 다 남겨 두는 이유는 URL 이다: MICE 로 좁혀 둔 화면의 주소를 그대로 복사해 둔
 * 사람이 있을 수 있고, 조건 하나가 목록에서 빠지면 그 주소는 조용히 다른 결과를 돌려준다.
 */
/*
 * 검색 줄 (팀장님 2026-12-01 — PO 목록 검색 줄을 따라):
 *   [시작일|마감일] [날짜 ~ 날짜] [‹ 작업코드 ▾ ›] [찾을 말] [진행 상태·작업 종류·업무 구분·분류·언어] [검색] [초기화]
 * 기준 토글은 누르면 바로, 나머지는 [검색] 으로. 빈 값은 기본값(마감일 · 작업코드).
 */
const FILTER_KEYS = ['field', 'term', 'dateKind', 'from', 'to', 'state', 'workCode', 'jobType', 'jobCategory', 'slang', 'elang'] as const

type SearchField = 'jobCode' | 'jobName' | 'prjName' | 'customer' | 'pm'
const SEARCH_FIELDS: { value: SearchField; label: string }[] = [
  { value: 'jobCode', label: '작업코드' },
  { value: 'jobName', label: '작업명' },
  { value: 'prjName', label: '프로젝트' },
  { value: 'customer', label: '고객사' },
  { value: 'pm', label: '담당PM' },
]
const asField = (v: string): SearchField => SEARCH_FIELDS.find((f) => f.value === v)?.value ?? 'jobCode'

export function JobsView() {
  const { data: profile } = useProfile()
  const { filters, setFilters, resetFilters, activeCount } = useUrlFilters(FILTER_KEYS)

  const dateKind = filters.dateKind === 'start' ? 'start' : 'due'
  const [draft, setDraft] = useState({
    field: asField(filters.field),
    term: filters.term,
    from: filters.from,
    to: filters.to,
    state: filters.state,
    workCode: filters.workCode,
    jobType: filters.jobType,
    jobCategory: filters.jobCategory,
    slang: filters.slang,
    elang: filters.elang,
  })
  const [editing, setEditing] = useState<JobRow | null | undefined>(undefined)
  /*
   * 업무 구분을 바꾸는 중인 작업. 서식(`editing`)과 따로 두는 이유는 두 대화상자가 **다른 것을
   * 저장**하기 때문이다 — 서식은 작업의 모든 칸을, 이쪽은 구분과 그에 딸린 값만 보낸다. 하나로
   * 합치면 구분 하나 고치러 열었다가 다른 칸의 낡은 초안을 함께 덮어쓴다.
   */
  const [swappingType, setSwappingType] = useState<JobRow | null>(null)
  /** The job whose PM is being reassigned. Kept apart from the form for the reason above. */
  const [swappingPm, setSwappingPm] = useState<JobRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const jobsQuery = useJobs({
    limit: LIST_PAGE_SIZE,
    searchField: filters.term ? asField(filters.field) : undefined,
    searchTerm: filters.term || undefined,
    ...(dateKind === 'start'
      ? { startFrom: filters.from || undefined, startTo: filters.to || undefined }
      : { dueFrom: filters.from || undefined, dueTo: filters.to || undefined }),
    state: filters.state || undefined,
    workCode: filters.workCode || undefined,
    jobType: filters.jobType || undefined,
    jobCategory: filters.jobCategory || undefined,
    slang: filters.slang || undefined,
    elang: filters.elang || undefined,
  })
  const deleteJob = useDeleteJob()

  /** 업무 분류 코드를 이름으로. 표의 한 칸에서 쓰므로 행마다 부르지 않고 여기서 한 번 받는다. */
  const categoryName = useCodeNames(CODE_DOMAIN.JOBCAT)

  /**
   * 걸러내기 칸이 언어쌍을 물을지 업무 분류를 물을지.
   *
   * 폼과 달리 **'전체' 일 때는 둘 다 보여 준다.** 폼에서는 작업 하나의 업무 구분이 이미 정해져
   * 있으므로 쓰지 않는 칸을 숨기는 것이 맞지만, 여기서 구분을 고르지 않은 상태는 "모든 작업" 이고
   * 그 목록에는 두 종류가 섞여 있다 — 그때 업무 분류 칸을 숨기면 '행사운영' 으로 한 번에 좁힐 수
   * 없게 된다.
   */
  const typeFilter = draft.jobType.trim()
  const showLangFilters = typeFilter === '' || isLinguistic(typeFilter)
  const showCategoryFilter = typeFilter === '' || !isLinguistic(typeFilter)

  const rows = useMemo(() => jobsQuery.data?.pages.flatMap((p) => p.items) ?? [], [jobsQuery.data])

  /**
   * 화면에 올라온 행들의 원화 환산 매출 합계. 위 주석 참고.
   *
   * 저장된 금액(`jobPriceKsum`)이 아니라 **지금 시점의 가치**(`jobPriceKrw`)를 더한다 — 아래
   * 금액 칸과 같은 값이어야 하고, 그 이유는 `krwToShow` 에 적혀 있다. 둘을 섞으면 칸의 합과
   * 바닥의 합계가 다르다.
   */
  const revenue = useMemo(
    () => decimalSum(rows.map((r) => krwToShow(r.jobPriceKrw, r.jobPriceKsum))),
    [rows],
  )

  const mayCreate = may(profile, NEOTMS_PERMISSION_JOB_CREATE)
  const mayUpdate = may(profile, NEOTMS_PERMISSION_JOB_UPDATE)
  const mayDelete = may(profile, NEOTMS_PERMISSION_JOB_DELETE)

  // 이 화면의 최근 검색어. scope 는 이 화면의 라우트 경로다.
  const recent = useRecentSearch('jobs')

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    // 제출이 곧 '이 말로 검색하겠다' 다. 입력 중에 기록하면 한 단어의 접두사들이
    // 다섯 칸을 모두 차지한다 — useRecentSearch 의 주석 참고.
    recent.record(draft.term)
    setFilters({ ...draft, field: draft.field === 'jobCode' ? '' : draft.field })
  }

  const onReset = () => {
    setDraft({
      field: 'jobCode',
      term: '',
      from: '',
      to: '',
      state: '',
      workCode: '',
      jobType: '',
      jobCategory: '',
      slang: '',
      elang: '',
    })
    resetFilters()
  }

  /**
   * 업무 구분을 바꾸면 쓰지 않게 된 조건을 **같이 비운다.**
   *
   * 비우지 않으면 숨겨진 조건이 계속 걸린다. MICE 를 고른 뒤 조회를 누르면 보이지 않는 출발어까지
   * 함께 나가고, 서버는 두 조건을 교집합으로 받으므로 결과가 0건이 된다 — 화면에는 "조건에 맞는
   * 작업이 없습니다" 만 남고, 걸려 있는 조건은 어디에도 보이지 않는다.
   */
  const onTypeChange = (value: string) => {
    setDraft((p) => {
      const next = { ...p, jobType: value }
      // '전체' 는 아무것도 비우지 않는다 — 두 칸이 모두 다시 보이므로 걸린 조건이 숨지 않는다.
      if (value.trim() === '') return next
      if (isLinguistic(value)) next.jobCategory = ''
      else {
        next.slang = ''
        next.elang = ''
      }
      return next
    })
  }

  const onDelete = async (row: JobRow) => {
    const label = row.jobName || row.jobCode
    if (
      !window.confirm(
        `${label} 작업을 삭제할까요?\n이 작업의 매출이 집계에서 빠집니다. PO 가 달려 있으면 삭제할 수 없습니다.`,
      )
    ) {
      return
    }
    await deleteJob.mutateAsync(row.id)
    setNotice(`${label} 작업을 삭제했습니다.`)
  }

  return (
    <div className={ui.page}>
      {/* 제목은 셸의 경로 표시줄이 들고 있다 — NeotmsApp.module.css 의 `.crumb` 주석. */}
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          프로젝트에 속한 작업(JOB)들의 목록입니다.
        </p>
        {mayCreate ? (
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => setEditing(null)}
          >
            <Icon name="plus" size={13} />
            작업 등록
          </button>
        ) : null}
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      <ErrorNotice error={deleteJob.error} />

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>{rows.length}건 표시</span>
          <span className={ui.spacer} />
          <span className={ui.hint}>
            총 {revenue.counted}건 매출 합계{' '}
            <Amount value={revenue.total} kind="revenue" />
            {revenue.skipped > 0 ? ` · 금액 미입력 ${revenue.skipped}건 제외` : ''}
          </span>
        </div>

        <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
          <DateKindToggle value={dateKind} onChange={(k) => setFilters({ dateKind: k === 'due' ? '' : k })} />

          <div className={ui.poDateRange}>
            <DateField id="jf-from" label={`${dateKind === 'start' ? '시작일' : '마감일'} 부터`} value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} />
            <DateField id="jf-to" label="까지" value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} />
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="jf-field">
              찾을 칸
            </label>
            <SearchFieldPick id="jf-field" value={draft.field} fields={SEARCH_FIELDS} onChange={(v) => setDraft((p) => ({ ...p, field: v }))} />
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="jf-q">
              검색어
            </label>
            <input
              id="jf-q"
              className={`${ui.input} ${ui.searchInput}`}
              type="search"
              placeholder={`${SEARCH_FIELDS.find((f) => f.value === draft.field)?.label ?? ''} 일부`}
              value={draft.term}
              onChange={(e) => setDraft((p) => ({ ...p, term: e.target.value }))}
              list="jf-q-recent"
              autoComplete="off"
            />
            <RecentSearchHints id="jf-q-recent" recent={recent} clearable={false} />
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="jf-state">
              진행 상태
            </label>
            <select
              id="jf-state"
              className={ui.select}
              value={draft.state}
              onChange={(e) => setDraft((p) => ({ ...p, state: e.target.value }))}
            >
              <option value="">전체</option>
              {codeOptions(JOB_STATES, draft.state).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="jf-work">
              작업 종류
            </label>
            {/*
             * 필터의 '전체' 는 빈 문자열이다. 등록 폼의 '선택 없음' 과 같은 값이지만 뜻이
             * 다르다 — 폼에서는 "값 없음으로 저장", 여기서는 "이 조건으로 좁히지 않음".
             */}
            <CodeSelect
              id="jf-work"
              domain={CODE_DOMAIN.WORK}
              value={draft.workCode}
              onChange={(v) => setDraft((p) => ({ ...p, workCode: v }))}
              placeholder="전체"
              silent
            />
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="jf-type">
              업무 구분
            </label>
            {/*
             * 이 화면에서 MICE·IMC 작업을 **찾을 수 있게 하는 칸이다.**
             *
             * 전에는 비언어 작업이 언어를 비워 둔 번역 작업으로 들어갔으니, 그걸 골라낼 조건이
             * 아예 없었다 — 언어가 빈 작업을 찾는 조건도 없고, 있었다 해도 그 결과에는 언어를
             * 적지 않은 번역 작업이 함께 걸렸다.
             */}
            <CodeSelect
              id="jf-type"
              domain={CODE_DOMAIN.JOBTYPE}
              value={draft.jobType}
              onChange={onTypeChange}
              placeholder="전체"
              silent
            />
          </div>

          {showCategoryFilter ? (
            <div className={ui.filterField}>
              <label className={ui.label} htmlFor="jf-category">
                업무 분류
              </label>
              <CodeSelect
                id="jf-category"
                domain={CODE_DOMAIN.JOBCAT}
                value={draft.jobCategory}
                onChange={(v) => setDraft((p) => ({ ...p, jobCategory: v }))}
                placeholder="전체"
                silent
              />
            </div>
          ) : null}

          {showLangFilters ? (
            <>
              <div className={ui.filterField}>
                <label className={ui.label} htmlFor="jf-slang">
                  출발어
                </label>
                {/*
                 * 자유 입력이었다. 필터에서 자유 입력은 저장을 깨뜨리지는 않지만 조용히 **0건**을
                 * 돌려준다 — '영어' 로 저장된 작업을 'English' 로 찾으면 결과가 없고, 화면은
                 * "검색한 작업이 없습니다" 라고만 말한다. 찾는 사람은 작업이 없다고 결론 낸다.
                 */}
                <LangCombo
                  id="jf-slang"
                  ariaLabel="출발어"
                  value={draft.slang}
                  onChange={(v) => setDraft((p) => ({ ...p, slang: v }))}
                  placeholder="전체"
                />
              </div>

              <div className={ui.filterField}>
                <label className={ui.label} htmlFor="jf-elang">
                  도착어
                </label>
                <LangCombo
                  id="jf-elang"
                  ariaLabel="도착어"
                  value={draft.elang}
                  onChange={(v) => setDraft((p) => ({ ...p, elang: v }))}
                  placeholder="전체"
                />
              </div>
            </>
          ) : null}

          <div className={ui.spacer} />

          {/* 검색 옆에 늘 [초기화] — PO 목록과 같게 (팀장님 2026-12-01). */}
          <div className={ui.poSearchActions}>
            <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
              검색
            </button>
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost}`}
              onClick={onReset}
              title={activeCount > 0 ? `걸린 조건 ${String(activeCount)}개를 모두 풉니다` : '검색 조건을 처음 상태로'}
            >
              초기화
            </button>
          </div>
        </form>

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                {/* 열 순서 (팀장님 2026-12-01): 작업코드 / 작업명 / 프로젝트 / 고객사 / 종류 / 담당PM / 출발어 / 도착어 / 물량 / 단가 / 총액. 끝 칸은 수정·삭제 단추. */}
                <th>작업코드</th>
                <th>작업명</th>
                <th>프로젝트</th>
                <th>고객사</th>
                <th>종류</th>
                <th>담당PM</th>
                <th>출발어</th>
                <th>도착어</th>
                <th>물량</th>
                <th>단가</th>
                <th>총액</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <TableState
                isLoading={jobsQuery.isLoading}
                error={jobsQuery.error}
                isEmpty={rows.length === 0}
                emptyText={
                  activeCount > 0
                    ? '조건에 맞는 작업이 없습니다.'
                    : '등록된 작업이 없습니다. 프로젝트를 먼저 만든 뒤 작업을 추가합니다.'
                }
                colSpan={12}
              />
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className={ui.cellMono}>{row.jobCode}</td>
                  <td>{row.jobName || '(이름 없음)'}</td>
                  <td>
                    <Link className={ui.btnLink} to={`/projects/${row.projectId}`} title={row.prjCode ?? undefined}>
                      {row.prjName || row.prjCode || '프로젝트'}
                    </Link>
                  </td>
                  <td className={ui.cellMuted}>{row.cusCodeName || '-'}</td>
                  <td>
                    <KindTag value={row.workCode} />
                  </td>
                  {/* 두 번 눌러 담당 PM 변경 — 그리는 것과 창은 `JobPmSwapModal` 에. */}
                  <InlinePickerCell
                    editable={mayUpdate}
                    title="두 번 눌러 담당 PM 변경"
                    onOpen={() => setSwappingPm(row)}
                  >
                    <JobPmName job={row} />
                  </InlinePickerCell>
                  {/*
                   * 출발어·도착어 (팀장님 2026-12-01 — 예전 '언어 페어 · 업무 분류' 한 칸을 나눔, jobLangCells).
                   * 두 번 누르면 예전처럼 업무 구분·언어를 바꾸는 창(`JobTypeSwapModal`).
                   */}
                  {jobLangCells(row, categoryName).map((text, i) => (
                    <InlinePickerCell
                      key={i}
                      editable={mayUpdate}
                      title="두 번 눌러 업무 구분·언어 변경"
                      className={ui.cellMuted}
                      onOpen={() => setSwappingType(row)}
                    >
                      {text}
                    </InlinePickerCell>
                  ))}
                  {/* 물량·단가: 비언어 작업은 서버가 null 을 주므로 '-' (db/012_job_pricing.sql). */}
                  <td className={ui.cellMuted}>
                    {row.jobVolume ? `${groupDigits(tidyWordVolume(row.jobVolume, row.unitCode ?? ''))} ${row.unitCode ?? ''}` : '-'}
                  </td>
                  <td className={ui.cellMuted}>
                    <Amount value={row.jobPrice} coinCode={row.coinCode} />
                  </td>
                  {/* 총액: 원화 매출(위 합계와 같은 값). 외화 작업이면 그 통화 합계를 아래 작게. */}
                  <td>
                    <Amount value={krwToShow(row.jobPriceKrw, row.jobPriceKsum)} kind="revenue" />
                    {row.coinCode && row.coinCode !== 'KRW' && row.jobPriceSum ? (
                      <div className={ui.cellMuted}>
                        <Amount value={row.jobPriceSum} coinCode={row.coinCode} />
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <div className={ui.rowActions}>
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
                          disabled={deleteJob.isPending}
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
          hasNextPage={!!jobsQuery.hasNextPage}
          isFetchingNextPage={jobsQuery.isFetchingNextPage}
          onClick={() => void jobsQuery.fetchNextPage()}
        />
      </div>

      {editing !== undefined ? (
        <JobFormModal job={editing} onClose={() => setEditing(undefined)} onSaved={setNotice} />
      ) : null}

      {swappingType ? (
        <JobTypeSwapModal
          job={swappingType}
          onClose={() => setSwappingType(null)}
          onSaved={setNotice}
        />
      ) : null}

      {swappingPm ? (
        <JobPmSwapModal
          job={swappingPm}
          onClose={() => setSwappingPm(null)}
          onSaved={setNotice}
        />
      ) : null}
    </div>
  )
}
