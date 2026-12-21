/**
 * [템플릿 프로젝트 생성] (팀장님 2026-12-18) — 옛 TMS '주간 프로젝트 생성' 이식. 업무 > 프로젝트 [조회] 왼쪽 단추.
 *
 *   1. 날짜 — 시작일·며칠 분량·총괄 PM (토·일 자동 제외)
 *   2. 템플릿 — 카드로 고르기 (주간 6종은 처음부터 선택, 선택 전용은 직접 켠다)
 *   3. 확인 — 날짜 × 템플릿 표. 이름을 못 찾은 줄은 빨갛게, 이미 있는 프로젝트는 '건너뜀'
 *   4. 결과 — 줄마다 진행, 프로젝트·작업·PO 코드(링크), 엑셀 내려받기, 실패한 줄만 다시
 *
 * 새 서버 API 없이 기존 프로젝트·작업·PO·승인 API 를 차례로 부른다 — 핵심은 `templateRun.ts`.
 * PO 는 자동 승인한다 (PO 승인 권한이 필요).
 */
import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { approvePurchaseOrder, createJob, createProject, createPurchaseOrder, fetchCustomers, fetchJobs, fetchProjects, fetchPurchaseOrders, fetchTranslatorRates, fetchTranslators } from '@/apis/neotms.api'
import { useCodes, useStaff } from '@/apis/queries/neotms.query'
import { projectTemplateKeys, updateProjectTemplate, useProjectTemplates, type ProjectTemplate } from '@/apis/projectTemplate.api'
import { downloadBlob } from '@/features/quotes/quoteXlsx'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { TemplateEditorModal } from './TemplateEditorModal'
import { buildTemplateResultXlsx, statusLabel } from './templateResultXlsx'
import { checkTemplate, newCache, norm, newTaskResult, nextWorkday, projectNameOf, runTask, WEEKDAY_KO, weekdayOf, workdaysFrom, type RunContext, type TaskResult, type TemplateApi, type TemplateCheck } from './templateRun'

const API: TemplateApi = {
  searchCustomers: (name) => fetchCustomers({ q: name, limit: 50 }),
  searchTranslators: (name) => fetchTranslators({ q: name, limit: 50 }),
  translatorRates: (id) => fetchTranslatorRates(id),
  findProjects: (name) => fetchProjects({ searchField: 'prjName', searchTerm: name, limit: 50 }),
  createProject: (input) => createProject(input),
  jobsOf: (projectId) => fetchJobs({ projectId, limit: 50 }),
  createJob: (input) => createJob(input),
  posOf: (jobId) => fetchPurchaseOrders({ jobId, limit: 100 }),
  createPo: (input) => createPurchaseOrder(input),
  approvePo: (id) => approvePurchaseOrder(id, { approved: true }),
}

const dayLabel = (d: string) => `${d.slice(5)}(${WEEKDAY_KO[weekdayOf(d)]})`
const chip = (bg: string, fg: string): React.CSSProperties => ({ display: 'inline-block', padding: '1px 7px', borderRadius: 10, fontSize: 11, background: bg, color: fg, marginRight: 4 })
const taskKey = (date: string, id: string) => `${date}|${id}`

/** 템플릿에 적힌 직원 이름을 못 찾았을 때 — 누구로 할지 고르게 한다 (팀장님 2026-12-21). */
interface FixAsk {
  leads: string[]
  sales: string[]
}
const SKIP = '__skip__'

