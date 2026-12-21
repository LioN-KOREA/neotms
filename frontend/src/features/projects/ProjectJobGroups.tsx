/**
 * 프로젝트 상세 — 작업 목록의 [그룹] 탭 (팀장님 2026-11-30).
 *
 * 작업 그룹(B6026 …)마다 한 줄로 모아 보여 주고, 줄을 누르면 그 자리에서 펼쳐져 그룹의 작업이 보인다.
 * 그룹이 없는 작업은 맨 아래 '그룹 없음' 한 줄로 모은다. 화면에서만 묶으므로 DB 는 그대로다.
 *
 * 단추:
 *   - [작업 그룹] 그룹을 둘 이상 고르면 합치기, 펼친 그룹 안에서 작업을 고르면 그 작업들만 새 그룹으로 분리
 *     (여러 그룹의 작업을 고르면 그 작업들을 합치기). 아무것도 안 골랐거나 그룹 하나면 조정 창.
 *   - [인계] 고른 그룹의 작업 전부(+ 고른 작업)를 인계 흐름으로.
 *   - 줄마다 [수정] (작업 등록창 모양으로 그룹 전체를 고친다) · [삭제] (그룹의 작업 전부).
 */
import { Fragment, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { JobRow } from '@/apis/neotms.types'
import { useCodeText } from '@/apis/queries/neotms.query'
import type { PmHandover } from '@/apis/pmsheet.api'
import { Amount } from '@/shared/ui/Amount'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { formatDate } from '@/shared/utils/format'
import { decimalSum, krwToShow } from '@/shared/utils/money'
import ui from '@/shared/ui/ui.module.css'
import { HandoverStateCell } from './HandoverStateCell'
import { tidyNumber } from './handoverState'
import { earliest, groupJobs, handoverSummary, langSummary, stateSummary, uniq } from './jobGroupSummary'

type Pending = { title: string; message: string; detail?: string; label: string; run: () => Promise<void> }

export function ProjectJobGroups(props: {
  jobs: readonly JobRow[]
  handoverOf: ReadonlyMap<string, PmHandover>
  poCountByJob: ReadonlyMap<string, number>
  mayUpdateJob: boolean
  mayDeleteJob: boolean
  mayHandover: boolean
  busy: boolean
  onMerge: (jobIds: string[]) => Promise<string>
  onSplit: (jobIds: string[]) => Promise<string>
  onOpenGroupModal: () => void
  onHandover: (jobIds: string[]) => void
  /** [견적서 생성] — 고른 그룹의 작업을 미리 고른 채로 견적서 고르기 창 (팀장님 2026-12-01). */
  onQuote: (jobIds: string[]) => void
  /** 분야 IMC 프로젝트는 견적서 생성 단추를 숨긴다 (팀장님 2026-12-07). */
  hideQuote?: boolean
  onEditGroup: (jobs: JobRow[]) => void
  onDeleteGroup: (jobs: JobRow[]) => void
  onEditJob: (job: JobRow) => void
  onNotice: (message: string) => void
  /** 작업 카드 머리글의 단추 자리 — 안내·[인계]·[작업 그룹] 을 여기에 그린다 (팀장님 2026-12-01: 탭을 바꿔도 단추가 제자리). */
  barEl: HTMLElement | null
}) {
  const groups = useMemo(() => groupJobs(props.jobs), [props.jobs])
  /* 언어쌍(그룹 줄의 요약과 작업 줄)과 단가 단위 — 셋 다 코드값이다. */
  const names = useCodeText()
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [pickedGroups, setPickedGroups] = useState<Set<string>>(new Set())
  const [pickedJobs, setPickedJobs] = useState<Set<string>>(new Set())
  const [pending, setPending] = useState<Pending | null>(null)
  const [running, setRunning] = useState(false)

  // 사라진 그룹·작업은 고른 것에서 뺀다 (합치기·삭제 뒤).
  const liveGroups = new Set(groups.map((g) => g.code))
  const liveJobs = new Set(props.jobs.map((j) => j.id))
  const selGroups = groups.filter((g) => pickedGroups.has(g.code) && liveGroups.has(g.code))
  const selJobs = props.jobs.filter((j) => pickedJobs.has(j.id) && liveJobs.has(j.id))

  const toggle = (set: Set<string>, key: string, apply: (next: Set<string>) => void) => {
    const next = new Set(set)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    apply(next)
  }
  const clear = () => {
    setPickedGroups(new Set())
    setPickedJobs(new Set())
  }

  /** 고른 그룹의 작업 전부 + 따로 고른 작업 (겹치지 않게). */
  const pickedIds = (): string[] => [...new Set([...selGroups.flatMap((g) => g.jobs.map((j) => j.id)), ...selJobs.map((j) => j.id)])]

  const fail = (e: unknown) => props.onNotice(`작업 그룹을 바꾸지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)

  const onGroupButton = () => {
    // 펼친 그룹 안에서 작업만 골랐다 → 한 그룹 안이면 분리, 여러 그룹에 걸치면 그 작업들을 합치기.
    if (selGroups.length === 0 && selJobs.length > 0) {
      const codes = uniq(selJobs.map((j) => j.jobGroup ?? '(없음)'))
      if (codes.length === 1) {
        const code = selJobs[0]!.jobGroup ?? ''
        const whole = groups.find((g) => g.code === code)?.jobs.length ?? 0
        if (code && selJobs.length >= whole) {
          props.onNotice('그룹의 작업을 전부 고르셨습니다. 분리할 작업만 골라 주세요.')
          return
        }
        setPending({
          title: '작업 그룹 분리',
          message: `고른 작업 ${String(selJobs.length)}건을 별도의 작업 그룹으로 분리하시겠습니까?`,
          detail: `${selJobs.map((j) => j.jobCode).join(', ')} — 지금 그룹 ${code || '없음'} → 새 그룹 코드를 받습니다.`,
          label: '분리',
          run: async () => {
            const res = await props.onSplit(selJobs.map((j) => j.id))
            props.onNotice(`작업 ${String(selJobs.length)}건을 새 작업 그룹 ${res} 으로 분리했습니다.`)
          },
        })
        return
      }
      setPending({
        title: '작업 그룹 합치기',
        message: `여러 그룹에서 고른 작업 ${String(selJobs.length)}건을 한 그룹으로 합치시겠습니까?`,
        detail: '그중 번호가 가장 낮은 그룹 코드로 합쳐집니다.',
        label: '합치기',
        run: async () => {
          const res = await props.onMerge(selJobs.map((j) => j.id))
          props.onNotice(`작업 ${String(selJobs.length)}건을 작업 그룹 ${res} 으로 합쳤습니다.`)
        },
      })
      return
    }
    // 그룹을 둘 이상 골랐다 → 그룹 통합.
    if (selGroups.length + (selJobs.length > 0 ? 1 : 0) >= 2) {
      const ids = pickedIds()
      setPending({
        title: '작업 그룹 통합',
        message: `고른 그룹 ${selGroups.map((g) => g.code || '없음').join(', ')}${selJobs.length > 0 ? ` 와 작업 ${String(selJobs.length)}건` : ''}을 한 그룹으로 합치시겠습니까?`,
        detail: `작업 ${String(ids.length)}건이 그중 번호가 가장 낮은 그룹 코드로 합쳐집니다.`,
        label: '통합',
        run: async () => {
          const res = await props.onMerge(ids)
          props.onNotice(`작업 ${String(ids.length)}건을 작업 그룹 ${res} 으로 합쳤습니다.`)
        },
      })
      return
    }
    props.onOpenGroupModal()
  }

  const run = async () => {
    if (!pending) return
    setRunning(true)
    try {
      await pending.run()
      clear()
    } catch (e) {
      fail(e)
    } finally {
      setRunning(false)
      setPending(null)
    }
  }

  return (
    <>
      {props.barEl
        ? createPortal(
            <>
              <span className={ui.hint} style={{ fontWeight: 400 }}>
                그룹 {String(groups.filter((g) => g.code).length)}개
                {selGroups.length + selJobs.length > 0
                  ? ` · ${selGroups.length > 0 ? `그룹 ${String(selGroups.length)}개` : ''}${selGroups.length > 0 && selJobs.length > 0 ? ' + ' : ''}${selJobs.length > 0 ? `작업 ${String(selJobs.length)}건` : ''} 선택`
                  : ' · 줄을 누르면 그룹의 작업이 펼쳐집니다'}
              </span>
              {props.mayHandover ? (
                <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => props.onHandover(pickedIds())} title="고른 그룹의 작업을 각 담당PM 에게 인계합니다">
                  인계
                </button>
              ) : null}
              {props.hideQuote ? null : (
                <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => props.onQuote(pickedIds())} title="작업이나 그룹을 골라 견적서를 만듭니다 · 저장된 견적서 열기">
                  견적서 생성
                </button>
              )}
              {props.mayUpdateJob ? (
                <button
                  type="button"
                  className={`${ui.btn} ${ui.btnSm}`}
                  disabled={props.busy}
                  onClick={onGroupButton}
                  title="그룹을 둘 이상 고르면 통합, 펼친 그룹 안에서 작업을 고르면 분리합니다"
                >
                  작업 그룹
                </button>
              ) : null}
            </>,
            props.barEl,
          )
        : null}
      <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th className={ui.cellCheck} />
              <th>JOB 그룹</th>
              <th>작업 수</th>
              <th>작업명</th>
              <th>언어 페어</th>
              <th>담당 PM</th>
              <th>매출(원화) 합</th>
              <th>PO</th>
              <th>마감일</th>
              <th>상태</th>
              <th>인계</th>
              <th>관리</th>
            </tr>
          </thead>
          <tbody>
            {groups.length === 0 ? (
              <tr>
                <td colSpan={12} className={ui.cellMuted}>
                  이 프로젝트에는 작업이 없습니다.
                </td>
              </tr>
            ) : null}
            {groups.map((g) => {
              const key = g.code
              const isOpen = open.has(key)
              const on = pickedGroups.has(key)
              const withPo = g.jobs.filter((j) => (props.poCountByJob.get(j.id) ?? 0) > 0).length
              const revenue = decimalSum(g.jobs.map((j) => krwToShow(j.jobPriceKrw, j.jobPriceKsum))).total
              const due = earliest(g.jobs)
              return (
                <Fragment key={key || '-'}>
                  <tr
                    className={`${on ? ui.rowSelected : ''} ${ui.groupRow}`}
                    onClick={() => toggle(open, key, setOpen)}
                    title={isOpen ? '눌러서 접기' : '눌러서 그룹의 작업 보기'}
                  >
                    <td className={ui.cellCheck} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`그룹 ${key || '없음'} 선택`}
                        checked={on}
                        onChange={() => toggle(pickedGroups, key, setPickedGroups)}
                      />
                    </td>
                    <td className={ui.cellMono}>
                      <span className={ui.groupCaret}>{isOpen ? '▾' : '▸'}</span> {key || '그룹 없음'}
                    </td>
                    <td>{g.jobs.length}건</td>
                    <td>{uniq(g.jobs.map((j) => j.jobName)).join(', ') || '-'}</td>
                    <td className={ui.cellMuted}>{langSummary(g.jobs, names) || '-'}</td>
                    <td>{uniq(g.jobs.map((j) => j.jobPmName)).join(', ') || '-'}</td>
                    <td>
                      <Amount value={revenue} kind="revenue" />
                    </td>
                    <td>
                      <span className={`${ui.badge} ${withPo < g.jobs.length ? ui.badgeWarn : ''}`}>
                        {withPo}/{g.jobs.length}
                      </span>
                    </td>
                    <td className={ui.cellMuted}>{due ? formatDate(due) : '-'}</td>
                    <td className={ui.cellMuted}>{stateSummary(g.jobs)}</td>
                    <td className={ui.cellMuted}>{handoverSummary(g.jobs, props.handoverOf)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {key ? (
                        <div className={ui.rowActions}>
                          {props.mayUpdateJob ? (
                            <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`} onClick={() => props.onEditGroup(g.jobs)}>
                              수정
                            </button>
                          ) : null}
                          {props.mayDeleteJob ? (
                            <button type="button" className={`${ui.btn} ${ui.btnDanger} ${ui.btnSm}`} disabled={props.busy} onClick={() => props.onDeleteGroup(g.jobs)}>
                              삭제
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                  {isOpen
                    ? g.jobs.map((j) => {
                        const jOn = pickedJobs.has(j.id) || on
                        const po = props.poCountByJob.get(j.id) ?? 0
                        return (
                          <tr key={j.id} className={`${jOn ? ui.rowSelected : ''} ${ui.groupChild}`}>
                            <td className={ui.cellCheck}>
                              <input
                                type="checkbox"
                                aria-label={`${j.jobCode} 선택`}
                                checked={jOn}
                                disabled={on}
                                onChange={() => toggle(pickedJobs, j.id, setPickedJobs)}
                              />
                            </td>
                            <td className={ui.cellMono}>└ {j.jobCode}</td>
                            <td />
                            <td>{j.jobName || '-'}</td>
                            <td className={ui.cellMuted}>{names.pair(j.jobSlang, j.jobElang) || '-'}</td>
                            <td>{j.jobPmName || '-'}</td>
                            <td>
                              <Amount value={krwToShow(j.jobPriceKrw, j.jobPriceKsum)} kind="revenue" />
                              <div className={ui.cellMuted}>
                                {tidyNumber(j.jobVolume) || ''} {j.jobVolume ? names.name(j.unitCode) : ''}
                              </div>
                            </td>
                            <td>{po > 0 ? <span className={ui.badge}>{po}건</span> : <span className={`${ui.badge} ${ui.badgeWarn}`}>없음</span>}</td>
                            <td className={ui.cellMuted}>{j.jobEday ? formatDate(j.jobEday) : '-'}</td>
                            <td className={ui.cellMuted}>{j.jobState || '-'}</td>
                            <HandoverStateCell handover={props.handoverOf.get(j.id)} jobLabel={`${j.jobCode} ${j.jobName ?? ''}`.trim()} />
                            <td>
                              {props.mayUpdateJob ? (
                                <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`} onClick={() => props.onEditJob(j)}>
                                  수정
                                </button>
                              ) : null}
                            </td>
                          </tr>
                        )
                      })
                    : null}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>

      {pending ? (
        <ConfirmDialog
          title={pending.title}
          message={pending.message}
          detail={pending.detail}
          confirmLabel={pending.label}
          pending={running}
          onCancel={() => setPending(null)}
          onConfirm={() => void run()}
        />
      ) : null}
    </>
  )
}
