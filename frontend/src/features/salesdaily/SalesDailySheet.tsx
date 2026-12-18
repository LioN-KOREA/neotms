/**
 * 영업 업무 워크시트 > 데일리리스트 (팀장님 2026-12-15) — 영업담당자마다 시트 한 장.
 *
 * 시트 엔진은 대시보드와 같은 ImcDashGrid (실행취소·서식·열 숨기기·엑셀 받기·셀 수정 기록), 칸 배치는 dailyListModel.ts.
 * 여기서는 칸이 여는 창만 붙인다:
 *   - 업체명: 직접 입력 + 고객사 회색 자동완성. 목록에 없는 업체를 적고 칸을 벗어나면 [고객사 등록] 창 (업체명 미리 채움).
 *   - 담당자·연락처·메일주소: 고객사가 정해진 뒤에 적는다 — 그 고객사 담당자로 회색 자동완성, 목록에 없으면 [담당자 등록] 창.
 *   - 언어 [입력]: 출발어 하나 · 도착어 여러 개 + 언어 세트 즐겨찾기(개인 설정 langFav.templates).
 *   - 생성 열 단추·행 우클릭 (팀장님 2026-12-17): PR생성(프로젝트 등록 창) → JOB생성(작업 등록 창) → 완료(프로젝트 상세로).
 *     만든 프로젝트·작업은 숨은 열쇠(_pid·_pcode·_pname·_job)에 조용히 적는다 — 실행취소가 되돌리지 않는다(되돌리면 또 만들게 된다).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { useSalesDaily } from '@/apis/salesDaily.api'
import { useCodeOptions } from '@/apis/queries/neotms.query'
import { neotmsKeys } from '@/apis/queries/neotms.keys'
import { fetchCustomer } from '@/apis/neotms.api'
import { CODE_DOMAIN } from '@/apis/neotms.codes'
import type { CustomerRow } from '@/apis/neotms.types'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { LangCombo } from '@/shared/ui/LangCombo'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { ContactRegisterModal } from '@/features/customers/ContactRegisterModal'
import { CustomerFormModal } from '@/features/customers/CustomerFormModal'
import { JobFormModal } from '@/features/jobs/JobFormModal'
import { ProjectFormModal } from '@/features/projects/ProjectFormModal'
import { LangTemplates } from '@/features/jobs/TargetLanguages'
import { ImcDashGrid, type DashCellAction, type DashGridApi } from '@/features/imcdash/ImcDashGrid'
import {
  cidKey,
  dailyListSpec,
  dailyPrefill,
  dailyStage,
  GEN_LABEL,
  jobKey,
  pcodeKey,
  pidKey,
  pnameKey,
  srcKey,
  tgtKey,
  type DailyContact,
} from './dailyListModel'

/** 지금 열려 있는 흐름 창 — 줄 하나에 대해 한 번에 하나. */
type Flow =
  | { kind: 'pr'; rowId: string; values: Readonly<Record<string, string>> }
  | { kind: 'job'; rowId: string; values: Readonly<Record<string, string>> }
  | { kind: 'customer'; rowId: string; name: string }
  | { kind: 'contact'; rowId: string; cid: string; initial: { name: string; phone: string; email: string } }

