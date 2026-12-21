import { useState } from 'react'
import type { JobRow } from '@/apis/neotms.types'
import type { CodeText } from '@/apis/neotms.codes'
import { useCodeText } from '@/apis/queries/neotms.query'
import { useDeleteQuote, useQuotes } from '@/apis/quote.api'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { formatDate, formatDateTime } from '@/shared/utils/format'
import { formatMoney } from '@/shared/utils/money'
import ui from '@/shared/ui/ui.module.css'
import { tidyNumber } from '../projects/handoverState'
import { groupJobs } from '../projects/jobGroupSummary'

/**
 * [견적서 생성] (팀장님 2026-12-01) — 작업(하나·여럿) 또는 그룹(하나·여럿)을 골라 새 견적서를 만든다.
 * 이 프로젝트에 저장된 견적서가 있으면 위에 보여 주고, 눌러서 다시 연다.
 */
export function QuotePickModal(props: {
  projectId: string
  jobs: readonly JobRow[]
  initial: readonly string[]
  mayWrite: boolean
  onClose: () => void
  onCreate: (jobs: JobRow[]) => void
  onOpen: (quoteId: string) => void
  onNotice: (message: string) => void
}) {
  const quotes = useQuotes(props.projectId)
  /*
   * 업무 분류는 내부 코드가 아니라 이름으로 (QA-10, 2026-12-17). 언어와 단위도 같다 — 업무 분류만
   * 거치고 언어쌍·단위는 코드를 그대로 찍고 있었으므로, 같은 표의 옆 칸끼리 다르게 읽혔다.
   */
  const names = useCodeText()
  const langOf = (j: JobRow): string => langText(j, names)
  const remove = useDeleteQuote()
  const groups = groupJobs(props.jobs)
  const [tab, setTab] = useState<'jobs' | 'groups'>('jobs')
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(props.initial))
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null)

  const flip = (list: readonly string[]) =>
    setIds((prev) => {
      const next = new Set(prev)
      const all = list.every((id) => next.has(id))
      for (const id of list) {
        if (all) next.delete(id)
        else next.add(id)
      }
      return next
    })
  const picked = props.jobs.filter((j) => ids.has(j.id))
  const saved = quotes.data ?? []

  return (
    <Modal
      title="견적서"
      onClose={props.onClose}
      width={920}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={props.onClose}>
            닫기
          </button>
          {props.mayWrite ? (
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={picked.length === 0} onClick={() => props.onCreate(picked)}>
              새 견적서 만들기 ({picked.length}건)
            </button>
          ) : null}
        </>
      }
    >
      {quotes.error ? <ErrorNotice error={quotes.error} sticky /> : null}
      {saved.length > 0 ? (
        <>
          <p className={ui.hint}>저장된 견적서 — 누르면 엽니다.</p>
          <div className={ui.tableWrap} style={{ maxHeight: 180, marginBottom: 12 }}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>견적서</th>
                  <th>총합계</th>
                  <th>상태</th>
                  <th>만든 사람</th>
                  <th>마지막 수정</th>
                  {props.mayWrite ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {saved.map((q) => (
                  <tr key={q.id} style={{ cursor: 'pointer' }} onClick={() => props.onOpen(q.id)}>
                    <td>{q.title || '견적서'}</td>
                    <td>{formatMoney(q.total)}</td>
                    <td>{q.confirmed ? '확정' : '작성 중'}</td>
                    <td>{q.createdBy ?? '-'}</td>
                    <td>{formatDateTime(q.updatedAt ?? q.createdAt)}</td>
                    {props.mayWrite ? (
                      <td>
                        <button
                          type="button"
                          className={`${ui.btn} ${ui.btnSm}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            setDeleting({ id: q.id, title: q.title || '견적서' })
                          }}
                        >
                          삭제
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {props.mayWrite ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <span className={ui.jobTabs} role="tablist" aria-label="고르는 단위">
              <button type="button" role="tab" aria-selected={tab === 'jobs'} className={`${ui.jobTab} ${tab === 'jobs' ? ui.jobTabOn : ''}`} onClick={() => setTab('jobs')}>
                작업
              </button>
              <button type="button" role="tab" aria-selected={tab === 'groups'} className={`${ui.jobTab} ${tab === 'groups' ? ui.jobTabOn : ''}`} onClick={() => setTab('groups')}>
                그룹
              </button>
            </span>
            <span className={ui.hint}>새 견적서에 넣을 작업이나 그룹을 고르세요 (여러 개 가능). 고른 작업 {picked.length}건</span>
          </div>
          <div className={ui.tableWrap} style={{ maxHeight: 360 }}>
            <table className={ui.table}>
              <thead>
                {tab === 'jobs' ? (
                  <tr>
                    <th />
                    <th>작업 코드</th>
                    <th>그룹</th>
                    <th>작업명</th>
                    <th>언어</th>
                    <th>물량</th>
                    <th>시작일 → 마감일</th>
                  </tr>
                ) : (
                  <tr>
                    <th />
                    <th>그룹</th>
                    <th>작업코드</th>
                    <th>작업명</th>
                    <th>언어</th>
                    <th>물량</th>
                    <th>시작일 → 마감일</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {tab === 'jobs'
                  ? props.jobs.map((j) => (
                      <tr key={j.id} style={{ cursor: 'pointer' }} onClick={() => flip([j.id])}>
                        <td>
                          <input type="checkbox" checked={ids.has(j.id)} onChange={() => flip([j.id])} onClick={(e) => e.stopPropagation()} aria-label={`${j.jobCode} 고르기`} />
                        </td>
                        <td>{j.jobCode}</td>
                        <td>{j.jobGroup || '-'}</td>
                        <td>{j.jobName || '-'}</td>
                        <td>{langOf(j)}</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{volumeOf(j, names)}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{periodOf(j)}</td>
                      </tr>
                    ))
                  : groups.map((g) => {
                      const list = g.jobs.map((j) => j.id)
                      const all = list.every((id) => ids.has(id))
                      const some = !all && list.some((id) => ids.has(id))
                      return (
                        <tr key={g.code || 'none'} style={{ cursor: 'pointer' }} onClick={() => flip(list)}>
                          <td>
                            <input
                              type="checkbox"
                              checked={all}
                              ref={(el) => {
                                if (el) el.indeterminate = some
                              }}
                              onChange={() => flip(list)}
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`${g.code || '그룹 없음'} 고르기`}
                            />
                          </td>
                          <td>{g.code || '그룹 없음'}</td>
                          {/* 작업이 여럿이면 작업코드별로 줄을 나눈다. 작업코드·물량은 작업마다, 나머지는 겹치면 한 번만 (팀장님 2026-12-02). */}
                          <td>{lines(g.jobs.map((j) => j.jobCode), false)}</td>
                          <td>{lines(g.jobs.map((j) => j.jobName || '-'), true)}</td>
                          <td>{lines(g.jobs.map(langOf), true)}</td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{lines(g.jobs.map((j) => volumeOf(j, names)), false)}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{lines(g.jobs.map(periodOf), true)}</td>
                        </tr>
                      )
                    })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title="견적서 삭제"
          message={`'${deleting.title}' 견적서를 삭제할까요?`}
          confirmLabel="삭제"
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const d = deleting
            setDeleting(null)
            remove.mutate(d.id, {
              onSuccess: () => props.onNotice('견적서를 삭제했습니다.'),
              onError: (e) => props.onNotice(`견적서를 삭제하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`),
            })
          }}
        />
      ) : null}
    </Modal>
  )
}

/** 언어 — 출발어 → 도착어, 비언어 작업은 업무 분류. 셋 다 코드가 아니라 이름으로. */
const langText = (j: JobRow, names: CodeText): string =>
  j.jobSlang || j.jobElang ? names.pair(j.jobSlang, j.jobElang, { missing: '?' }) : names.name(j.jobCategory) || '-'
/** 물량 — 세 자리 쉼표, 소수는 0 이 아닐 때만 + 단위(이름). */
const volumeOf = (j: JobRow, names: CodeText): string =>
  j.jobVolume ? `${tidyNumber(j.jobVolume)} ${names.name(j.unitCode)}`.trim() : '-'
/** 시작일 → 마감일 — `12. 01(월) → 12. 05(금)`, 없는 쪽은 '-'. */
const periodOf = (j: JobRow): string => (j.jobSday || j.jobEday ? `${formatDate(j.jobSday)} → ${formatDate(j.jobEday)}` : '-')

/** 칸 안 여러 줄 — `unique` 면 같은 글은 한 번만. */
function lines(values: readonly string[], unique: boolean) {
  const list = unique ? [...new Set(values)] : values
  return list.map((v, i) => <div key={i}>{v}</div>)
}