function StaffFixModal({ ask, staff, onCancel, onSubmit }: { ask: FixAsk; staff: readonly { id: string; name: string }[]; onCancel: () => void; onSubmit: (lead: Map<string, string>, sales: Map<string, string>, saveTemplate: boolean) => void }) {
  const [lead, setLead] = useState<Record<string, string>>({})
  const [sales, setSales] = useState<Record<string, string>>({})
  const [save, setSave] = useState(false)
  const ready = ask.leads.every((n) => lead[n])
  const options = staff.map((st) => (
    <option key={st.id} value={st.id}>
      {st.name}
    </option>
  ))
  return (
    <Modal
      title="직원을 찾지 못했습니다"
      width={520}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onCancel}>
            그냥 넘어가기
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            disabled={!ready}
            onClick={() =>
              onSubmit(
                new Map(ask.leads.map((n) => [norm(n), lead[n]!])),
                new Map(ask.sales.map((n) => [norm(n), (sales[n] ?? SKIP) === SKIP ? '' : sales[n]!])),
                save,
              )
            }
          >
            확인
          </button>
        </>
      }
    >
      <p className={ui.hint}>템플릿에 적힌 이름이 직원 목록에 없습니다. 대신 쓸 직원을 골라 주세요.</p>
      {ask.leads.map((n) => (
        <div key={`l-${n}`} className={ui.field} style={{ marginTop: 10 }}>
          <label className={ui.label} htmlFor={`fx-l-${n}`}>
            총괄 PM '{n}' →
          </label>
          <select id={`fx-l-${n}`} className={ui.select} value={lead[n] ?? ''} onChange={(e) => setLead({ ...lead, [n]: e.target.value })}>
            <option value="">직원 선택</option>
            {options}
          </select>
        </div>
      ))}
      {ask.sales.map((n) => (
        <div key={`s-${n}`} className={ui.field} style={{ marginTop: 10 }}>
          <label className={ui.label} htmlFor={`fx-s-${n}`}>
            담당영업 '{n}' →
          </label>
          <select id={`fx-s-${n}`} className={ui.select} value={sales[n] ?? SKIP} onChange={(e) => setSales({ ...sales, [n]: e.target.value })}>
            <option value={SKIP}>비워 두고 진행</option>
            {options}
          </select>
        </div>
      ))}
      <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginTop: 14, fontSize: 12 }}>
        <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} /> 이번에 고른 템플릿에도 이 이름을 저장 (다음부터 묻지 않음)
      </label>
    </Modal>
  )
}

