/**
 * 정산 등록 창 (팀장님 2026-12-07, 2026-12-15 이름·거래처명 열·부가세 포함) — 결제 > 정산 확인.
 *
 * PRCODE · 거래처명 · 정산 유형 · 정산일 · 정산액 5열짜리 빈 시트. 엑셀·구글 시트에서 복사한 것을 아무 칸에나 붙여넣으면 그 칸부터 채운다.
 * PRCODE 는 없어도 된다 — 그러면 거래처명의 업체 정산(프로젝트 정산상태는 그대로). 정산액은 부가세 포함가.
 * [검사] 로 줄마다 결과를 보고, [확인] 으로 등록한다. 형식이 틀린 줄·없는 PRCODE/업체·정산 잔액을 넘는 줄(같은 프로젝트는 위에서부터 누적)은
 * 경고 뒤 빼고 나머지만 등록한다 (팀장님 결정). PRCODE 줄은 등록하면 프로젝트 정산상태·작업 진행상태가 저절로 바뀐다.
 *
 * 칸 모양 (팀장님 2026-12-15):
 *   * 정산일 — 모든 날짜 모양을 받아, 칸을 떠나면 'MM/DD(요일)' 로 보인다 (속으로는 YYYY-MM-DD). 못 알아본 값은 빨간 글자로 그대로.
 *   * 정산액 — 치는 동안부터 세 자리 쉼표 (NumberInput, 속으로는 쉼표 없는 숫자).
 *   * PRCODE 추천 — PRCODE 가 비고 거래처명·정산액이 있으면, 그 업체 프로젝트 가운데 매출액 또는 남은 정산 잔액이
 *     정산액과 같은 것을 서버에서 찾아 A 칸에 추천으로 띄운다. A 칸을 누르면 바로 목록, 골라야 들어간다.
 *   * 통화 (2026-12-21) — 정산액 오른쪽 잠긴 칸(F). 고르는 칸이 아니라, PRCODE 의 고객사·거래처명의 업체 통화가 저절로 채워진다 (서버 /settlements/coins).
 *   * 끌어서 복사 — 고른 칸 오른쪽 아래 초록 손잡이를 끌면 같은 값을 그대로 복사 (실행취소 됨).
 */
