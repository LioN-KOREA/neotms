import type { ReactNode } from 'react'
import { NumberInput } from '../../shared/ui/NumberInput'
import css from './quote.module.css'
import certs from './quote_certs.png'
import logo from './quote_logo.png'
import seal from './quote_seal.png'
import {
  COMPANY,
  lineAuto,
  lineOfBlank,
  MERGE_KEYS,
  mergeSpans,
  money,
  num,
  quoteTotals,
  type MergeKey,
  type QuoteDoc,
  type QuoteLine,
  type QuoteOverrides,
} from './quoteModel'

/**
 * 견적서 한 장 (팀장님 2026-12-01) — `editing` 이면 칸마다 고칠 수 있고, 아니면 문서 그대로(확정·PDF).
 * 모양은 샘플 엑셀 그대로: 로고·제목 / 발행 정보·회사 정보(직인) / 고객·담당자 / 품목 표 / 합계 다섯 줄 / 결제정보·비고 / 인증 로고.
 */
export function QuoteDocView(props: { doc: QuoteDoc; editing: boolean; onChange: (doc: QuoteDoc) => void }) {
  const { doc, editing } = props
  const t = quoteTotals(doc)
  const set = (patch: Partial<QuoteDoc>) => props.onChange({ ...doc, ...patch })
  const setLine = (i: number, patch: Partial<QuoteLine>) => set({ lines: doc.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) })
  const setOverride = (key: keyof QuoteOverrides, v: string | undefined) => {
    const next = { ...doc.overrides }
    if (v === undefined) delete next[key]
    else next[key] = v
    set({ overrides: next })
  }
  const spans = Object.fromEntries(MERGE_KEYS.map((k) => [k, mergeSpans(doc.lines, k)])) as Record<MergeKey, number[]>

  /** 글 칸 — 편집 중이면 입력칸, 아니면 글. */
  const text = (value: string, onChange: (v: string) => void, opts: { align?: 'c' | 'r'; multi?: boolean; minRows?: number; label: string }): ReactNode =>
    editing ? (
      opts.multi ? (
        <textarea className={css.area} aria-label={opts.label} value={value} rows={Math.max(opts.minRows ?? 2, value.split('\n').length)} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className={`${css.in} ${opts.align ? css[opts.align] : ''}`} aria-label={opts.label} value={value} onChange={(e) => onChange(e.target.value)} />
      )
    ) : (
      <span className={opts.multi ? css.pre : undefined}>{value}</span>
    )

  /** 숫자 칸 — 세 자리 쉼표, 소수는 0 이 아닐 때만 (팀장님 2026-12-02). '추후 협의' 같은 글도 적을 수 있다. */
  const numIn = (value: string, onChange: (v: string) => void, label: string): ReactNode => (
    <NumberInput bare allowText className={`${css.in} ${css.r}`} aria-label={label} value={value} onValueChange={onChange} />
  )

  /** 자동 계산 칸 — 적으면 그 값(노란 바탕, ↺ 로 자동으로), 비우면 자동. */
  const auto = (auto: number, manual: string | undefined | null, onChange: (v: string | undefined) => void, label: string): ReactNode => {
    const isManual = manual !== undefined && manual !== null
    if (!editing) return money(auto)
    return (
      <span className={css.autoWrap}>
        <NumberInput
          bare
          className={`${css.in} ${css.r} ${isManual ? css.manual : ''}`}
          aria-label={label}
          title={isManual ? '손으로 적은 값 — ↺ 를 누르면 자동 계산으로' : '자동 계산 — 고쳐 적을 수 있습니다'}
          value={isManual ? manual : String(auto)}
          onValueChange={(v) => onChange(v.trim() === '' ? undefined : v)}
        />
        {isManual ? (
          <button type="button" className={css.reset} title="자동 계산으로" onClick={() => onChange(undefined)}>
            ↺
          </button>
        ) : null}
      </span>
    )
  }

  /** 합쳐진 칸을 고치면 합쳐진 줄 모두가 바뀐다. */
  const setMerged = (i: number, key: MergeKey, v: string) => {
    const n = spans[key][i] ?? 1
    set({ lines: doc.lines.map((l, k) => (k >= i && k < i + n ? { ...l, [key]: v } : l)) })
  }
  const mergedCell = (i: number, key: MergeKey, label: string, colSpan?: number) => {
    const n = spans[key][i] ?? 1
    if (n === 0) return null
    return (
      <td className={css.c} rowSpan={n > 1 ? n : undefined} colSpan={colSpan}>
        {text(doc.lines[i]![key], (v) => setMerged(i, key, v), { align: 'c', label })}
      </td>
    )
  }

  const info = (k: string, v: ReactNode) => (
    <>
      <span className={css.k}>{k}</span>
      <span className={css.v}>{v}</span>
    </>
  )
  const coinMark = doc.coin && doc.coin !== 'KRW' ? ` (${doc.coin})` : ''

  return (
    <div className={css.page}>
      <div className={css.top}>
        <img className={css.logo} src={logo} alt="LioNKOREA Global Translation Services" />
        <div className={css.title}>견적서</div>
      </div>

      <div className={css.info}>
        <div className={css.infoBlock}>
          {info('발행일:', text(doc.issueDay, (v) => set({ issueDay: v }), { label: '발행일' }))}
          {info('납품방식:', text(doc.delivery, (v) => set({ delivery: v }), { label: '납품방식' }))}
          {info('결제방식:', text(doc.payMethod, (v) => set({ payMethod: v }), { label: '결제방식' }))}
          {/* 협의사항 — 여러 줄, 위아래로 넓게 (팀장님 2026-12-02). */}
          {info('협의사항:', text(doc.terms, (v) => set({ terms: v }), { label: '협의사항', multi: true, minRows: 4 }))}
        </div>
        <div className={css.infoBlock}>
          <img className={css.seal} src={seal} alt="직인" />
          {info('사업자:', <span className={css.bizNo}>{COMPANY.bizNo}</span>)}
          {info('상  호:', COMPANY.name)}
          {info('대표자:', COMPANY.ceo)}
          {info('', <span className={css.addr}>{COMPANY.address}</span>)}
        </div>
      </div>
      <div className={css.gap} />
      <div className={css.info} style={{ paddingTop: 0 }}>
        <div className={css.infoBlock}>
          {info('회사명:', text(doc.company, (v) => set({ company: v }), { label: '회사명' }))}
          {info('고객명:', text(doc.customer, (v) => set({ customer: v }), { label: '고객명' }))}
          {info('연락처:', text(doc.customerPhone, (v) => set({ customerPhone: v }), { label: '고객 연락처' }))}
          {info('E-Mail:', editing ? text(doc.customerEmail, (v) => set({ customerEmail: v }), { label: '고객 이메일' }) : <span className={css.mail}>{doc.customerEmail}</span>)}
        </div>
        <div className={css.infoBlock}>
          {info('담당자:', text(doc.staff, (v) => set({ staff: v }), { label: '담당자' }))}
          {info('직통번호:', text(doc.staffPhone, (v) => set({ staffPhone: v }), { label: '직통번호' }))}
          {info('Fax:', COMPANY.fax)}
          {info('E-Mail:', editing ? text(doc.staffEmail, (v) => set({ staffEmail: v }), { label: '담당자 이메일' }) : <span className={css.mail}>{doc.staffEmail}</span>)}
        </div>
      </div>

      <table className={css.table}>
        <colgroup>
          <col style={{ width: '4.2%' }} />
          <col style={{ width: '22.7%' }} />
          <col style={{ width: '20.8%' }} />
          <col style={{ width: '11.8%' }} />
          <col style={{ width: '9.7%' }} />
          <col style={{ width: '12.9%' }} />
          <col style={{ width: '17.9%' }} />
          {editing ? <col style={{ width: 18 }} /> : null}
        </colgroup>
        <thead>
          <tr>
            <th />
            <th>Material<b>서비스 항목</b></th>
            <th>Language<b>언어</b></th>
            <th>Deadline<b>마감일</b></th>
            <th>Page<b>페이지</b></th>
            <th>Unit Price<b>단가</b></th>
            <th>Amount<b>금액</b></th>
            {editing ? <th /> : null}
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l, i) => (
            <tr key={i}>
              <td className={css.no}>{i + 1}</td>
              {mergedCell(i, 'item', `${String(i + 1)}번 서비스 항목`)}
              {mergedCell(i, 'lang', `${String(i + 1)}번 언어`)}
              {mergedCell(i, 'deadline', `${String(i + 1)}번 마감일`)}
              <td className={css.r}>{editing ? numIn(l.volume, (v) => setLine(i, { volume: v }), `${String(i + 1)}번 페이지`) : shown(l.volume)}</td>
              <td className={css.r}>{editing ? numIn(l.price, (v) => setLine(i, { price: v }), `${String(i + 1)}번 단가`) : shown(l.price)}
                {l.vatIncl ? <span style={{ display: 'block', fontSize: '0.8em', color: '#8a6d1f' }}>VAT 포함</span> : null}
              </td>
              <td className={css.r}>{auto(l.amount !== null && num(l.amount) !== null ? num(l.amount)! : lineAuto(l), l.amount, (v) => setLine(i, { amount: v ?? null }), `${String(i + 1)}번 금액`)}</td>
              {editing ? (
                <td className={css.rowTool}>
                  <button type="button" className={css.rowBtn} title="이 줄 지우기" onClick={() => set({ lines: doc.lines.filter((_, k) => k !== i) })}>
                    ✕
                  </button>
                </td>
              ) : null}
            </tr>
          ))}
          {/* 샘플처럼 표 아래에 빈 줄을 둔다 — 품목이 적어도 표가 너무 짧지 않게. */}
          {Array.from({ length: Math.max(0, 4 - doc.lines.length) }, (_, k) => (
            <tr key={`blank${String(k)}`}>
              <td colSpan={editing ? 8 : 7} />
            </tr>
          ))}
          {editing ? (
            <tr>
              <td colSpan={8}>
                <button type="button" className={css.addLine} onClick={() => set({ lines: [...doc.lines, lineOfBlank()] })}>
                  + 줄 추가
                </button>
              </td>
            </tr>
          ) : null}
        </tbody>
        <tbody className={css.foot}>
          <tr className={css.sumRow}>
            <td colSpan={4}>합 &nbsp;계</td>
            <td className={css.r}>{auto(t.volume, doc.overrides.volume, (v) => setOverride('volume', v), '페이지 합계')}</td>
            <td />
            <td className={css.r} style={{ fontWeight: 700 }}>{auto(t.sum, doc.overrides.sum, (v) => setOverride('sum', v), '합계')}</td>
            {editing ? <td /> : null}
          </tr>
          <tr className={css.discount}>
            <td colSpan={6}>절 &nbsp;사</td>
            <td className={css.r}>{auto(t.discount, doc.overrides.discount, (v) => setOverride('discount', v), '절사')}</td>
            {editing ? <td /> : null}
          </tr>
          <tr>
            <td colSpan={6}>공급가액{coinMark}</td>
            <td className={css.r}>{auto(t.supply, doc.overrides.supply, (v) => setOverride('supply', v), '공급가액')}</td>
            {editing ? <td /> : null}
          </tr>
          <tr>
            <td colSpan={6}>부가세(VAT)</td>
            <td className={css.r}>{auto(t.vat, doc.overrides.vat, (v) => setOverride('vat', v), '부가세')}</td>
            {editing ? <td /> : null}
          </tr>
          <tr className={css.grand}>
            <td colSpan={6}>총합계(부가세 포함){coinMark}</td>
            <td className={css.r}>{auto(t.total, doc.overrides.total, (v) => setOverride('total', v), '총합계')}</td>
            {editing ? <td style={{ background: '#fff' }} /> : null}
          </tr>
        </tbody>
      </table>

      <div className={css.extra}>
        <b>결제정보</b>
        <div>{text(doc.payInfo, (v) => set({ payInfo: v }), { multi: true, label: '결제정보' })}</div>
        <b>비고</b>
        <div className={editing ? undefined : css.noteFirst}>{text(doc.note, (v) => set({ note: v }), { multi: true, label: '비고' })}</div>
      </div>
      <div className={css.certs}>
        <img src={certs} alt="ISO 17100 · ISO 9001 · GALA · ATA" />
      </div>
    </div>
  )
}

/** 수면 쉼표 모양, 글이면 그대로 (예: '추후 확정'). */
function shown(v: string): string {
  const n = num(v)
  return n === null ? v : money(n)
}
