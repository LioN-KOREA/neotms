/**
 * 정산 등록 창 (팀장님 2026-12-07, 2026-12-15 이름·거래처명 열·부가세 포함) — 결제 > 정산 확인.
 *
 * PRCODE · 거래처명 · 정산 유형 · 정산일 · 정산액 5열짜리 빈 시트. 엑셀·구글 시트에서 복사한 것을 아무 칸에나 붙여넣으면 그 칸부터 채운다.
 * PRCODE 는 없어도 된다 — 그러면 거래처명의 업체 정산(프로젝트 정산상태는 그대로). 정산액은 부가세 포함가.
 * [검사] 로 줄마다 결과를 보고, [확인] 으로 등록한다. 형식이 틀린 줄·없는 PRCODE/업체·정산 잔액을 넘는 줄(같은 프로젝트는 위에서부터 누적)은
 * 경고 뒤 빼고 나머지만 등록한다 (팀장님 결정). PRCODE 줄은 등록하면 프로젝트 정산상태·작업 진행상태가 저절로 바뀐다.
 */
import { useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { bulkSettlements, settlementKeys, type BulkInputRow, type BulkRowResult } from '@/apis/settlement.api'
import { askConfirm } from '@/shared/ui/dialogs'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { COL, emptyCells, pasteInto, readGrid, SETTLE_COLUMNS, type Cells } from './settlePaste'
import sh from './SettlementBulkModal.module.css'
import sub from '@/features/imc/SubtaskEditor.module.css'
import { useCopyMark } from '@/shared/ui/useCopyMark'
import { useSheetUndo } from '@/shared/ui/useSheetUndo'
import { revealCell, sheetScrollPad } from '@/shared/ui/sheetReveal'
import { useSheetRowMenu } from '@/shared/ui/useSheetRowMenu'

const START_ROWS = 30
const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const
const LAST_COL = SETTLE_COLUMNS.length - 1
const cellId = (r: number, c: number) => `stl-cell-${String(r)}-${String(c)}`
const won = (v: string | number) => `${Number(v).toLocaleString('ko-KR', { maximumFractionDigits: 3 })}원`

type Mark = { tone: 'ok' | 'bad'; text: string }

const SERVER_TEXT: Record<BulkRowResult['status'], (r: BulkRowResult) => string> = {
  ok: (r) => (r.projectId ? `등록 가능 · ${r.name ?? ''}` : `등록 가능 · 업체 정산 · ${r.name ?? ''}`),
  notFound: () => '없는 PRCODE',
  noCustomer: () => '없는 거래처명',
  ambiguous: () => '같은 이름 업체가 여럿 — PRCODE 를 넣어 주세요',
  noTarget: () => 'PRCODE 나 거래처명 중 하나는 있어야 함',
  over: (r) => `정산 잔액 초과 (남은 잔액 ${won(r.leftBefore ?? 0)}, 부가세 포함)`,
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

  /** 칸 복사·점선 테두리 (팀장님 2026-12-10). */
  const copy = useCopyMark()
  const onPaste = (row: number, col: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain')
    // 점선으로 복사한 칸 하나는 엑셀처럼 칸 값을 통째로 바꾼다 (팀장님 2026-12-10). 그 밖의 한 칸짜리는 보통 붙여넣기.
    const fromCell = copy.copied !== null && text === (grid[copy.copied.r]?.[copy.copied.c] ?? '')
    if (!fromCell && !/[\t\n]/.test(text.replace(/\r?\n+$/, ''))) return
    e.preventDefault()
    update(pasteInto(grid, row, col, text))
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
    let good: { line: number; value: BulkInputRow }[] = []
    const counts = { format: local.length - okLocal.length, notFound: 0, over: 0 }
    const missing: BulkRowResult['status'][] = ['notFound', 'noCustomer', 'ambiguous', 'noTarget']
    if (okLocal.length > 0) {
      const values = okLocal.map((r) => r.value)
      const res = await bulkSettlements(values, true)
      res.rows.forEach((s) => {
        const line = okLocal[s.index]!.line
        next[line] = { tone: s.status === 'ok' ? 'ok' : 'bad', text: SERVER_TEXT[s.status](s) }
        if (s.status === 'ok') good.push({ line, value: values[s.index]! })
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
      const sum = good.reduce((s, g) => s + Number(g.value.amount), 0)
      const ok = await askConfirm(
        bad > 0
          ? {
              title: '정산 등록',
              message: `문제가 있는 ${String(bad)}줄은 빼고 나머지 ${String(good.length)}줄을 등록할까요?`,
              detail: `${detail} — 빨간 줄은 등록되지 않습니다. 등록할 정산액 합 ${won(sum)}.`,
              confirmLabel: '빼고 등록',
              cancelLabel: '돌아가서 고치기',
              tone: 'warn',
            }
          : {
              title: '정산 등록',
              message: `${String(good.length)}줄을 등록할까요?`,
              detail: `정산액 합 ${won(sum)} (부가세 포함). PRCODE 가 있는 줄은 그 프로젝트의 정산상태가 바뀝니다.`,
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
          정산일은 1207·12/7·12.07·2026-12-07 같은 모양에 요일 (월) 이 붙어도 됩니다. <b>정산액은 부가세 포함가</b>입니다.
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
            onKeyDownCapture={undoer.onKeyDownCapture}
            onFocusCapture={(e) => {
              undoer.breakGroup()
              revealCell(e.target)
            }}
          >
            <table className={sh.grid}>
              <colgroup>
                <col style={{ width: 40 }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '18%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '13%' }} />
                <col style={{ width: '14%' }} />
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
                      {cells.map((v, c) => (
                        <td key={c} className={copy.isCopied(r, c) ? sub.copied : undefined} style={{ position: 'relative' }}>
                          <input
                            id={cellId(r, c)}
                            className={`${sh.cell} ${c === COL.amount ? sh.num : ''}`}
                            value={v}
                            placeholder={r === 0 && c === COL.method ? '카드결제 or 계좌송금' : undefined}
                            aria-label={`${LETTERS[c]!}${String(r + 1)} ${SETTLE_COLUMNS[c]!}`}
                            autoComplete="off"
                            spellCheck={false}
                            onFocus={() => setActive({ r, c })}
                            onKeyDown={onKey(r, c)}
                            onPaste={onPaste(r, c)}
                            onCopy={copy.onCopy(r, c, () => grid[r]?.[c] ?? '')}
                            onChange={(e) => update(grid.map((row, i) => (i === r ? (row.map((x, j) => (j === c ? e.target.value : x)) as Cells) : row)), `${String(r)}:${String(c)}`)}
                            disabled={busy}
                          />
                        </td>
                      ))}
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
