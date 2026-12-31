import { useEffect, useMemo, useState } from 'react'
import { poTaxOf, translatorTaxKind } from './poTax'
import { useCreatePurchaseOrder } from '@/apis/queries/neotms.mutation'
import { useCodeOptions, useJob, useJobs, useTranslators } from '@/apis/queries/neotms.query'
import { CODE_DOMAIN, COIN_CODES, JOB_TYPE_LINGUISTIC, JOBTYPE_CODES, UNIT_CODES, WORK_CODES } from '@/apis/neotms.codes'
import type { PurchaseOrderInput } from '@/apis/neotms.types'
import { PoKindToggle, type PoKind } from '@/features/imc/ImcPoModal'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { InputSheet, type InputSheetColumn, type InputSheetRow } from '@/shared/ui/InputSheet'
import { Modal } from '@/shared/ui/Modal'
import type { PickerOption } from '@/shared/ui/RecordPicker'
import ui from '@/shared/ui/ui.module.css'
import { PoJobPicker } from './PoPickers'
import { BULK_COL, bulkSum, completeText, readBulkPo, type BulkLookups, type BulkOption } from './poBulkModel'

/** 등록 방법 토글 — 번역 PO 창의 PO 구분 오른쪽 (팀장님 2026-12-17). */
export function PoRegModeToggle({ value, onChange, disabled }: { value: 'single' | 'bulk'; onChange: (v: 'single' | 'bulk') => void; disabled?: boolean }) {
  return (
    <div className={ui.field}>
      <span className={ui.label}>등록 방법</span>
      <span className={ui.jobTabs} style={{ whiteSpace: 'nowrap' }} role="group" aria-label="등록 방법">
        {(['single', 'bulk'] as const).map((m) => (
          <button key={m} type="button" disabled={disabled} className={`${ui.jobTab} ${value === m ? ui.jobTabOn : ''}`} aria-pressed={value === m} onClick={() => onChange(m)}>
            {m === 'single' ? '개별등록' : '일괄등록'}
          </button>
        ))}
      </span>
    </div>
  )
}

interface SheetRow extends InputSheetRow {
  /** 이미 등록된 줄은 다시 만들지 않는다 (부분 실패 뒤 재시도). */
  done?: boolean
}

let seq = 0
const newRow = (cells?: string[]): SheetRow => ({ key: `bulk-po-${String(seq++)}`, cells: cells ?? Array.from({ length: 11 }, () => '') })
const START_ROWS = 6

const toOptions = (codes: readonly { value: string; label: string }[]): BulkOption[] => codes.map((c) => ({ label: c.label, value: c.value, alt: [c.value] }))

/**
 * 번역 PO 일괄등록 (팀장님 2026-12-17) — 프로젝트(작업)는 한 번 고르고 표의 한 줄이 PO 한 건이다.
 * 번역가가 비면 등록하지 않는다. 칸은 앞글자만 쳐도 Tab/Enter 로 목록에서 완성된다.
 */