export function SalesDailySheet({ staffId }: { staffId: string | null }) {
  const q = useSalesDaily(staffId)
  const data = q.data
  const navigate = useNavigate()
  const qc = useQueryClient()
  const work = useCodeOptions(CODE_DOMAIN.WORK, null).options

  /*
   * 시트에 나온 고객사들의 담당자 — 회색 자동완성·담당자 등록 창이 쓴다. 문서에 적힌 고객사 id(_cid) + 이 화면에서 새로 정한 것.
   */
  const [extraCids, setExtraCids] = useState<string[]>([])
  const docCids = useMemo(() => {
    const out: string[] = []
    for (const [k, c] of Object.entries(data?.format.cells ?? {})) if (k.endsWith(':_cid') && c.v && !out.includes(c.v)) out.push(c.v)
    return out
  }, [data])
  const cids = useMemo(() => [...new Set([...docCids, ...extraCids])], [docCids, extraCids])
  const custQueries = useQueries({
    queries: cids.map((id) => ({ queryKey: neotmsKeys.customer(id), queryFn: ({ signal }: { signal: AbortSignal }) => fetchCustomer(id, signal), staleTime: 60_000 })),
  })
  const custKey = custQueries.map((r) => `${r.data?.id ?? ''}:${String(r.dataUpdatedAt)}`).join('|')
  const customersById = useMemo(() => {
    const m: Record<string, CustomerRow> = {}
    custQueries.forEach((r, i) => {
      if (r.data) m[cids[i]!] = r.data
    })
    return m
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [custKey, cids])
  const contacts = useMemo(() => {
    const m: Record<string, DailyContact[]> = {}
    for (const [id, c] of Object.entries(customersById))
      m[id] = (c.contacts ?? []).filter((x) => (x.name ?? '').trim()).map((x) => ({ name: x.name ?? '', phone: x.mobile || x.phone || '', email: x.email ?? '' }))
    return m
  }, [customersById])

  const spec = useMemo(
    () => (data ? dailyListSpec({ owner: data.team, ownerName: data.ownerName, customers: data.customers, contacts }) : null),
    [data, contacts],
  )
  const api = useRef<DashGridApi | null>(null)
  const [act, setAct] = useState<DashCellAction | null>(null)
  const [flow, setFlow] = useState<Flow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [warn, setWarn] = useState<string | null>(null)
  /** 마지막으로 등록 창을 띄운 칸과 글 — 창을 닫을 때 칸이 한 번 더 확정돼도 같은 창을 다시 띄우지 않는다. */
  const asked = useRef('')
  useEffect(() => {
    if (!warn) return
    const t = window.setTimeout(() => setWarn(null), 2000)
    return () => window.clearTimeout(t)
  }, [warn])

  if (q.error) return <ErrorNotice error={q.error} sticky />
  if (!data || !spec) return <p className={ui.hint} style={{ padding: 12 }}>불러오는 중…</p>

  const write = (label: string, vals: Record<string, string>, quiet = false) => api.current?.writeKeys(label, vals, { quiet })
  const row = act?.rowId ?? ''
  const val = (k: string) => act?.values[k] ?? ''

  /** 생성 열 단추·우클릭 — 단계에 따라 PR생성 → JOB생성 → 프로젝트 열기. */
  const startGen = (a: DashCellAction) => {
    const stage = dailyStage(a.values, a.rowId)
    if (stage === 'done') {
      void navigate(`/projects/${a.values[pidKey(a.rowId)] ?? ''}`)
      return
    }
    if (stage === 'pr' && !a.values[cidKey(a.rowId)]) {
      setWarn('업체명을 기존 고객사로 정한 뒤에 PR을 만들 수 있습니다. (목록에 없으면 업체명을 적고 칸을 벗어나면 고객사 등록 창이 뜹니다.)')
      return
    }
    setFlow({ kind: stage, rowId: a.rowId, values: a.values })
  }

  /** 칸을 직접 쳐서 고쳤을 때 — 새 업체·새 담당자면 등록 창 (붙여넣기·여러 칸은 엔진이 막는다). */
  const typed = (e: { rowId: string; col: string; text: string; before: string }, values: Readonly<Record<string, string>>) => {
    const text = e.text.trim()
    if (!text || text === e.before.trim()) return
    const mark = `${e.rowId}|${e.col}|${text}`
    if (e.col === 'D' || e.col === 'E' || e.col === 'F' || e.col === 'G') {
      if (asked.current === mark) return
    }
    if (e.col === 'D') {
      const hit = data.customers.find((c) => c.name.trim().toLowerCase() === text.toLowerCase())
      if (hit) setExtraCids((l) => (l.includes(hit.id) ? l : [...l, hit.id]))
      else {
        asked.current = mark
        setFlow({ kind: 'customer', rowId: e.rowId, name: text })
      }
      return
    }
    if (e.col === 'E' || e.col === 'F' || e.col === 'G') {
      const cid = values[cidKey(e.rowId)] ?? ''
      const list = contacts[cid]
      if (!cid || !list) return
      const cur = (c: string) => (c === e.col ? text : (values[`${e.rowId}:${c}`] ?? '').trim())
      const byName = list.find((c) => c.name.trim().toLowerCase() === cur('E').toLowerCase())
      const known = e.col === 'E' ? !!byName : e.col === 'F' ? list.some((c) => c.phone.trim() === text) : list.some((c) => c.email.trim().toLowerCase() === text.toLowerCase())
      // 연락처·메일은 이름이 목록의 담당자와 같으면 새 담당자가 아니다 (그 담당자의 다른 연락처일 수 있음).
      if (known || (e.col !== 'E' && byName)) return
      asked.current = mark
      setFlow({ kind: 'contact', rowId: e.rowId, cid, initial: { name: cur('E'), phone: cur('F'), email: cur('G') } })
    }
  }

  const prefill = flow && (flow.kind === 'pr' || flow.kind === 'job') ? dailyPrefill(flow.values, flow.rowId) : null
  const workCode = prefill ? work.find((o) => o.label === prefill.work || o.value === prefill.work)?.value : undefined

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
      {warn ? <ErrorNotice error={new Error(warn)} onDone={() => setWarn(null)} /> : null}
      <ImcDashGrid
        key={data.team}
        data={data}
        dataUpdatedAt={q.dataUpdatedAt}
        incl={false}
        spec={spec}
        apiRef={api}
        onCellAction={(a) => (a.action === 'gen' ? startGen(a) : setAct(a))}
        onTypedEdit={typed}
        rowMenuItems={(rowId, values) => (rowId.startsWith('h') ? [] : [{ label: dailyStage(values, rowId) === 'done' ? '완료 — 프로젝트 열기' : GEN_LABEL[dailyStage(values, rowId)], action: 'gen' }])}
      />

      {flow?.kind === 'customer' ? (
        <CustomerFormModal
          customer={null}
          defaultName={flow.name}
          onClose={() => setFlow(null)}
          onSaved={setNotice}
          onCreated={(c) => {
            const name = c.cusName || flow.name
            write('업체명 등록', { [`${flow.rowId}:D`]: name, [cidKey(flow.rowId)]: c.id })
            setExtraCids((l) => (l.includes(c.id) ? l : [...l, c.id]))
            void qc.invalidateQueries({ queryKey: ['sales-daily', 'view'] })
          }}
        />
      ) : null}
      {flow?.kind === 'contact' && customersById[flow.cid] ? (
        <ContactRegisterModal
          customer={customersById[flow.cid]!}
          initial={flow.initial}
          onChangeCustomer={() => setFlow(null)}
          onClose={() => setFlow(null)}
          onSaved={setNotice}
          onCreated={(c) => {
            write('담당자 등록', { [`${flow.rowId}:E`]: c.name, [`${flow.rowId}:F`]: c.phone, [`${flow.rowId}:G`]: c.email })
            void qc.invalidateQueries({ queryKey: neotmsKeys.customer(flow.cid) })
          }}
        />
      ) : null}
      {flow?.kind === 'pr' && prefill ? (
        <ProjectFormModal
          project={null}
          defaults={{
            customer: { id: prefill.customerId, title: prefill.customerName },
            cusMgrName: prefill.contactName,
            prjName: prefill.title,
            prjContent: prefill.content,
            ...(prefill.requestDay ? { prjSday: prefill.requestDay } : {}),
            salesManager: { id: data.team, title: data.ownerName },
          }}
          onClose={() => setFlow(null)}
          onSaved={setNotice}
          onCreated={(p) => write('PR생성', { [pidKey(flow.rowId)]: p.id, [pcodeKey(flow.rowId)]: p.prjCode ?? '', [pnameKey(flow.rowId)]: p.prjName ?? prefill.title }, true)}
        />
      ) : null}
      {flow?.kind === 'job' && prefill ? (
        <JobFormModal
          job={null}
          fixedProject={{ id: flow.values[pidKey(flow.rowId)] ?? '', title: `${flow.values[pcodeKey(flow.rowId)] ?? ''} ${flow.values[pnameKey(flow.rowId)] ?? ''}`.trim() }}
          defaults={{
            ...(workCode ? { workCode } : {}),
            source: prefill.source,
            targets: prefill.targets,
            jobName: flow.values[pnameKey(flow.rowId)] || prefill.title,
            ...(prefill.requestDay ? { jobSday: prefill.requestDay } : {}),
            // 업무 칸 글이 작업 종류 목록에 없으면 (예: 대조감수) 메모에 남긴다.
            jobMemo: [!workCode && prefill.work ? `업무: ${prefill.work}` : '', prefill.memo].filter(Boolean).join('\n'),
          }}
          onClose={() => setFlow(null)}
          onSaved={setNotice}
          onCreated={(codes) => write('JOB생성', { [jobKey(flow.rowId)]: codes.join(',') }, true)}
        />
      ) : null}
      {act?.action === 'lang' ? (
        <LangPick
          source={val(srcKey(row))}
          targets={val(tgtKey(row)).split(',').filter(Boolean)}
          onClose={() => setAct(null)}
          onSave={(src, tgts, text) => {
            write('언어 입력', { [srcKey(row)]: src, [tgtKey(row)]: tgts.join(','), [`${row}:H`]: text })
            setAct(null)
          }}
        />
      ) : null}
    </div>
  )
}

