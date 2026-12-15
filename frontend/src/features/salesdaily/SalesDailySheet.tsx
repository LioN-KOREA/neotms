/**
 * 영업 업무 워크시트 > 데일리리스트 (팀장님 2026-12-15) — 영업담당자마다 시트 한 장.
 *
 * 시트 엔진은 대시보드와 같은 ImcDashGrid (실행취소·서식·열 숨기기·엑셀 받기·셀 수정 기록), 칸 배치는 dailyListModel.ts.
 * 여기서는 칸이 여는 창만 붙인다:
 *   - 업체명(문의구분 '기존…'): 한 번 누르면 고객사 찾기 → 고르면 업체명 + 고객사 id.
 *   - 담당자(기존 고객사): 한 번 누르면 그 고객사 담당자 목록 → 고르면 담당자·연락처·메일주소. [담당자 추가] 로 등록도.
 *   - 언어 [입력]: 출발어 하나 · 도착어 여러 개 + 언어 세트 즐겨찾기(개인 설정 langFav.templates).
 */
import { useMemo, useRef, useState } from 'react'
import { useSalesDaily } from '@/apis/salesDaily.api'
import { useCustomer, useCodeOptions } from '@/apis/queries/neotms.query'
import { CODE_DOMAIN } from '@/apis/neotms.codes'
import type { CustomerContact, CustomerRow } from '@/apis/neotms.types'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { LangCombo } from '@/shared/ui/LangCombo'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { ContactRegisterModal } from '@/features/customers/ContactRegisterModal'
import { CustomerPickModal } from '@/features/customers/CustomerPickModal'
import { LangTemplates } from '@/features/jobs/TargetLanguages'
import { ImcDashGrid, type DashCellAction, type DashGridApi } from '@/features/imcdash/ImcDashGrid'
import { cidKey, dailyListSpec, srcKey, tgtKey } from './dailyListModel'

export function SalesDailySheet({ staffId }: { staffId: string | null }) {
  const q = useSalesDaily(staffId)
  const data = q.data
  const spec = useMemo(() => (data ? dailyListSpec({ owner: data.team, ownerName: data.ownerName, customers: data.customers }) : null), [data])
  const api = useRef<DashGridApi | null>(null)
  const [act, setAct] = useState<DashCellAction | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  if (q.error) return <ErrorNotice error={q.error} sticky />
  if (!data || !spec) return <p className={ui.hint} style={{ padding: 12 }}>불러오는 중…</p>

  const write = (label: string, vals: Record<string, string>) => api.current?.writeKeys(label, vals)
  const row = act?.rowId ?? ''
  const val = (k: string) => act?.values[k] ?? ''

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
      <ImcDashGrid key={data.team} data={data} dataUpdatedAt={q.dataUpdatedAt} incl={false} spec={spec} apiRef={api} onCellAction={setAct} />

      {act?.action === 'customer' ? (
        <CustomerPickModal
          title="업체명 — 기존 고객사 고르기"
          hint="고객사를 누르면 업체명에 들어갑니다."
          initial={val(`${row}:D`)}
          onClose={() => setAct(null)}
          onPick={(c: CustomerRow) => {
            const name = c.cusName || c.cusCode || ''
            write('업체명 고르기', { [`${row}:D`]: name, [cidKey(row)]: c.id })
            setAct(null)
          }}
        />
      ) : null}
      {act?.action === 'contact' ? (
        <ContactPick
          customerId={val(cidKey(row))}
          onClose={() => setAct(null)}
          onNotice={setNotice}
          onPick={(c) => {
            write('담당자 고르기', { [`${row}:E`]: c.name ?? '', [`${row}:F`]: c.mobile || c.phone || '', [`${row}:G`]: c.email ?? '' })
            setAct(null)
          }}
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

/** 기존 고객사 담당자 고르기 + [담당자 추가] (팀장님 2026-12-15). */
function ContactPick(props: { customerId: string; onClose: () => void; onPick: (c: CustomerContact) => void; onNotice: (t: string) => void }) {
  const q = useCustomer(props.customerId || null)
  const [adding, setAdding] = useState(false)
  const cus = q.data
  const list = cus?.contacts ?? []
  if (adding && cus) {
    return (
      <ContactRegisterModal
        customer={cus}
        onChangeCustomer={() => setAdding(false)}
        onClose={() => setAdding(false)}
        onSaved={(m) => {
          props.onNotice(m)
          void q.refetch()
        }}
      />
    )
  }
  return (
    <Modal
      title={`담당자 고르기${cus ? ` — ${cus.cusName ?? cus.cusCode ?? ''}` : ''}`}
      onClose={props.onClose}
      width={720}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={() => setAdding(true)} disabled={!cus}>
            + 담당자 추가
          </button>
          <span className={ui.spacer} />
          <button type="button" className={ui.btn} onClick={props.onClose}>
            닫기
          </button>
        </>
      }
    >
      <ErrorNotice error={q.error} sticky />
      <p className={ui.hint}>담당자를 누르면 담당자·연락처·메일주소에 들어갑니다.</p>
      <div className={ui.tableWrap} style={{ maxHeight: 420 }}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>이름</th>
              <th>부서·직위</th>
              <th>연락처</th>
              <th>메일</th>
            </tr>
          </thead>
          <tbody>
            {q.isLoading ? (
              <tr>
                <td colSpan={4}>불러오는 중…</td>
              </tr>
            ) : list.length === 0 ? (
              <tr>
                <td colSpan={4} className={ui.cellMuted}>
                  등록된 담당자가 없습니다. [+ 담당자 추가] 로 등록하세요.
                </td>
              </tr>
            ) : (
              list.map((c, i) => (
                <tr key={c.id ?? String(i)} style={{ cursor: 'pointer' }} onClick={() => props.onPick(c)}>
                  <td>{c.name}</td>
                  <td className={ui.cellMuted}>{[c.dept, c.position].filter(Boolean).join(' · ')}</td>
                  <td>{c.mobile || c.phone}</td>
                  <td>{c.email}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Modal>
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