export function PoBulkModal({
  fixedJob,
  jobScopeProjectId,
  onKindChange,
  onModeChange,
  onClose,
  onSaved,
}: {
  fixedJob: PickerOption | null
  jobScopeProjectId: string | null
  onKindChange: (k: PoKind, projectId: string | null) => void
  onModeChange: (m: 'single' | 'bulk', projectId: string | null) => void
  onClose: () => void
  onSaved: (message: string, saved?: { id: string; poCode: string }) => void
}) {
  const createPo = useCreatePurchaseOrder()
  const [baseJob, setBaseJob] = useState<PickerOption | null>(fixedJob)
  const baseRow = useJob(baseJob?.id ?? null)
  const projectId = jobScopeProjectId ?? baseRow.data?.projectId ?? null
  const jobsQuery = useJobs({ limit: 100, projectId: projectId ?? undefined }, !!projectId)
  const trQuery = useTranslators({ limit: 100 })
  useEffect(() => {
    if (trQuery.hasNextPage && !trQuery.isFetchingNextPage) void trQuery.fetchNextPage()
  }, [trQuery])
  const langs = useCodeOptions(CODE_DOMAIN.LANG, null).options

  const lookups: BulkLookups = useMemo(
    () => ({
      jobs: (jobsQuery.data?.pages.flatMap((p) => p.items) ?? []).map((j) => ({ label: `${j.jobName || j.jobCode} (${j.jobCode})`, value: j.id, alt: [j.jobCode, j.jobName ?? ''].filter(Boolean) })),
      translators: (trQuery.data?.pages.flatMap((p) => p.items) ?? []).map((t) => ({ label: t.tranName || t.tranCode, value: t.id, alt: [t.tranCode] })),
      works: toOptions(WORK_CODES),
      types: toOptions(JOBTYPE_CODES),
      langs: toOptions(langs),
      units: toOptions(UNIT_CODES),
      coins: toOptions(COIN_CODES),
    }),
    [jobsQuery.data, trQuery.data, langs],
  )

  const [rows, setRows] = useState<SheetRow[]>(() => Array.from({ length: START_ROWS }, () => newRow()))
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const completer = (opts: readonly BulkOption[]) => (t: string) => completeText(t, opts)
  const labels = (opts: readonly BulkOption[]) => opts.map((o) => o.label)
  const columns: InputSheetColumn[] = [
    { key: 'job', label: '작업', width: 210, required: true, choices: labels(lookups.jobs), normalize: completer(lookups.jobs) },
    { key: 'translator', label: '번역가', width: 130, required: true, normalize: completer(lookups.translators) },
    { key: 'work', label: '작업 종류', width: 110, choices: labels(lookups.works), normalize: completer(lookups.works) },
    { key: 'type', label: '업무 구분', width: 140, choices: labels(lookups.types), normalize: completer(lookups.types) },
    { key: 'slang', label: '출발어', width: 90, normalize: completer(lookups.langs) },
    { key: 'elang', label: '도착어', width: 90, normalize: completer(lookups.langs) },
    { key: 'volume', label: '물량', width: 80, align: 'right' },
    { key: 'unit', label: '기준', width: 70, normalize: completer(lookups.units) },
    { key: 'price', label: '단가', width: 80, align: 'right' },
    { key: 'coin', label: '통화', width: 100, choices: labels(lookups.coins), normalize: completer(lookups.coins) },
    { key: 'sum', label: '합계', width: 100, readOnly: true, align: 'right' },
  ]

  /** 합계 칸은 물량×단가로 늘 다시 맞춘다. */
  const withSums = (next: SheetRow[]): SheetRow[] =>
    next.map((r) => {
      const sum = bulkSum(r.cells[BULK_COL.volume] ?? '', r.cells[BULK_COL.price] ?? '')
      return (r.cells[BULK_COL.sum] ?? '') === sum ? r : { ...r, cells: r.cells.map((c, i) => (i === BULK_COL.sum ? sum : c)) }
    })

  const open = rows.filter((r) => !r.done)
  const read = readBulkPo(open, lookups)
  const canSave = !busy && !!projectId && read.lines.length > 0 && read.bad.size === 0

  const save = async () => {
    setBusy(true)
    setError(null)
    const made: string[] = []
    const doneKeys = new Set<string>()
    try {
      for (const line of read.lines) {
        /* 번역 PO 는 원천징수를 계산해 함께 저장한다 (poTax.ts). */
        const type = line.poType ?? jobsQuery.data?.pages.flatMap((p) => p.items).find((j) => j.id === line.jobId)?.jobType ?? JOB_TYPE_LINGUISTIC
        const tran = trQuery.data?.pages.flatMap((p) => p.items).find((t) => t.id === line.translatorId)
        const tax = type === JOB_TYPE_LINGUISTIC ? poTaxOf(line.sum, translatorTaxKind(tran ? tran.tranIctax : undefined), line.coin, '') : null
        const input: PurchaseOrderInput = {
          ...(tax ?? {}),
          jobId: line.jobId,
          poName: null,
          translatorId: line.translatorId,
          poWorkCode: line.workCode,
          ...(line.poType ? { poType: line.poType } : {}),
          poSlang: line.slang,
          poElang: line.elang,
          poVolume: line.volume,
          poUnitCode: line.unitCode,
          poPrice: line.price,
          poCoinCode: line.coin,
          poPriceSum: line.sum,
          // 원화는 합계 그대로, 외화는 서버가 시세로 계산한다.
          poPriceKsum: line.coin === 'KRW' ? line.sum : null,
        }
        const created = await createPo.mutateAsync(input)
        made.push(created.poCode)
        doneKeys.add(open[line.rowIndex]!.key)
      }
      onSaved(`PO ${String(made.length)}건을 등록했습니다. (${made.join(', ')})`)
      onClose()
    } catch (e) {
      // 이미 만든 줄은 표에서 빼 다시 만들지 않게 한다.
      setRows((prev) => prev.filter((r) => !doneKeys.has(r.key)))
      setError(made.length > 0 ? new Error(`${String(made.length)}건(${made.join(', ')})까지 등록했고 나머지는 저장하지 못했습니다. 등록된 줄은 표에서 빠졌습니다. 오류: ${e instanceof Error ? e.message : String(e)}`) : e)
    } finally {
      setBusy(false)
    }
  }

  const bad = useMemo(() => {
    // read 의 줄 번호는 열린 줄 기준 — 시트 줄 번호로 바꾼다.
    const m = new Map<number, string>()
    const idx = rows.map((r, i) => (r.done ? -1 : i)).filter((i) => i >= 0)
    read.bad.forEach((v, k) => m.set(idx[k]!, v))
    return m
  }, [read.bad, rows])

  return (
    <Modal
      title="PO 등록 (일괄)"
      onClose={onClose}
      isDirty={dirty && !busy}
      width={1360}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={busy}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void save()} disabled={!canSave}>
            {busy ? '저장 중…' : `저장${read.lines.length > 0 ? ` (${String(read.lines.length)}건)` : ''}`}
          </button>
        </>
      }
    >
      <ErrorNotice error={error} />
      <div className={ui.formGrid}>
        <div className={ui.formRow} style={{ gridTemplateColumns: 'max-content max-content minmax(0, 1fr)' }}>
          <PoKindToggle value="trans" onChange={(k) => onKindChange(k, projectId)} disabled={busy} />
          <PoRegModeToggle value="bulk" onChange={(m) => onModeChange(m, projectId)} disabled={busy} />
          {jobScopeProjectId || fixedJob ? (
            <span />
          ) : (
            <PoJobPicker
              value={baseJob}
              projectId={null}
              disabled={busy}
              onChange={(option) => {
                setBaseJob(option)
                setDirty(true)
              }}
            />
          )}
        </div>
      </div>
      <p className={ui.hint} style={{ margin: '8px 0 6px' }}>
        표의 한 줄이 PO 한 건입니다. 작업·번역가는 앞글자만 쳐도 Tab/Enter 로 목록에서 완성되고, 번역가가 비어 있으면 등록되지 않습니다. 비워 두면 작업 종류=번역 · 기준=단어 · 통화=KRW, 업무 구분·언어는 작업을 따릅니다. 합계는 물량×단가로 자동 계산됩니다.
      </p>
      {!projectId ? <p className={ui.hint}>위에서 프로젝트의 작업을 하나 고르면 그 프로젝트의 작업 목록이 표의 ‘작업’ 칸 선택지가 됩니다.</p> : null}
      <InputSheet<SheetRow>
        columns={columns}
        rows={rows}
        onChange={(next) => {
          setDirty(true)
          setRows(withSums(next))
        }}
        makeRow={() => newRow()}
        bad={bad}
        disabled={busy}
        height={340}
        centerHeader
      />
    </Modal>
  )
}
