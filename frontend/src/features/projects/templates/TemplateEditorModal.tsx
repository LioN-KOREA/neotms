/**
 * 템플릿 편집 (팀장님 2026-12-18) — [템플릿 프로젝트 생성] 창의 [템플릿 편집].
 * 목록에서 템플릿을 만들고 고치고 지운다. 고객사·번역가·직원은 **이름 글자**로 적는다(실행할 때 이름으로 찾는다).
 * PO 줄은 입력창 시트(InputSheet) — 번역가 · 작업종류 · 단위(비우면 단어) · 단가(비우면 '기본 조회': 번역가 단가표).
 */
import { useMemo, useState } from 'react'
import { useCodes } from '@/apis/queries/neotms.query'
import { COIN_CODES } from '@/apis/neotms.codes'
import { useDeleteProjectTemplate, useProjectTemplates, useSaveProjectTemplate, type ProjectTemplate, type ProjectTemplateInput } from '@/apis/projectTemplate.api'
import { askConfirm } from '@/shared/ui/dialogs'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { InputSheet, type InputSheetColumn, type InputSheetRow } from '@/shared/ui/InputSheet'
import { Modal } from '@/shared/ui/Modal'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import { projectNameOf } from './templateRun'

const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.map((x) => (x ?? '').trim()).filter(Boolean))]

interface LineRow extends InputSheetRow {}
const blankLine = (): LineRow => ({ key: `l${Math.random().toString(36).slice(2)}`, cells: ['', '', '', ''] })

