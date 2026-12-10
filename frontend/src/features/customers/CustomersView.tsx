import { Fragment, useMemo, useState, type FormEvent } from 'react'
import { useCustomers, useProfile } from '@/apis/queries/neotms.query'
import { useDeleteCustomer } from '@/apis/queries/neotms.mutation'
import type { CustomerRow } from '@/apis/neotms.types'
import { LIST_PAGE_SIZE } from '@/shared/config'
import { may } from '@/shared/permissions'
import {
  NEOTMS_PERMISSION_CUSTOMER_CREATE,
  NEOTMS_PERMISSION_CUSTOMER_DELETE,
  NEOTMS_PERMISSION_CUSTOMER_UPDATE,
} from '@/apis/neotms.authorities'
import { useUrlFilters } from '@/shared/hooks/useUrlFilters'
import { ErrorNotice, LoadMore, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import { ActiveChip } from '@/shared/ui/StatusChip'
import { useRecentSearch } from '@/shared/hooks/useRecentSearch'
import { RecentSearchHints } from '@/shared/ui/RecentSearchHints'
import ui from '@/shared/ui/ui.module.css'
import css from './customer.module.css'
import { ContactRegisterModal } from './ContactRegisterModal'
import { CustomerFormModal } from './CustomerFormModal'
import { CustomerPickModal } from './CustomerPickModal'
import { askConfirmText } from '@/shared/ui/dialogs'

/**
 * 고객사 목록.
 *
 * ## 검색은 서버가 한다
 *
 * 관리 콘솔의 계정 목록은 이미 받아 온 페이지 안에서 걸렀다. 거기는 계정이 수십 개였다. 고객사는
 * 수천 건이고 한 페이지가 50건이므로, 화면에서 거르면 "검색 결과가 없습니다 — 더 보기를 눌러
 * 보세요" 라는 말을 사용자에게 60번 하게 된다. 서버에 `q` 를 보내면 PGroonga 색인이
 * 전체에서 찾는다(두 글자 한글도 걸린다).
 *
 * ## 검색어는 주소에 있다
 *
 * `useUrlFilters` 가 `?q=` 로 들고 있으므로 새로고침·뒤로 가기·링크 공유가 모두 맞는다.
 * 입력 중인 글자는 별도의 로컬 상태이고, **Enter(또는 조회)에서만** 주소로 옮긴다 — 한 글자마다
 * 주소를 고치면 그만큼 쿼리가 나가고, 이 시스템의 비용은 사실상 그 호출 수다.
 */

/** 모듈 상수여야 한다 — 렌더마다 새 배열이면 `useUrlFilters` 의 메모가 매번 깨진다. */
const FILTER_KEYS = ['q'] as const
/** 표의 열 수 — 빈 표 안내와 펼친 담당자 줄이 같이 쓴다. */
const COLS = 7

export function CustomersView() {
  const { data: profile } = useProfile()
  const { filters, setFilters } = useUrlFilters(FILTER_KEYS)

  const [keyword, setKeyword] = useState(filters.q)
  const [editing, setEditing] = useState<CustomerRow | null | undefined>(undefined)
  /** [담당자 등록] 창 — 고른 고객사가 채워진 담당자 입력창 (팀장님 2026-12-10). */
  const [contactFor, setContactFor] = useState<CustomerRow | null>(null)
  /** 선택 열 — 한 번에 하나만 (팀장님 2026-12-02). */
  const [selectedId, setSelectedId] = useState<string | null>(null)
  /** [더보기] 로 담당자 목록을 펼친 고객사들. */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  /** 고르지 않고 [담당자 등록] 을 눌렀을 때 뜨는 고객사 고르기 창. */
  const [picking, setPicking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const customersQuery = useCustomers({ limit: LIST_PAGE_SIZE, q: filters.q || undefined })
  const deleteCustomer = useDeleteCustomer()

  const rows = useMemo(
    () => customersQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [customersQuery.data],
  )

  const mayCreate = may(profile, NEOTMS_PERMISSION_CUSTOMER_CREATE)
  const mayUpdate = may(profile, NEOTMS_PERMISSION_CUSTOMER_UPDATE)
  const mayDelete = may(profile, NEOTMS_PERMISSION_CUSTOMER_DELETE)

  // 이 화면의 최근 검색어. scope 는 이 화면의 라우트 경로다.
  const recent = useRecentSearch('customers')

  const openContacts = (row: CustomerRow) => setContactFor(row)
  const onContactRegister = () => {
    const row = rows.find((r) => r.id === selectedId)
    if (row) openContacts(row)
    else setPicking(true)
  }
  const toggleExpanded = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    // 제출이 곧 '이 말로 검색하겠다' 다. 입력 중에 기록하면 한 단어의 접두사들이
    // 다섯 칸을 모두 차지한다 — useRecentSearch 의 주석 참고.
    recent.record(keyword)
    setFilters({ q: keyword })
  }

  const onDelete = async (row: CustomerRow) => {
    const label = row.cusName || row.cusCode
    /*
     * 삭제는 되돌릴 수 없는 것처럼 묻는다 — 실제로는 서버가 `deleted` 플래그만 세우지만
     * (neotms.api.ts 주석), 화면에 복구 수단이 없으므로 사용자 입장에서는 영구 삭제다.
     * "복구할 수 있습니다" 라고 쓰면 가볍게 누르고, 복구를 요청할 곳이 없다.
     */
    if (!(await askConfirmText(`${label} 고객사를 삭제할까요?\n이 화면에서는 되돌릴 수 없습니다.`, { title: '고객사 삭제', confirmLabel: '삭제', tone: 'danger' }))) return
    await deleteCustomer.mutateAsync(row.id)
    setNotice(`${label} 고객사를 삭제했습니다.`)
  }

  return (
    <div className={ui.page}>
      {/* 제목은 셸의 경로 표시줄이 들고 있다 — NeotmsApp.module.css 의 `.crumb` 주석. */}
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          고객사 목록입니다. 고객사 정보를 조회하고, 고객사별 단가 및 요구사항 (사용하는 프로그램 종류 등)을 파악할 수 있습니다.
        </p>
        {/* 두 단추를 한 묶음으로 오른쪽 끝에 (팀장님 2026-12-02 — pageBar 가 칸을 양 끝으로 벌려 [고객사 등록] 이 가운데 떠 있었다). */}
        <span style={{ display: 'inline-flex', gap: 6, flex: 'none' }}>
        {mayCreate ? (
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => setEditing(null)}
          >
            <Icon name="plus" size={13} />
            고객사 등록
          </button>
        ) : null}
        {/* 담당자 등록 (팀장님 2026-12-02, 2026-12-10) — 고른 고객사가 채워진 담당자 입력창, 안 골랐으면 고객사 고르기 창부터. */}
        {mayUpdate ? (
          <button type="button" className={ui.btn} onClick={onContactRegister}>
            <Icon name="plus" size={13} />
            담당자 등록
          </button>
        ) : null}
        </span>
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      <ErrorNotice error={deleteCustomer.error} />

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>
            {rows.length}건 표시
            {/* 전체 건수는 서버가 주지 않는다. "표시" 라고 쓰는 이유다 — "건" 만 쓰면
                사용자는 그 숫자를 전체 고객사 수로 읽는다. */}
          </span>
          <form className={ui.toolbar} onSubmit={onSearch}>
            <input
              className={`${ui.input} ${ui.searchInput}`}
              type="search"
              id="cf-q"
              placeholder="고객사명 · 이메일 · 분야"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              list="cf-q-recent"
              autoComplete="off"
            />
            <RecentSearchHints id="cf-q-recent" recent={recent} />
            <button type="submit" className={ui.btn}>
              조회
            </button>
            {filters.q ? (
              <button
                type="button"
                className={`${ui.btn} ${ui.btnGhost}`}
                onClick={() => {
                  setKeyword('')
                  setFilters({ q: '' })
                }}
              >
                검색 해제
              </button>
            ) : null}
          </form>
        </div>

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                {/* 코드·국가·통화·최소 수주·분야 열은 뺐다 (팀장님 2026-12-02). */}
                <th style={{ width: 44 }}>선택</th>
                <th>고객사명</th>
                <th>담당자</th>
                <th>연락처</th>
                <th>이메일</th>
                <th>상태</th>
                <th>관리</th>
              </tr>
            </thead>
            <tbody>
              <TableState
                isLoading={customersQuery.isLoading}
                error={customersQuery.error}
                isEmpty={rows.length === 0}
                emptyText={
                  filters.q
                    ? `'${filters.q}' 로 찾은 고객사가 없습니다.`
                    : '등록된 고객사가 없습니다.'
                }
                colSpan={COLS}
              />
              {rows.map((row) => {
                const people = row.contacts ?? []
                const open = expanded.has(row.id) && people.length > 0
                return (
                <Fragment key={row.id}>
                <tr>
                  <td>
                    <input
                      type="checkbox"
                      checked={selectedId === row.id}
                      onChange={() => setSelectedId((cur) => (cur === row.id ? null : row.id))}
                      aria-label={`${row.cusName || row.cusCode} 선택`}
                    />
                  </td>
                  <td>{row.cusName || '-'}</td>
                  <td>
                    {people.length === 0 ? (
                      <span className={ui.cellMuted}>N/A</span>
                    ) : (
                      <>
                        {people[0]!.name || '-'}
                        {people.length > 1 ? ` 외 ${people.length - 1}명` : ''}
                        <button type="button" className={css.more} aria-expanded={open} onClick={() => toggleExpanded(row.id)}>
                          {open ? '접기' : '더보기'}
                        </button>
                      </>
                    )}
                  </td>
                  <td className={ui.cellMuted}>{row.cusPhone || '-'}</td>
                  <td className={ui.cellMuted}>{row.cusEmail || '-'}</td>
                  <td>
                    <ActiveChip active={row.active} on="거래 중" off="거래 종료" />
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
                          disabled={deleteCustomer.isPending}
                        >
                          삭제
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
                {open ? (
                  <tr className={css.subRow}>
                    <td colSpan={COLS}>
                      <table className={css.subList}>
                        <thead>
                          <tr>
                            <th>이름</th>
                            <th>부서</th>
                            <th>직책</th>
                            <th>연락처</th>
                            <th>핸드폰</th>
                            <th>이메일</th>
                            <th>비고</th>
                          </tr>
                        </thead>
                        <tbody>
                          {people.map((c) => (
                            <tr key={c.id ?? c.email ?? ''}>
                              <td>{c.name || '-'}</td>
                              <td>{c.dept || '-'}</td>
                              <td>{c.position || '-'}</td>
                              <td>{c.phone || '-'}</td>
                              <td>{c.mobile || '-'}</td>
                              <td>{c.email || '-'}</td>
                              <td>{c.note || '-'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                ) : null}
                </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>

        <LoadMore
          hasNextPage={!!customersQuery.hasNextPage}
          isFetchingNextPage={customersQuery.isFetchingNextPage}
          onClick={() => void customersQuery.fetchNextPage()}
        />
      </div>

      {/*
       * `editing` 의 세 상태를 구분한다: `undefined` 는 닫힘, `null` 은 신규, 값이 있으면 수정.
       * null 하나로 닫힘과 신규를 겸하게 만들면 신규 등록 모달을 열 수 없다.
       */}
      {editing !== undefined ? (
        <CustomerFormModal
          customer={editing}
          onClose={() => setEditing(undefined)}
          onSaved={setNotice}
        />
      ) : null}
      {picking ? (
        <CustomerPickModal
          onClose={() => setPicking(false)}
          onPick={(row) => {
            // 고르기 창에서 고른 고객사는 목록의 '선택' 으로 남기지 않는다 — 다음 [담당자 등록] 은 다시 고르기부터 (팀장님 2026-12-10).
            setPicking(false)
            openContacts(row)
          }}
        />
      ) : null}
      {contactFor ? (
        <ContactRegisterModal
          key={contactFor.id}
          customer={contactFor}
          onChangeCustomer={() => {
            setContactFor(null)
            setPicking(true)
          }}
          onClose={() => setContactFor(null)}
          onSaved={setNotice}
        />
      ) : null}
    </div>
  )
}

