import { useState } from 'react'
import { useCustomers } from '@/apis/queries/neotms.query'
import type { CustomerRow } from '@/apis/neotms.types'
import { LIST_PAGE_SIZE } from '@/shared/config'
import { LoadMore, TableState } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { ActiveChip } from '@/shared/ui/StatusChip'
import ui from '@/shared/ui/ui.module.css'

/**
 * [담당자 등록] 을 고객사를 고르지 않고 눌렀을 때 (팀장님 2026-12-02) — 고객사 목록에서 하나를 고르면
 * 그 고객사의 수정창(담당자 입력줄)으로 넘어간다.
 */
export function CustomerPickModal(props: { onClose: () => void; onPick: (row: CustomerRow) => void; title?: string; hint?: string; initial?: string }) {
  const [keyword, setKeyword] = useState(props.initial ?? '')
  const [q, setQ] = useState((props.initial ?? '').trim())
  const list = useCustomers({ limit: LIST_PAGE_SIZE, q: q || undefined })
  const rows = list.data?.pages.flatMap((p) => p.items) ?? []
  return (
    <Modal title={props.title ?? '담당자 등록 — 고객사 고르기'} onClose={props.onClose} width={640}>
      <form
        className={ui.toolbar}
        style={{ marginBottom: 8 }}
        onSubmit={(e) => {
          e.preventDefault()
          setQ(keyword.trim())
        }}
      >
        <input
          className={`${ui.input} ${ui.searchInput}`}
          type="search"
          placeholder="고객사명 · 이메일"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          autoFocus
        />
        <button type="submit" className={ui.btn}>
          조회
        </button>
      </form>
      <p className={ui.hint}>{props.hint ?? '담당자를 등록할 고객사를 누르세요.'}</p>
      <div className={ui.tableWrap} style={{ maxHeight: 420 }}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>고객사명</th>
              <th>담당자</th>
              <th>상태</th>
            </tr>
          </thead>
          <tbody>
            <TableState isLoading={list.isLoading} error={list.error} isEmpty={rows.length === 0} emptyText="찾은 고객사가 없습니다." colSpan={3} />
            {rows.map((row) => (
              <tr key={row.id} style={{ cursor: 'pointer' }} onClick={() => props.onPick(row)}>
                <td>{row.cusName || row.cusCode}</td>
                <td className={ui.cellMuted}>{(row.contacts ?? []).length}명</td>
                <td>
                  <ActiveChip active={row.active} on="거래 중" off="거래 종료" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore hasNextPage={!!list.hasNextPage} isFetchingNextPage={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} />
    </Modal>
  )
}