function TemplateFormModal({ template, onClose, onSaved }: { template: ProjectTemplate | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const codes = useCodes().data?.items
  const save = useSaveProjectTemplate()
  const names = (parent: string) => uniq((codes ?? []).filter((c) => c.codeParent === parent && c.active).map((c) => c.codeName ?? c.code))
  const workNames = useMemo(() => names('WORK'), [codes]) // eslint-disable-line react-hooks/exhaustive-deps
  const unitNames = useMemo(() => names('UNIT'), [codes]) // eslint-disable-line react-hooks/exhaustive-deps
  const langNames = useMemo(() => names('LANG'), [codes]) // eslint-disable-line react-hooks/exhaustive-deps
  const fieldNames = useMemo(() => names('FIELD'), [codes]) // eslint-disable-line react-hooks/exhaustive-deps

  const [f, setF] = useState({
    label: template?.label ?? '',
    group: template?.group ?? ('weekly' as 'weekly' | 'extra'),
    nameFmt: template?.nameFmt ?? '{ymd}_',
    customerName: template?.customerName ?? '',
    coinCode: template?.coinCode ?? 'USD',
    cusMgrName: template?.cusMgrName ?? '',
    fieldName: template?.fieldName ?? '',
    taskType: template?.taskType ?? '번역',
    srcLang: template?.srcLang ?? '영어',
    tgtLang: template?.tgtLang ?? '한국어',
    jobUnitPrice: template?.jobUnitPrice ?? '',
    leadPmName: template?.leadPmName ?? '',
    salesName: template?.salesName ?? '',
    active: template?.active ?? true,
  })
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }))
  const [lines, setLines] = useState<LineRow[]>(() => [
    ...(template?.poLines ?? []).map((l, i) => ({ key: `l${i}`, cells: [l.translator, l.work, l.unit ?? '', l.price ?? ''] })),
    blankLine(),
  ])
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const columns: InputSheetColumn[] = [
    { key: 'translator', label: '번역가', width: 170, required: true },
    { key: 'work', label: '작업종류', width: 100, required: true, choices: workNames },
    { key: 'unit', label: '단위(비우면 단어)', width: 120, choices: unitNames },
    { key: 'price', label: '단가(비우면 기본 조회)', width: 150, align: 'right', normalize: (t) => t.replace(/,/g, '').trim() },
  ]

  const submit = async () => {
    setError(null)
    if (!f.label.trim() || !f.nameFmt.trim() || !f.customerName.trim()) return setError('이름·프로젝트명 형식·고객사는 꼭 적어 주세요.')
    const poLines = lines
      .filter((r) => r.cells.some((c) => c.trim()))
      .map((r) => ({ translator: r.cells[0]!.trim(), work: r.cells[1]!.trim(), unit: r.cells[2]!.trim() || null, price: r.cells[3]!.trim() || null }))
    const bad = poLines.findIndex((l) => !l.translator || !l.work)
    if (bad >= 0) return setError(`PO ${String(bad + 1)}번째 줄에 번역가와 작업종류를 적어 주세요.`)
    const badPrice = poLines.findIndex((l) => l.price !== null && !/^\d{1,12}(\.\d{1,6})?$/.test(l.price))
    if (badPrice >= 0) return setError(`PO ${String(badPrice + 1)}번째 줄의 단가는 숫자로 적어 주세요.`)
    if (f.jobUnitPrice.trim() && !/^\d{1,12}(\.\d{1,6})?$/.test(f.jobUnitPrice.trim())) return setError('세부작업 단가는 숫자로 적어 주세요.')
    const input: ProjectTemplateInput = {
      label: f.label.trim(),
      group: f.group,
      nameFmt: f.nameFmt.trim(),
      customerName: f.customerName.trim(),
      coinCode: f.coinCode,
      cusMgrName: f.cusMgrName.trim() || null,
      fieldName: f.fieldName.trim() || null,
      taskType: f.taskType.trim(),
      srcLang: f.srcLang.trim(),
      tgtLang: f.tgtLang.trim(),
      jobUnitPrice: f.jobUnitPrice.trim() || null,
      leadPmName: f.leadPmName.trim() || null,
      salesName: f.salesName.trim() || null,
      poLines,
      active: f.active,
    }
    try {
      await save.mutateAsync({ id: template?.id ?? null, input })
      onSaved(`'${input.label}' 템플릿을 저장했습니다.`)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const text = (k: 'label' | 'nameFmt' | 'customerName' | 'cusMgrName' | 'leadPmName' | 'salesName', label: string, wide = false) => (
    <div className={`${ui.field} ${wide ? ui.fieldWide : ''}`}>
      <label className={ui.label} htmlFor={`tf-${k}`}>
        {label}
      </label>
      <input id={`tf-${k}`} className={ui.input} autoComplete="off" value={f[k]} onChange={(e) => { set(k, e.target.value); setDirty(true) }} />
    </div>
  )
  const pick = (k: 'fieldName' | 'taskType' | 'srcLang' | 'tgtLang', label: string, options: string[], blank = false) => (
    <div className={ui.field}>
      <label className={ui.label} htmlFor={`tf-${k}`}>
        {label}
      </label>
      <select id={`tf-${k}`} className={ui.select} value={f[k]} onChange={(e) => { set(k, e.target.value); setDirty(true) }}>
        {blank ? <option value="">(없음)</option> : null}
        {[...new Set([...options, f[k]].filter(Boolean))].map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </div>
  )

  return (
    <Modal
      title={template ? `템플릿 수정 — ${template.label}` : '새 템플릿'}
      width={760}
      isDirty={dirty}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={save.isPending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void submit()} disabled={save.isPending}>
            {save.isPending ? '저장 중…' : '저장'}
          </button>
        </>
      }
    >
      <div className={ui.formGrid}>
        {text('label', '이름 *')}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="tf-group">
            구분
          </label>
          <select id="tf-group" className={ui.select} value={f.group} onChange={(e) => { set('group', e.target.value as 'weekly' | 'extra'); setDirty(true) }}>
            <option value="weekly">주간 (기본 선택)</option>
            <option value="extra">선택 전용</option>
          </select>
        </div>
        {text('nameFmt', '프로젝트명 형식 * — {ymd}=yymmdd, {ym}=yymm', true)}
        <p className={`${ui.hint} ${ui.fieldWide}`}>예: {projectNameOf(f.nameFmt, '2026-12-21')}</p>
        {text('customerName', '고객사 * (이름 그대로)')}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="tf-coin">
            화폐
          </label>
          <select id="tf-coin" className={ui.select} value={f.coinCode} onChange={(e) => { set('coinCode', e.target.value); setDirty(true) }}>
            {COIN_CODES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        {text('cusMgrName', '고객사 담당자')}
        {pick('fieldName', '프로젝트 분야', fieldNames, true)}
        {pick('taskType', '작업구분', workNames)}
        {pick('srcLang', '출발어', langNames)}
        {pick('tgtLang', '도착어', langNames)}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="tf-jobprice">
            세부작업 단가 (비우면 고정가격 0)
          </label>
          <NumberInput id="tf-jobprice" className={ui.input} value={f.jobUnitPrice} onValueChange={(v) => { set('jobUnitPrice', v); setDirty(true) }} />
        </div>
        {text('leadPmName', '총괄 PM (이름)')}
        {text('salesName', '담당영업 (이름)')}
      </div>
      <p className={ui.hint} style={{ marginTop: 10 }}>
        PO 줄 — 번역가는 이름 그대로 적어 주세요. 단가를 비워 두면 만들 때 그 번역가의 단가표에서 찾고, 없으면 비워 둔 채 경고만 합니다.
        적은 단가는 원화 고정(시간 단가 14,000 등)으로 만들어집니다.
      </p>
      <InputSheet columns={columns} rows={lines} onChange={(r) => { setLines(r); setDirty(true) }} makeRow={blankLine} height={240} />
      <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginTop: 10, fontSize: 12 }}>
        <input type="checkbox" checked={f.active} onChange={(e) => { set('active', e.target.checked); setDirty(true) }} /> 사용 (끄면 생성 창 목록에서 숨김)
      </label>
      <ErrorNotice error={error} />
    </Modal>
  )
}