import { fitList } from '@/shared/ui/fitInView'
import { useEffect, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { bulkSettlements, settlementCoins, settlementKeys, suggestSettlementCodes, type BulkInputRow, type BulkRowResult, type SuggestPick } from '@/apis/settlement.api'
import { NumberInput } from '@/shared/ui/NumberInput'
import { askConfirm } from '@/shared/ui/dialogs'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { COL, dayShow, emptyCells, fillCells, fillTarget, normalizeDay, pasteInto, readGrid, SETTLE_COLUMNS, suggestKey, tidyCell, tidyGrid, type Cells } from './settlePaste'
import sh from './SettlementBulkModal.module.css'
import sub from '@/features/imc/SubtaskEditor.module.css'
import { useCopyMark } from '@/shared/ui/useCopyMark'
import { useCellPick } from '@/shared/ui/useCellPick'
import { useSheetUndo } from '@/shared/ui/useSheetUndo'
import { revealCell, sheetScrollPad } from '@/shared/ui/sheetReveal'
import { useSheetRowMenu } from '@/shared/ui/useSheetRowMenu'

const START_ROWS = 30
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const
const LAST_COL = SETTLE_COLUMNS.length - 1
const cellId = (r: number, c: number) => `stl-cell-${String(r)}-${String(c)}`
/** 통화 칸 열쇠 — PRCODE|거래처명. 둘 다 비면 null (그 줄은 통화 칸이 빈다). */
const coinKey = (cells: Cells): string | null => {
  const code = (cells[COL.code] ?? '').trim()
  const name = (cells[COL.customer] ?? '').trim()
  return code || name ? `${code}|${name}` : null
}
const won = (v: string | number) => `${Number(v).toLocaleString('ko-KR', { maximumFractionDigits: 3 })}원`

type Mark = { tone: 'ok' | 'bad'; text: string }

const BY_TEXT: Record<SuggestPick['by'], string> = { sales: '매출액 일치', left: '정산 잔액 일치', both: '매출액·잔액 일치' }

/** 해외 업체 줄 (db/045) — 정산액은 그 업체 통화로 읽고, 원화 환산을 덧붙인다. */
const fxNote = (r: BulkRowResult) => (r.coin ? ` · ${r.coin} 금액${r.amountKrw ? ` (원화 ${won(r.amountKrw)})` : ''}` : '')
const leftText = (r: BulkRowResult) =>
  r.coin ? `${r.coin} ${Number(r.leftBefore ?? 0).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}` : `${won(r.leftBefore ?? 0)}, 부가세 포함`

const SERVER_TEXT: Record<BulkRowResult['status'], (r: BulkRowResult) => string> = {
  ok: (r) => (r.projectId ? `등록 가능 · ${r.name ?? ''}${fxNote(r)}` : `등록 가능 · 업체 정산 · ${r.name ?? ''}${fxNote(r)}`),
  noRate: (r) => `${r.coin ?? ''} 환율을 찾지 못함 — 시스템관리자에게 환율 등록 부탁`,
  notFound: () => '없는 PRCODE',
  noCustomer: () => '없는 거래처명',
  ambiguous: () => '같은 이름 업체가 여럿 — PRCODE 를 넣어 주세요',
  noTarget: () => 'PRCODE 나 거래처명 중 하나는 있어야 함',
  over: (r) => `정산 잔액 초과 (남은 잔액 ${leftText(r)})`,
  noAmount: () => '정산액은 0보다 커야 함',
}

export function SettlementBulkModal({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const qc = useQueryClient()
  const [grid, setGrid] = useState<Cells[]>(() => Array.from({ length: START_ROWS }, emptyCells))
  const [marks, setMarks] = useState<Record<number, Mark>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [active, setActive] = useState<{ r: number; c: number }>({ r: 0, c: 0 })
  const filled = grid.filter((r) => r.some((c) => c.trim() !== '')).length
  const [thisYear] = useState(() => new Date().getFullYear())
  /** 지금 손대는 칸 — 정산일은 이 칸일 때만 적힌 그대로, 떠나면 MM/DD(요일). */
  const [editing, setEditing] = useState<string | null>(null)

  /** 끌어서 복사 중 — 시작 칸과 지금 닿은 끝 칸 (SubtaskEditor 와 같은 방식). */
  const [fill, setFill] = useState<{ from: { r: number; c: number }; to: { r: number; c: number } } | null>(null)
  const fillMove = (ev: ReactPointerEvent<HTMLSpanElement>) => {
    if (!fill) return
    const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-stl-pos]')
    if (!hit) return
    const [r, c] = (hit.dataset.stlPos ?? '').split(':').map(Number) as [number, number]
    const to = fillTarget(fill.from, { r, c })
    if (to.r !== fill.to.r || to.c !== fill.to.c) setFill({ from: fill.from, to })
  }
  const fillEnd = () => {
    if (fill && (fill.to.r !== fill.from.r || fill.to.c !== fill.from.c)) {
      update(fillCells(grid, fill.from, fill.to))
      setMarks({})
    }
    setFill(null)
  }
  const inFill = (r: number, c: number) => {
    if (!fill) return false
    return (
      r >= Math.min(fill.from.r, fill.to.r) &&
      r <= Math.max(fill.from.r, fill.to.r) &&
      c >= Math.min(fill.from.c, fill.to.c) &&
      c <= Math.max(fill.from.c, fill.to.c)
    )
  }

  /** PRCODE 추천 — 열쇠(거래처명|정산액)마다 후보. 줄이 끼거나 빠져도 열쇠는 그대로라 자리가 안 틀어진다. */
  const [picks, setPicks] = useState<Record<string, SuggestPick[]>>({})
  const [pickOpen, setPickOpen] = useState<{ r: number; left: number; top: number; width: number; above: number } | null>(null)
  const wantKeys = [...new Set(grid.map(suggestKey).filter((k): k is string => k !== null && !(k in picks)))]
  const wantSig = wantKeys.join('\n')
  useEffect(() => {
    if (!wantSig) return
    const keys = wantSig.split('\n')
    const t = setTimeout(() => {
      const rows = keys.map((k) => {
        const [customerName, amount] = k.split('|') as [string, string]
        return { customerName, amount }
      })
      suggestSettlementCodes(rows)
        .then((res) => {
          const got: Record<string, SuggestPick[]> = {}
          keys.forEach((k, i) => (got[k] = res.rows.find((x) => x.index === i)?.picks ?? []))
          setPicks((p) => ({ ...p, ...got }))
        })
        .catch(() => undefined) // 추천은 덤 — 실패해도 시트는 그대로 쓴다.
    }, 400)
    return () => clearTimeout(t)
  }, [wantSig])
  /** 통화 칸 — 열쇠(PRCODE|거래처명)마다 업체 통화. 값이 null 이면 못 찾은 줄. */
  const [coins, setCoins] = useState<Record<string, string | null>>({})
  const wantCoins = [...new Set(grid.map(coinKey).filter((k): k is string => k !== null && !(k in coins)))]
  const wantCoinSig = wantCoins.join('\n')
  useEffect(() => {
    if (!wantCoinSig) return
    const keys = wantCoinSig.split('\n')
    const t = setTimeout(() => {
      settlementCoins(
        keys.map((k) => {
          const [prjCode, customerName] = k.split('|') as [string, string]
          return { prjCode, customerName }
        }),
      )
        .then((res) => {
          const got: Record<string, string | null> = {}
          keys.forEach((k, i) => (got[k] = res.rows.find((x) => x.index === i)?.coin ?? null))
          setCoins((p) => ({ ...p, ...got }))
        })
        .catch(() => undefined) // 통화 칸은 덤 — 실패해도 시트는 그대로 쓴다 (검사 결과에 통화가 나온다).
    }, 400)
    return () => clearTimeout(t)
  }, [wantCoinSig])
  /** 줄의 통화 글자 — 줄이 비면 '', 알아보는 중이면 '', 못 찾으면 '-'. */
  const coinText = (cells: Cells): string => {
    const k = coinKey(cells)
    if (k === null || !(k in coins)) return ''
    return coins[k] ?? '-'
  }
  const picksOf = (r: number): SuggestPick[] => {
    const k = grid[r] ? suggestKey(grid[r]) : null
    return k ? (picks[k] ?? []) : []
  }
  const openPick = (r: number, el: HTMLElement) => {
    if (picksOf(r).length === 0) return setPickOpen(null)
    const b = el.getBoundingClientRect()
    setPickOpen({ r, left: b.left, top: b.bottom, width: Math.max(b.width, 320), above: b.top })
  }
  const choose = (r: number, code: string) => {
    setPickOpen(null)
    update(grid.map((row, i) => (i === r ? (row.map((x, j) => (j === COL.code ? code : x)) as Cells) : row)))
    setTimeout(() => focusCell(r, COL.customer))
  }

  /** 실행취소 (팀장님 2026-12-10, 모든 입력 시트). 한 칸에 이어 치는 글자는 한 단계. */
  const undoer = useSheetUndo<Cells[]>(grid, (next) => {
    setGrid(next)
    setMarks({})
    setError(null)
  })
  const update = (next: Cells[], key?: string) => undoer.change(next, key)
  /** 행 우클릭 — 위/아래 삽입·삭제 (모든 등록창 시트 공통). */
  const rowMenu = useSheetRowMenu({
    disabled: busy,
    onInsert: (at, n) => update([...grid.slice(0, at), ...Array.from({ length: n }, emptyCells), ...grid.slice(at)]),
    onDelete: (picked) => {
      const left = grid.filter((_, i) => !picked.has(i))
      update(left.length > 0 ? left : [emptyCells()])
    },
  })

  /* Ctrl 로 떨어진 칸 고르고 Delete (팀장님 2026-12-31). */
  const pick = useCellPick((cells) => {
    const out = new Set(cells.map((x) => `${String(x.r)}:${String(x.c)}`))
    update(grid.map((row, r) => row.map((v, c) => (out.has(`${String(r)}:${String(c)}`) ? '' : v)) as Cells))
  }, busy)
  /** 칸 복사·점선 테두리 (팀장님 2026-12-10). */
  const copy = useCopyMark()
  const onPaste = (row: number, col: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain')
    // 점선으로 복사한 칸 하나는 엑셀처럼 칸 값을 통째로 바꾼다 (팀장님 2026-12-10). 그 밖의 한 칸짜리는 보통 붙여넣기.
    const fromCell = copy.copied !== null && text === (grid[copy.copied.r]?.[copy.copied.c] ?? '')
    if (!fromCell && !/[\t\n]/.test(text.replace(/\r?\n+$/, ''))) return
    e.preventDefault()
    update(tidyGrid(pasteInto(grid, row, col, text), thisYear))
  }

  /** 엑셀처럼 칸 옮기기 — 방향키(글자 끝에서)·Enter(아래)·Tab(오른쪽)·Delete(칸 비우기는 기본 동작). */
  const focusCell = (r: number, c: number) => {
    const rr = Math.max(0, Math.min(grid.length - 1, r))
    const cc = Math.max(0, Math.min(LAST_COL, c))
    document.getElementById(cellId(rr, cc))?.focus()
  }
  const onKey =(r: number, c: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (copy.onKey(e)) return
    const el = e.currentTarget
    if (pickOpen?.r === r && c === COL.code) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setPickOpen(null)
        return
      }
      if (e.key === 'Enter' && !e.shiftKey && el.value === '') {
        e.preventDefault()
        const first = picksOf(r)[0]
        if (first) choose(r, first.prjCode)
        return
      }
    }
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0
    const atEnd = el.selectionStart === el.value.length
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault()
      if (r === grid.length - 1) update([...grid, emptyCells()])
      setTimeout(() => focusCell(r + 1, c))
    } else if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) {
      e.preventDefault()
      focusCell(r - 1, c)
    } else if (e.key === 'ArrowRight' && atEnd && c < LAST_COL) {
      e.preventDefault()
      focusCell(r, c + 1)
    } else if (e.key === 'ArrowLeft' && atStart && c > 0) {
      e.preventDefault()
      focusCell(r, c - 1)
    }
  }

  /** 검사 — 줄마다 표시. 등록할 수 있는 줄(시트 줄 번호와 값)과 문제 수를 돌려준다. */
  const check = async () => {
    const local = readGrid(grid, new Date().getFullYear())
    const next: Record<number, Mark> = {}
    const okLocal = local.filter((r) => r.ok)
    for (const r of local) if (!r.ok) next[r.line] = { tone: 'bad', text: r.problem }
    /** krw = 원화로 본 정산액 (해외 업체 줄은 서버가 바꾼 값), coin = 해외 업체 통화. */
    let good: { line: number; value: BulkInputRow; krw: number; coin: string | null }[] = []
    const counts = { format: local.length - okLocal.length, notFound: 0, over: 0 }
    const missing: BulkRowResult['status'][] = ['notFound', 'noCustomer', 'ambiguous', 'noTarget']
    if (okLocal.length > 0) {
      const values = okLocal.map((r) => r.value)
      const res = await bulkSettlements(values, true)
      res.rows.forEach((s) => {
        const line = okLocal[s.index]!.line
        next[line] = { tone: s.status === 'ok' ? 'ok' : 'bad', text: SERVER_TEXT[s.status](s) }
        if (s.status === 'ok') good.push({ line, value: values[s.index]!, krw: Number(s.amountKrw ?? values[s.index]!.amount), coin: s.coin ?? null })
        else if (missing.includes(s.status)) counts.notFound++
        else if (s.status === 'over') counts.over++
        else counts.format++
      })
    }
    good = good.sort((a, b) => a.line - b.line)
    setMarks(next)
    return { total: local.length, good, counts }
  }

  const run = async (save: boolean) => {
    if (filled === 0) {
      setError('붙여넣은 줄이 없습니다. 엑셀·구글 시트에서 PRCODE·거래처명·정산 유형·정산일·정산액 다섯 열을 복사해 첫 칸에 붙여넣어 주세요.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const { total, good, counts } = await check()
      if (!save) return
      const bad = total - good.length
      if (good.length === 0) {
        setError('등록할 수 있는 줄이 없습니다. 표의 결과 칸을 보고 고쳐 주세요.')
        return
      }
      const detail = [
        counts.over ? `정산 잔액 초과 ${String(counts.over)}줄` : '',
        counts.notFound ? `PRCODE·업체를 못 찾은 ${String(counts.notFound)}줄` : '',
        counts.format ? `형식 오류 ${String(counts.format)}줄` : '',
      ]
        .filter(Boolean)
        .join(' · ')
      // 외화 줄은 원화로 바꿔 더하고, 통화별 합도 따로 보인다 (2026-12-15).
      const sum = good.reduce((s, g) => s + g.krw, 0)
      const fxSums = [...new Set(good.map((g) => g.coin).filter((c): c is string => !!c))].map(
        (c) => `${c} ${good.filter((g) => g.coin === c).reduce((s, g) => s + Number(g.value.amount), 0).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}`,
      )
      const sumText = fxSums.length > 0 ? `${won(sum)} (원화 환산 — 외화 ${fxSums.join(' · ')} 포함)` : won(sum)
      const ok = await askConfirm(
        bad > 0
          ? {
              title: '정산 등록',
              message: `문제가 있는 ${String(bad)}줄은 빼고 나머지 ${String(good.length)}줄을 등록할까요?`,
              detail: `${detail} — 빨간 줄은 등록되지 않습니다. 등록할 정산액 합 ${sumText}.`,
              confirmLabel: '빼고 등록',
              cancelLabel: '돌아가서 고치기',
              tone: 'warn',
            }
          : {
              title: '정산 등록',
              message: `${String(good.length)}줄을 등록할까요?`,
              detail: `정산액 합 ${sumText} (부가세 포함). PRCODE 가 있는 줄은 그 프로젝트의 정산상태가 바뀝니다.`,
              confirmLabel: '등록',
              tone: 'question',
            },
      )
      if (!ok) return
      const res = await bulkSettlements(
        good.map((g) => g.value),
        false,
      )
      void qc.invalidateQueries({ queryKey: settlementKeys.list })
      void qc.invalidateQueries({ queryKey: ['billing'] })
      const late = res.rows.length - res.savedCount
      onDone(
        `정산 ${String(res.savedCount)}줄(프로젝트 ${String(res.projects)}개${res.customers > 0 ? ` · 업체 정산 ${String(res.customers)}곳` : ''})을 등록했습니다.` +
          (bad > 0 ? ` 문제 있던 ${String(bad)}줄은 뺐습니다.` : '') +
          (late > 0 ? ` 검사 뒤 잔액이 바뀐 ${String(late)}줄도 빠졌습니다.` : ''),
      )
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="정산 등록"
      onClose={onClose}
      width={900}
      isDirty={filled > 0}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={() => void run(false)} disabled={busy || filled === 0} title="등록하지 않고 줄마다 결과만 봅니다">
            검사
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void run(true)} disabled={busy || filled === 0}>
            {busy ? '처리 중…' : '확인'}
          </button>
          <button type="button" className={ui.btn} onClick={onClose} disabled={busy}>
            취소
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <p className={ui.hint} style={{ margin: 0 }}>
          엑셀·구글 시트에서 <b>PRCODE · 거래처명 · 정산 유형 · 정산일 · 정산액</b> 다섯 열을 복사해 <b>A1 칸</b>을 누르고 <b>Ctrl+V</b> 하세요 (다른 칸에서 붙이면 그 칸부터 채웁니다). 머리글 줄은 같이 붙여도 됩니다.
          <b>PRCODE 는 없어도 됩니다</b> — 그러면 거래처명의 업체 정산으로 들어갑니다(프로젝트 정산상태는 바뀌지 않음). 정산 유형은 카드결제·계좌송금 (카드·송금·이체 같은 말도 알아봅니다),
          정산일은 1207·12/7·12.07·2026-12-07 같은 어떤 날짜 모양이든 되고, 칸을 떠나면 12/07(월) 모양으로 바뀝니다. <b>정산액은 부가세 포함가</b>입니다.
          <b>통화 칸(F)은 업체 통화로 저절로 채워지고 바꿀 수 없습니다.</b> 해외 업체는 정산액을 그 업체 통화로 넣습니다 — 검사 결과에 원화 환산이 보입니다.
          PRCODE 를 비워 두고 거래처명·정산액을 쓰면, 매출액이나 정산 잔액이 맞는 프로젝트를 찾아 <b>A 칸에 추천</b>합니다 — A 칸을 누르면 목록이 뜹니다.
        </p>
        {/* 엑셀 창처럼 (팀장님 2026-12-07): 이름 칸·격자선·열 문자·행 번호, 고른 칸 초록 테두리. 아무 칸에서나 Ctrl+V. */}
        <div>
          <div className={sh.formulaBar}>
            <b>
              {LETTERS[active.c]}
              {active.r + 1}
            </b>
            <span>{grid[active.r]?.[active.c] || <span style={{ color: '#aaa' }}>엑셀·구글 시트에서 다섯 열을 복사해 A1 칸에서 Ctrl+V</span>}</span>
          </div>
          <div
            className={sh.sheet}
            style={sheetScrollPad(44)}
            {...pick.boxProps}
            onKeyDownCapture={(e) => {
              if (!pick.onKeyDown(e)) undoer.onKeyDownCapture(e)
            }}
            onFocusCapture={(e) => {
              undoer.breakGroup()
              revealCell(e.target)
            }}
            onScroll={() => setPickOpen(null)}
          >
            <table className={sh.grid}>
              <colgroup>
                <col style={{ width: 40 }} />
                <col style={{ width: '13%' }} />
                <col style={{ width: '17%' }} />
                <col style={{ width: '17%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: 64 }} />
                <col />
              </colgroup>
              <thead>
                <tr>
                  <th className={sh.corner} />
                  {SETTLE_COLUMNS.map((name, c) => (
                    <th key={name} className={sh.colHead}>
                      <span className={sh.letter}>{LETTERS[c]}</span>
                      <span className={sh.name}>{name}</span>
                    </th>
                  ))}
                  <th className={sh.colHead} title="업체 통화로 자동 — 바꿀 수 없습니다">
                    <span className={sh.letter}>{LETTERS[5]}</span>
                    <span className={sh.name}>통화</span>
                  </th>
                  <th className={sh.colHead}>
                    <span className={sh.letter}>&nbsp;</span>
                    <span className={sh.name}>검사 결과</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {grid.map((cells, r) => {
                  const mark = marks[r + 1]
                  return (
                    <tr key={r} className={`${active.r === r ? sh.activeRow : ''} ${mark?.tone === 'bad' ? sh.bad : ''} ${rowMenu.rowClass(r)}`} {...rowMenu.rowProps(r)}>
                      <td className={sh.rowHead} {...rowMenu.rowHeadProps(r)}>
                        {r + 1}
                      </td>
                      {cells.map((v, c) => {
                        const key = `${String(r)}:${String(c)}`
                        const setCell = (val: string) => update(grid.map((row, i) => (i === r ? (row.map((x, j) => (j === c ? val : x)) as Cells) : row)), key)
                        const common = {
                          id: cellId(r, c),
                          'aria-label': `${LETTERS[c]!}${String(r + 1)} ${SETTLE_COLUMNS[c]!}`,
                          autoComplete: 'off',
                          spellCheck: false,
                          disabled: busy,
                          onKeyDown: onKey(r, c),
                          onPaste: onPaste(r, c),
                          onCopy: copy.onCopy(r, c, () => grid[r]?.[c] ?? ''),
                        }
                        const onFocus = (e: React.FocusEvent<HTMLInputElement>) => {
                          setActive({ r, c })
                          setEditing(key)
                          if (c === COL.code && v === '') openPick(r, e.currentTarget)
                          else setPickOpen(null)
                        }
                        const onBlur = () => {
                          setEditing((k) => (k === key ? null : k))
                          if (c === COL.code) setPickOpen(null)
                          const tidy = tidyCell(c, grid[r]?.[c] ?? '', thisYear)
                          if (tidy !== (grid[r]?.[c] ?? '')) setCell(tidy)
                        }
                        const suggest = c === COL.code && v === '' ? picksOf(r) : []
                        const dayBad = c === COL.day && v.trim() !== '' && normalizeDay(v, thisYear) === null
                        return (
                          <td
                            key={c}
                            data-stl-pos={`${String(r)}:${String(c)}`}
                            className={[copy.isCopied(r, c) ? sub.copied : '', inFill(r, c) ? sub.fillRange : ''].join(' ').trim() || undefined}
                            style={{ position: 'relative' }}
                          >
                            {c === COL.amount ? (
                              <NumberInput
                                bare
                                {...common}
                                className={`${sh.cell} ${sh.num}`}
                                value={v}
                                onValueChange={setCell}
                                onFocus={onFocus}
                                onBlur={onBlur}
                              />
                            ) : (
                              <input
                                {...common}
                                className={`${sh.cell} ${suggest.length > 0 ? sh.suggestCell : ''}`}
                                value={c === COL.day && editing !== key && /^\d{4}-\d{2}-\d{2}$/.test(v) ? dayShow(v) : v}
                                style={dayBad ? { color: '#d93025' } : undefined}
                                title={dayBad ? '날짜로 알아보지 못했습니다' : undefined}
                                placeholder={
                                  suggest.length > 0
                                    ? `추천 ${suggest[0]!.prjCode}${suggest.length > 1 ? ` 외 ${String(suggest.length - 1)}` : ''}`
                                    : r === 0 && c === COL.method
                                      ? '카드결제 or 계좌송금'
                                      : undefined
                                }
                                onFocus={onFocus}
                                onBlur={onBlur}
                                onMouseDown={(e) => {
                                  if (c === COL.code && v === '' && document.activeElement === e.currentTarget) openPick(r, e.currentTarget)
                                }}
                                onChange={(e) => {
                                  if (c === COL.code) setPickOpen(null)
                                  setCell(e.target.value)
                                }}
                              />
                            )}
                            {suggest.length > 0 ? <span className={sh.suggestDot} aria-hidden title="PRCODE 추천이 있습니다" /> : null}
                            {!busy && ((fill && fill.from.r === r && fill.from.c === c) || (!fill && active.r === r && active.c === c)) ? (
                              <span
                                className={sub.handle}
                                title="끌어서 같은 값 복사"
                                onPointerDown={(e) => {
                                  e.preventDefault()
                                  e.currentTarget.setPointerCapture(e.pointerId)
                                  setPickOpen(null)
                                  setFill({ from: { r, c }, to: { r, c } })
                                }}
                                onPointerMove={fillMove}
                                onPointerUp={fillEnd}
                                onPointerCancel={() => setFill(null)}
                              />
                            ) : null}
                          </td>
                        )
                      })}
                      <td className={sh.coinCell} title="업체 통화로 자동으로 채워집니다 (바꿀 수 없음)">
                        {coinText(cells)}
                      </td>
                      <td className={sh.result} style={{ color: mark?.tone === 'bad' ? '#d93025' : mark ? '#188038' : undefined }} title={mark?.text}>
                        {mark?.text ?? ''}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {rowMenu.menuNode}
          {pickOpen ? (
            <div
              ref={(el) => fitList(el, { top: pickOpen.above, bottom: pickOpen.top })}
              className={sh.pickList}
              style={{ left: pickOpen.left, top: pickOpen.top, width: pickOpen.width }}
              role="listbox"
              aria-label="PRCODE 추천"
              onMouseDown={(e) => e.preventDefault()}
            >
              <div className={sh.pickHead}>PRCODE 추천 — 거래처명·정산액이 맞는 프로젝트 (Enter = 첫째, Esc = 닫기)</div>
              {picksOf(pickOpen.r).map((p) => (
                <button key={p.prjCode} type="button" role="option" aria-selected={false} className={sh.pickItem} onClick={() => choose(pickOpen.r, p.prjCode)}>
                  <b>{p.prjCode}</b>
                  <span className={sh.pickName}>{p.prjName ?? ''}</span>
                  <span className={sh.pickBy}>
                    {BY_TEXT[p.by]} · {p.by === 'sales' ? `매출 ${Number(p.sales).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}` : `잔액 ${Number(p.left).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}`}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => update([...grid, ...Array.from({ length: START_ROWS }, emptyCells)])} disabled={busy}>
            + 30줄 더
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`}
            onClick={() => update(Array.from({ length: START_ROWS }, emptyCells))}
            disabled={busy || filled === 0}
          >
            모두 지우기
          </button>
          <span className={ui.hint}>채운 줄 {filled}개</span>
        </div>
        {error ? <ErrorNotice error={error} /> : null}
      </div>
    </Modal>
  )
}