export function TemplateProjectModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const templates = useProjectTemplates()
  const codes = useCodes().data?.items
  const staff = useStaff().data?.items

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [start, setStart] = useState(() => nextWorkday(todayKst()))
  const [count, setCount] = useState(1)
  const [leadPmId, setLeadPmId] = useState('')
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [editor, setEditor] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [checks, setChecks] = useState<Map<string, TemplateCheck>>(new Map())
  const [existing, setExisting] = useState<Map<string, boolean>>(new Map())
  const [checking, setChecking] = useState(false)
  const [fixLead, setFixLead] = useState<Map<string, string>>(new Map())
  const [fixSales, setFixSales] = useState<Map<string, string>>(new Map())
  const [fixAsk, setFixAsk] = useState<FixAsk | null>(null)
  const [results, setResults] = useState<TaskResult[]>([])
  const [running, setRunning] = useState(false)
  const ctxRef = useRef<RunContext | null>(null)

  const all = (templates.data?.items ?? []).filter((t) => t.active)
  const sel = picked ?? new Set(all.filter((t) => t.group === 'weekly').map((t) => t.id))
  const chosen = all.filter((t) => sel.has(t.id))
  const days = useMemo(() => workdaysFrom(start, count), [start, count])
  const tasks = days.flatMap((d) => chosen.map((t) => ({ date: d, t })))

  const makeCtx = (fl: Map<string, string> = fixLead, fs: Map<string, string> = fixSales): RunContext => ({ api: API, codes: codes ?? [], staff: staff ?? [], leadPmId: leadPmId || null, fixLead: fl, fixSales: fs, cache: newCache() })

  const toggle = (id: string) =>
    setPicked(() => {
      const next = new Set(sel)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const goConfirm = async (fl: Map<string, string> = fixLead, fs: Map<string, string> = fixSales, noAsk = false) => {
    setError(null)
    setChecking(true)
    try {
      const ctx = makeCtx(fl, fs)
      ctxRef.current = ctx
      const nextChecks = new Map<string, TemplateCheck>()
      for (const t of chosen) nextChecks.set(t.id, await checkTemplate(ctx, t))
      const nextExisting = new Map<string, boolean>()
      for (const { date, t } of tasks) {
        const name = projectNameOf(t.nameFmt, date)
        const found = await API.findProjects(name)
        nextExisting.set(taskKey(date, t.id), found.items.some((p) => (p.prjName ?? '').trim() === name))
      }
      const uniq = (xs: (string | null)[]) => [...new Map(xs.filter((x): x is string => !!x).map((x) => [norm(x), x])).values()]
      const leads = uniq([...nextChecks.values()].map((c) => c.missingLead))
      const sales = uniq([...nextChecks.values()].map((c) => c.missingSales))
      if (!noAsk && (leads.length > 0 || sales.length > 0)) {
        setFixAsk({ leads, sales })
        return
      }
      setChecks(nextChecks)
      setExisting(nextExisting)
      setStep(3)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setChecking(false)
    }
  }

  /** 고르는 창에서 [확인] — 고른 직원으로 다시 확인하고, 체크했으면 이번에 고른 템플릿의 이름도 고쳐 저장한다. */
  const applyFix = async (fl: Map<string, string>, fs: Map<string, string>, saveTemplate: boolean) => {
    setFixAsk(null)
    setFixLead(fl)
    setFixSales(fs)
    if (saveTemplate) {
      try {
        const nameOf = (id: string) => (staff ?? []).find((x) => x.id === id)?.name ?? null
        for (const t of chosen) {
          const lid = fl.get(norm(t.leadPmName))
          const sid = t.salesName ? fs.get(norm(t.salesName)) : undefined
          const patch: { leadPmName?: string | null; salesName?: string | null } = {}
          if (lid) patch.leadPmName = nameOf(lid)
          if (sid !== undefined) patch.salesName = sid ? nameOf(sid) : null
          if (Object.keys(patch).length > 0) await updateProjectTemplate(t.id, patch)
        }
        await qc.invalidateQueries({ queryKey: projectTemplateKeys.all })
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }
    await goConfirm(fl, fs, true)
  }

  /** ids 가 있으면 그 줄만(다시 시도), 없으면 전부. */
  const run = async (only?: Set<string>) => {
    setError(null)
    setRunning(true)
    setStep(4)
    const ctx = ctxRef.current ?? makeCtx()
    ctx.cache = newCache() // 다시 돌릴 때는 이름·단가표를 새로 읽는다 (그 사이 고쳤을 수 있다)
    ctx.leadPmId = leadPmId || null
    let rows = only ? results : tasks.map(({ date, t }) => newTaskResult(date, t))
    if (!only) setResults(rows)
    const byId = new Map(all.map((t) => [t.id, t]))
    const put = (r: TaskResult) => {
      rows = rows.map((x) => (x.date === r.date && x.templateId === r.templateId ? r : x))
      setResults(rows)
    }
    for (const r of [...rows]) {
      if (only && !only.has(taskKey(r.date, r.templateId))) continue
      const t = byId.get(r.templateId)
      if (!t) continue
      await runTask(ctx, t, r, put)
    }
    setRunning(false)
    void qc.invalidateQueries()
  }

  const download = async () => {
    try {
      downloadBlob(await buildTemplateResultXlsx(results), `템플릿 프로젝트 생성_${todayKst()}.xlsx`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const failed = results.filter((r) => r.status === 'failed')
  const doneCount = results.filter((r) => r.status === 'done' || r.status === 'failed').length
  const blocked = tasks.filter(({ t }) => checks.get(t.id) && !checks.get(t.id)!.ok).length

  const titles = ['날짜', '템플릿', '확인', '결과']
  const footer =
    step === 1 ? (
      <>
        <button type="button" className={ui.btn} onClick={onClose}>
          취소
        </button>
        <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={days.length === 0} onClick={() => setStep(2)}>
          다음 ›
        </button>
      </>
    ) : step === 2 ? (
      <>
        <button type="button" className={ui.btn} onClick={() => setStep(1)}>
          ‹ 이전
        </button>
        <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={chosen.length === 0 || checking} onClick={() => void goConfirm()}>
          {checking ? '확인 중…' : '다음 ›'}
        </button>
      </>
    ) : step === 3 ? (
      <>
        <button type="button" className={ui.btn} onClick={() => setStep(2)}>
          ‹ 이전
        </button>
        <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={tasks.length === 0} onClick={() => void run()}>
          {`만들기 시작 (${String(tasks.length - blocked)}개${blocked ? `, 막힌 ${String(blocked)}개 제외` : ''})`}
        </button>
      </>
    ) : (
      <>
        <button type="button" className={ui.btn} disabled={running || results.length === 0} onClick={() => void download()}>
          엑셀 내려받기
        </button>
        {failed.length > 0 ? (
          <button type="button" className={ui.btn} disabled={running} onClick={() => void run(new Set(failed.map((r) => taskKey(r.date, r.templateId))))}>
            실패한 줄만 다시 ({failed.length})
          </button>
        ) : null}
        <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={running} onClick={onClose}>
          닫기
        </button>
      </>
    )

  return (
    <>
      <Modal title={`템플릿 프로젝트 생성 — ${String(step)}/4 ${titles[step - 1]}`} width={860} onClose={running ? () => undefined : onClose} footer={footer}>
        <ErrorNotice error={templates.error ?? error} />

        {step === 1 ? (
          <div>
            <div className={ui.formGrid}>
              <DateField id="tp-start" label="시작일" value={start} onChange={(v) => v && setStart(v)} />
              <div className={ui.field}>
                <label className={ui.label} htmlFor="tp-count">
                  며칠 분량 (평일만)
                </label>
                <select id="tp-count" className={ui.select} value={count} onChange={(e) => setCount(Number(e.target.value))}>
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}일
                    </option>
                  ))}
                </select>
              </div>
              <div className={ui.field}>
                <label className={ui.label} htmlFor="tp-lead">
                  총괄 PM
                </label>
                <select id="tp-lead" className={ui.select} value={leadPmId} onChange={(e) => setLeadPmId(e.target.value)}>
                  <option value="">템플릿에 적힌 이름대로</option>
                  {(staff ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className={ui.hint} style={{ marginTop: 12 }}>
              만들 날짜 (토·일은 자동으로 뺍니다):
            </p>
            <div style={{ marginTop: 4 }}>
              {days.map((d) => (
                <span key={d} style={chip('#eef0f3', '#333')}>
                  {d} ({WEEKDAY_KO[weekdayOf(d)]})
                </span>
              ))}
            </div>
            <p style={{ marginTop: 14 }}>
              <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => setEditor(true)}>
                템플릿 편집
              </button>
            </p>
          </div>
        ) : null}

        {step === 2 ? (
          <div>
            <p className={ui.hint}>만들 템플릿을 고르세요. 주간 템플릿은 처음부터 선택돼 있고, 선택 전용은 직접 켭니다.</p>
            {templates.isLoading ? <p>불러오는 중…</p> : null}
            {(['weekly', 'extra'] as const).map((g) => (
              <div key={g} style={{ marginTop: 10 }}>
                <strong style={{ fontSize: 12 }}>{g === 'weekly' ? '주간 템플릿' : '선택 전용'}</strong>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 8, marginTop: 6 }}>
                  {all
                    .filter((t) => t.group === g)
                    .map((t) => (
                      <TemplateCard key={t.id} t={t} on={sel.has(t.id)} date={days[0] ?? start} onToggle={() => toggle(t.id)} />
                    ))}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {step === 3 ? (
          <div>
            <p className={ui.hint}>
              날짜 {days.length}일 × 템플릿 {chosen.length}개 = {tasks.length}개. 빨간 줄은 이름을 못 찾아 만들 수 없고, '이미 있음' 은 프로젝트를 건너뛰고 모자란 PO 만 채웁니다.
            </p>
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th>날짜</th>
                    <th>템플릿</th>
                    <th>프로젝트명</th>
                    <th>PO</th>
                    <th>확인</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map(({ date, t }) => {
                    const c = checks.get(t.id)
                    const had = existing.get(taskKey(date, t.id))
                    return (
                      <tr key={taskKey(date, t.id)} style={c && !c.ok ? { background: '#fdecec' } : undefined}>
                        <td>{dayLabel(date)}</td>
                        <td>{t.label}</td>
                        <td className={ui.cellMono}>{projectNameOf(t.nameFmt, date)}</td>
                        <td>{t.poLines.length}</td>
                        <td>
                          {had ? <span style={chip('#e8eefc', '#1f4fb4')}>이미 있음 — 건너뜀</span> : null}
                          {c && !c.ok ? <span style={{ color: '#b3261e' }}>{c.errors.join(' ')}</span> : null}
                          {c?.warnings.map((w) => (
                            <div key={w} className={ui.hintWarn}>
                              {w}
                            </div>
                          ))}
                          {c?.ok && !had && c.warnings.length === 0 ? '✓' : null}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {step === 4 ? (
          <div>
            <p className={ui.hint}>
              {running ? `만드는 중… ${String(doneCount)}/${String(results.length)} (창을 닫지 마세요)` : `끝났습니다 — 성공 ${String(results.length - failed.length)}, 실패 ${String(failed.length)}`}
            </p>
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th>날짜</th>
                    <th>템플릿</th>
                    <th>프로젝트</th>
                    <th>작업</th>
                    <th>PO</th>
                    <th>결과</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={taskKey(r.date, r.templateId)}>
                      <td>{dayLabel(r.date)}</td>
                      <td>{r.templateLabel}</td>
                      <td className={ui.cellMono}>
                        {r.projectId ? (
                          <Link className={ui.btnLink} to={`/projects/${r.projectId}`} onClick={onClose}>
                            {r.projectCode}
                          </Link>
                        ) : (
                          '-'
                        )}
                        <div className={ui.hint}>{r.projectName}</div>
                      </td>
                      <td className={ui.cellMono}>{r.jobCode ?? '-'}</td>
                      <td>
                        {r.poCodes.length > 0 ? `${String(r.poCodes.length)}개 (새로 ${String(r.poCreated)}, 승인 ${String(r.poApproved)})` : '-'}
                      </td>
                      <td>
                        {r.status === 'running' ? <span style={chip('#fff3d6', '#9a6b00')}>{r.step}…</span> : null}
                        {r.status === 'pending' ? <span style={chip('#eef0f3', '#555')}>대기</span> : null}
                        {r.status === 'done' ? <span style={chip('#e2f3e6', '#1e7b34')}>{statusLabel(r)}</span> : null}
                        {r.status === 'failed' ? <span style={chip('#fde4e4', '#b3261e')}>실패</span> : null}
                        {r.error ? <div style={{ color: '#b3261e', fontSize: 11 }}>{r.error}</div> : null}
                        {r.warnings.map((w) => (
                          <div key={w} className={ui.hintWarn}>
                            {w}
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </Modal>
      {fixAsk ? (
        <StaffFixModal
          ask={fixAsk}
          staff={staff ?? []}
          onCancel={() => {
            setFixAsk(null)
            void goConfirm(fixLead, fixSales, true)
          }}
          onSubmit={(fl, fs, sv) => void applyFix(fl, fs, sv)}
        />
      ) : null}
      {fixAsk ? (
        <StaffFixModal
          ask={fixAsk}
          staff={staff ?? []}
          onCancel={() => {
            setFixAsk(null)
            void goConfirm(fixLead, fixSales, true)
          }}
          onSubmit={(fl, fs, sv) => void applyFix(fl, fs, sv)}
        />
      ) : null}
      {editor ? <TemplateEditorModal onClose={() => setEditor(false)} /> : null}
    </>
  )
}

function TemplateCard({ t, on, date, onToggle }: { t: ProjectTemplate; on: boolean; date: string; onToggle: () => void }) {
  const translators = [...new Set(t.poLines.map((l) => l.translator))]
  return (
    <label
      style={{ display: 'block', border: `1px solid ${on ? '#EC9820' : '#d6d9de'}`, background: on ? '#fff8ec' : '#fff', borderRadius: 8, padding: '8px 10px', cursor: 'pointer' }}
    >
      <span style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 600 }}>
        <input type="checkbox" checked={on} onChange={onToggle} /> {t.label}
      </span>
      <div className={ui.cellMono} style={{ fontSize: 11, marginTop: 4, wordBreak: 'break-all' }}>
        {projectNameOf(t.nameFmt, date)}
      </div>
      <div className={ui.hint} style={{ marginTop: 3 }}>
        {t.customerName} · PO {t.poLines.length}개
      </div>
      <div style={{ marginTop: 4 }}>
        {translators.map((n) => (
          <span key={n} style={chip('#eef0f3', '#333')}>
            {n}
          </span>
        ))}
      </div>
    </label>
  )
}