export function TemplateEditorModal({ onClose }: { onClose: () => void }) {
  const q = useProjectTemplates()
  const del = useDeleteProjectTemplate()
  const [editing, setEditing] = useState<ProjectTemplate | 'new' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const items = q.data?.items ?? []

  const remove = async (t: ProjectTemplate) => {
    const yes = await askConfirm({ title: '템플릿 삭제', message: `'${t.label}' 템플릿을 삭제할까요? 이미 만든 프로젝트는 그대로입니다.`, confirmLabel: '삭제', tone: 'danger' })
    if (!yes) return
    await del.mutateAsync(t.id)
    setNotice(`'${t.label}' 템플릿을 삭제했습니다.`)
  }

  return (
    <>
      <Modal
        title="템플릿 편집"
        width={820}
        onClose={onClose}
        footer={
          <>
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => setEditing('new')}>
              + 새 템플릿
            </button>
            <button type="button" className={ui.btn} onClick={onClose}>
              닫기
            </button>
          </>
        }
      >
        <ErrorNotice error={q.error ?? del.error} />
        <div className={ui.tableWrap}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>이름</th>
                <th>구분</th>
                <th>프로젝트명 형식</th>
                <th>고객사</th>
                <th>PO</th>
                <th>사용</th>
                <th>관리</th>
              </tr>
            </thead>
            <tbody>
              {q.isLoading ? (
                <tr>
                  <td colSpan={7}>불러오는 중…</td>
                </tr>
              ) : null}
              {items.map((t) => (
                <tr key={t.id}>
                  <td>{t.label}</td>
                  <td>{t.group === 'weekly' ? '주간' : '선택 전용'}</td>
                  <td className={ui.cellMono}>{t.nameFmt}</td>
                  <td>{t.customerName}</td>
                  <td>{t.poLines.length}</td>
                  <td>{t.active ? '사용' : '숨김'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => setEditing(t)}>
                      수정
                    </button>{' '}
                    <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => void remove(t)} disabled={del.isPending}>
                      삭제
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>
      {editing ? <TemplateFormModal template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={setNotice} /> : null}
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
    </>
  )
}
