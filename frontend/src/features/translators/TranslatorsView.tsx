import { useMemo, useState, type FormEvent } from 'react'
import { useCodeNames, useCodeText, useProfile, useTranslators } from '@/apis/queries/neotms.query'
import { useDeleteTranslator } from '@/apis/queries/neotms.mutation'
import { CODE_DOMAIN, codeOptions, COIN_CODES } from '@/apis/neotms.codes'
import type { TranslatorRow } from '@/apis/neotms.types'
import { LIST_PAGE_SIZE } from '@/shared/config'
import { useUrlFilters } from '@/shared/hooks/useUrlFilters'
import { may } from '@/shared/permissions'
import {
  NEOTMS_PERMISSION_TRANSLATOR_CREATE,
  NEOTMS_PERMISSION_TRANSLATOR_DELETE,
  NEOTMS_PERMISSION_TRANSLATOR_UPDATE,
} from '@/apis/neotms.authorities'
import { CodeSelect } from '@/shared/ui/CodeSelect'
import { ErrorNotice, LoadMore, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import { ActiveChip } from '@/shared/ui/StatusChip'
import { useRecentSearch } from '@/shared/hooks/useRecentSearch'
import { RecentSearchHints } from '@/shared/ui/RecentSearchHints'
import ui from '@/shared/ui/ui.module.css'
import { TranslatorFormModal } from './TranslatorFormModal'
import { askConfirmText } from '@/shared/ui/dialogs'

/**
 * 번역가 목록.
 *
 * ## 이 화면의 용도는 "검색" 이다
 *
 * 다른 목록은 "최근 것부터 훑어본다" 가 기본 동작이지만, 번역가 목록은 거의 항상 **배정할
 * 사람을 찾기 위해** 열린다 — 이 분야를 할 수 있고, 이 프로그램을 쓰고, 이 통화로 정산하는 사람.
 * 그래서 서버의 facet 필터(`field`·`upro`·`coin`·`workCon`)를 그대로 필터 바로 올린다. 이 네
 * 컬럼에는 복합 인덱스가 있다(db/003_indexes.sql 의 `ix_tran_facet`).
 *
 * 분야·사용 프로그램은 `sys_code` 코드값이고, 코드 목록 엔드포인트(`GET /api/v0/codes`)가
 * 생겼으므로 `CodeSelect` 드롭다운으로 고른다. 한때 이 주석은 '등급' 이라고 적고 "검색 조건이니
 * 틀린 값을 넣어도 결과가 비는 것뿐" 이라고 변명하고 있었는데, 둘 다 틀렸다. `upro` 는 등급이
 * 아니라 번역가가 쓰는 번역 프로그램이고, 조건이 틀렸을 때 비는 결과는 안전한 게 아니라 **가장
 * 위험한 실패**다 — 화면은 오류 없이 "0건" 을 보여 주고, 배정할 사람을 찾던 사람은 그런 번역가가
 * 없다고 결론 낸다.
 */

const FILTER_KEYS = ['q', 'field', 'upro', 'coin'] as const

export function TranslatorsView() {
  const { data: profile } = useProfile()
  const { filters, setFilters, resetFilters, activeCount } = useUrlFilters(FILTER_KEYS)

  /** 입력 중인 값. 주소로 옮기는 것은 '조회' 를 누를 때만 한다. */
  const [draft, setDraft] = useState({
    q: filters.q,
    field: filters.field,
    upro: filters.upro,
    coin: filters.coin,
  })
  const [editing, setEditing] = useState<TranslatorRow | null | undefined>(undefined)
  const [notice, setNotice] = useState<string | null>(null)

  const translatorsQuery = useTranslators({
    limit: LIST_PAGE_SIZE,
    q: filters.q || undefined,
    field: filters.field || undefined,
    upro: filters.upro || undefined,
    coin: filters.coin || undefined,
  })
  const deleteTranslator = useDeleteTranslator()

  /*
   * 분야 코드를 이름으로. 가능·불가 두 칸이 같은 `FIELD` 도메인을 쓰므로 함수 하나면 된다.
   *
   * 이 화면에서는 특히 불가 분야가 코드로 보이면 곤란하다. 그 칸은 "이 사람에게 맡기면 안 되는
   * 일" 을 배정 직전에 읽히려고 목록에 세운 것인데, `FIELD12` 는 읽고 판단할 수 있는 글자가
   * 아니다 — 읽을 수 없는 경고는 없는 경고와 같다.
   */
  const fieldName = useCodeNames(CODE_DOMAIN.FIELD)

  /*
   * 나머지 코드 칸들 — 사용 프로그램(UPRO) · 근무형태(WORKC) · 지급 기준(GIVE).
   *
   * 이 칸들은 코드값을 **그대로 찍고 있었다.** 씨드가 `code='프리랜서'` 로 넣던 동안에는 그게
   * 멀쩡해 보였고, 코드값을 `<DOMAIN>_0000NN` 으로 바로잡자(팀장님 2026-12-21) 목록에
   * `UPRO_000003 · WORKC_000001` 이 나타났다. 고친 것은 씨드가 아니라 씨드가 가리고 있던
   * 결함이다 — 자세한 것은 `codeText` 주석.
   *
   * 도메인별 훅을 세 번 부르지 않고 `useCodeText` 하나를 쓴다. 요청은 어차피 같은 하나이지만
   * (`useCodes`), 행마다 세 개의 클로저가 255행짜리 목록을 각자 훑는 것은 다른 비용이다.
   */
  const codeName = useCodeText()

  const rows = useMemo(
    () => translatorsQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [translatorsQuery.data],
  )

  const mayCreate = may(profile, NEOTMS_PERMISSION_TRANSLATOR_CREATE)
  const mayUpdate = may(profile, NEOTMS_PERMISSION_TRANSLATOR_UPDATE)
  const mayDelete = may(profile, NEOTMS_PERMISSION_TRANSLATOR_DELETE)

  // 이 화면의 최근 검색어. scope 는 이 화면의 라우트 경로다.
  const recent = useRecentSearch('translators')

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    // 제출이 곧 '이 말로 검색하겠다' 다. 입력 중에 기록하면 한 단어의 접두사들이
    // 다섯 칸을 모두 차지한다 — useRecentSearch 의 주석 참고.
    recent.record(draft.q)
    setFilters(draft)
  }

  const onReset = () => {
    setDraft({ q: '', field: '', upro: '', coin: '' })
    resetFilters()
  }

  const onDelete = async (row: TranslatorRow) => {
    const label = row.tranName || row.tranCode
    if (!(await askConfirmText(`${label} 번역가를 삭제할까요?\n삭제 후에는 되돌릴 수 없습니다.`, { title: '번역가 삭제', confirmLabel: '삭제', tone: 'danger' }))) return
    await deleteTranslator.mutateAsync(row.id)
    setNotice(`${label} 번역가를 삭제했습니다.`)
  }

  return (
    <div className={ui.page}>
      {/* 제목은 셸의 경로 표시줄이 들고 있다 — NeotmsApp.module.css 의 `.crumb` 주석. */}
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          번역 업무를 수행하는 번역가의 목록입니다.
        </p>
        {mayCreate ? (
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => setEditing(null)}
          >
            <Icon name="plus" size={13} />
            번역가 등록
          </button>
        ) : null}
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      <ErrorNotice error={deleteTranslator.error} />

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>{rows.length}건 표시</span>
        </div>

        {/* 필터 바는 카드 안에 둔다 — `.filterBar` 의 아래쪽 경계선이 표의 머리와 이어지도록
            만든 스타일이고, 카드 밖에 두면 떠 있는 회색 띠가 된다. */}
        <form className={ui.filterBar} onSubmit={onSearch}>
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="tf-q">
              검색어
            </label>
            <input
              id="tf-q"
              className={`${ui.input} ${ui.searchInput}`}
              type="search"
              placeholder="이름 · 이메일 · 다른 표기"
              value={draft.q}
              onChange={(e) => setDraft((p) => ({ ...p, q: e.target.value }))}
              list="tf-q-recent"
              autoComplete="off"
            />
            <RecentSearchHints id="tf-q-recent" recent={recent} />
          </div>

          {/* 필터에서도 드롭다운이어야 한다. 서버는 이 값을 `=` 로 비교하므로 자유 입력은
              오타 하나에 조용히 0건을 돌려주고, 찾는 사람은 "그런 번역가가 없다" 고 결론 낸다.
              `silent` 는 필터 바가 가로 배치라서 경고 문구가 입력칸 옆으로 밀려 나기 때문이다 —
              코드가 비어 있다는 안내는 등록 화면(TranslatorFormModal)에서 받는다. */}
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="tf-field">
              가능 분야
            </label>
            <CodeSelect
              id="tf-field"
              domain={CODE_DOMAIN.FIELD}
              value={draft.field}
              onChange={(v) => setDraft((p) => ({ ...p, field: v }))}
              placeholder="전체"
              silent
            />
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="tf-upro">
              사용 프로그램
            </label>
            <CodeSelect
              id="tf-upro"
              domain={CODE_DOMAIN.UPRO}
              value={draft.upro}
              onChange={(v) => setDraft((p) => ({ ...p, upro: v }))}
              placeholder="전체"
              silent
            />
          </div>

          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="tf-coin">
              정산 통화
            </label>
            <select
              id="tf-coin"
              className={ui.select}
              value={draft.coin}
              onChange={(e) => setDraft((p) => ({ ...p, coin: e.target.value }))}
            >
              <option value="">전체</option>
              {codeOptions(COIN_CODES, draft.coin).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div className={ui.spacer} />

          <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
            조회
          </button>
          {activeCount > 0 ? (
            <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={onReset}>
              조건 해제 ({activeCount})
            </button>
          ) : null}
        </form>

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>코드</th>
                <th>번역가명</th>
                <th>연락처</th>
                <th>사용 프로그램 · 근무형태</th>
                <th>가능 분야</th>
                <th>불가 분야</th>
                <th>정산</th>
                <th>상태</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <TableState
                isLoading={translatorsQuery.isLoading}
                error={translatorsQuery.error}
                isEmpty={rows.length === 0}
                emptyText={
                  activeCount > 0
                    ? '조건에 맞는 번역가가 없습니다. 조건을 줄여서 다시 조회해 보십시오.'
                    : '등록된 번역가가 없습니다.'
                }
                colSpan={9}
              />
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className={ui.cellMono}>{row.tranCode}</td>
                  <td>
                    <div>{row.tranName || '-'}</div>
                    {/*
                      * `tranDup` 은 이제 **주민등록번호**다(팀장님 2026-12-18, db/048).
                      * 옛 뜻('다른 표기')으로 이름 아래 같이 보여 주던 자리를 그대로 두었다 —
                      * 가리는 것은 따로 정하기로 했다. 지금은 값이 그대로 인쇄된다.
                      */}
                    {row.tranDup ? <div className={ui.cellMuted}>{row.tranDup}</div> : null}
                  </td>
                  <td className={ui.cellMuted}>
                    {row.tranEmail ? <div>{row.tranEmail}</div> : null}
                    {row.tranPhone ? <div>{row.tranPhone}</div> : null}
                    {!row.tranEmail && !row.tranPhone ? '-' : null}
                  </td>
                  <td className={ui.cellMuted}>
                    {[codeName.name(row.tranUpro), codeName.name(row.tranWorkCon)]
                      .filter(Boolean)
                      .join(' · ') || '-'}
                  </td>
                  <td className={ui.cellClamp}>{fieldName(row.tranField) || '-'}</td>
                  {/*
                   * 불가 분야를 목록에 세운다.
                   *
                   * 모달을 열어야 보이면 아무도 열지 않고, 맡기면 안 되는 분야의 일이 배정된다.
                   * 등록해 둔 정보가 배정 순간에 보이지 않으면 등록할 이유도 없다.
                   */}
                  <td className={ui.cellClamp}>
                    {row.tranUnfield ? (
                      <span className={`${ui.badge} ${ui.badgeWarn}`}>
                        {fieldName(row.tranUnfield)}
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                  {/*
                   * 정산 칸은 셋을 이어 붙인다: 통화 · 지급 방법 · 지급 기준.
                   *
                   * 통화(`tranCoin`)와 지급 방법(`tranGive`)은 **이름으로 바꾸지 않는다.** 통화는
                   * `sys_code` 가 아니라 `currency` 를 가리키고 `KRW` 가 곧 읽을 글자이며, 지급
                   * 방법은 외래키 없는 자유 입력이라 '계좌이체' 가 곧 저장된 값이다. 지급 기준만
                   * 코드값이므로 그것만 거친다 — 전부 `name()` 에 넣어도 못 찾은 값은 그대로
                   * 돌아오지만, 그러면 "왜 이 셋만 다르게 다루는가" 가 코드에서 사라진다.
                   */}
                  <td className={ui.cellMuted}>
                    {[row.tranCoin, row.tranGive, codeName.name(row.tranGiveBasis)]
                      .filter(Boolean)
                      .join(' · ') || '-'}
                    {row.tranCatUse ? (
                      <div>
                        <span className={ui.badge}>CAT</span>
                      </div>
                    ) : null}
                  </td>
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
                          disabled={deleteTranslator.isPending}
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
          hasNextPage={!!translatorsQuery.hasNextPage}
          isFetchingNextPage={translatorsQuery.isFetchingNextPage}
          onClick={() => void translatorsQuery.fetchNextPage()}
        />
      </div>

      {editing !== undefined ? (
        <TranslatorFormModal
          translator={editing}
          onClose={() => setEditing(undefined)}
          onSaved={setNotice}
        />
      ) : null}
    </div>
  )
}