/** 언어 [입력] — 출발어 하나 · 도착어 여러 개, 아래 언어 세트 즐겨찾기 (팀장님 2026-12-15). */
function LangPick(props: { source: string; targets: string[]; onClose: () => void; onSave: (src: string, targets: string[], text: string) => void }) {
  const { options } = useCodeOptions(CODE_DOMAIN.LANG, null)
  const nameOf = (code: string) => options.find((o) => o.value === code)?.label ?? code
  const [src, setSrc] = useState(props.source)
  const [tgts, setTgts] = useState<string[]>(props.targets)
  const [pending, setPending] = useState('')
  const text = tgts.length === 0 ? (src ? nameOf(src) : '') : `${src ? `${nameOf(src)} → ` : ''}${tgts.map(nameOf).join(', ')}`
  return (
    <Modal
      title="언어 입력"
      onClose={props.onClose}
      width={640}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={props.onClose}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => props.onSave(src, tgts, text)}>
            적용
          </button>
        </>
      }
    >
      <div className={ui.formRow} style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className={ui.field}>
          <label className={ui.label} htmlFor="daily-src">
            소스 언어
          </label>
          <LangCombo id="daily-src" ariaLabel="소스 언어" value={src} onChange={setSrc} placeholder="출발어 고르기" />
        </div>
        <div className={ui.field}>
          <label className={ui.label} htmlFor="daily-tgt">
            타깃 언어 <span className={ui.hint}>(여러 개 — 고를 때마다 아래에 추가)</span>
          </label>
          <LangCombo
            id="daily-tgt"
            ariaLabel="타깃 언어"
            value={pending}
            onChange={(code) => {
              setPending(code)
              if (code && !tgts.includes(code)) setTgts([...tgts, code])
            }}
            placeholder="도착어 고르기"
          />
        </div>
      </div>
      <div className={ui.langFavBar}>
        <span className={ui.langFavTitle}>타깃 언어</span>
        {tgts.length === 0 ? <span className={ui.hint}>아직 없음</span> : null}
        {tgts.map((t) => (
          <button key={t} type="button" className={ui.langChip} title="누르면 뺍니다" onClick={() => setTgts(tgts.filter((x) => x !== t))}>
            {nameOf(t)} ✕
          </button>
        ))}
      </div>
      <LangTemplates
        source={src}
        targets={tgts.map((lang) => ({ lang, pmId: null, pmName: null }))}
        customer={null}
        onApply={(t) => {
          setSrc(t.src)
          setTgts(t.targets.map((x) => x.lang))
        }}
      />
      <p className={ui.hint} style={{ marginTop: 10 }}>
        칸에 들어갈 글: <b>{text || '(없음)'}</b>
      </p>
    </Modal>
  )
}
