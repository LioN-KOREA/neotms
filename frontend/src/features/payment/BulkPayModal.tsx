/**
 * 결제 > 번역가 인보이스 › 외부 제출 인보이스 검토 — 지급 처리 (팀장님 2026-12-10).
 * 청구 요청 [발행 처리](BulkIssueModal)와 같은 방식: 목록에서 고른 '제출' 인보이스를 한 번에 지급 처리한다.
 *   * 지급일 일괄 입력 — 하나만 적으면 모든 줄에 적용.
 *   * 지급액·지급일 개별 입력 (기본 접힘) — 입력창 시트: 제출자 · PO · 인보이스 금액 · 지급액(기본 = 전체 금액) · 지급일.
 *     지급액이 인보이스 금액과 같으면 '전체지급', 적으면 '일부지급'. 지급일 칸은 어떤 날짜 모양이든 알아보고 ‹ › · 달력 단추.
 *     일괄 지급일을 바꾸면 모든 줄의 지급일이 다시 그 날짜.
 *   * 줄마다 서버에 기존 [전체지급]/[일부지급] 과 같은 요청을 차례로 보낸다 — 실패한 줄만 창에 남는다.
 */
import { useState } from 'react'
import { useActOnInvoice, type InvoiceSubmission } from '@/apis/invoiceSubmission.api'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { InputSheet, type InputSheetColumn, type InputSheetRow } from '@/shared/ui/InputSheet'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { bulkPayRows, normalizePayAmount, PAY_COL, payActionOf, readBulkPay, type BulkPayRow } from './bulkPayModel'

type Row = BulkPayRow<InvoiceSubmission>

export function BulkPayModal({ rows: picked, onClose, onDone }: { rows: InvoiceSubmission[]; onClose: () => void; onDone: (message: string) => void }) {
  const act = useActOnInvoice()
  const [day, setDay] = useState(todayKst())
  const [sheet, setSheet] = useState<Row[]>(() => bulkPayRows(picked, todayKst()))
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const columns: InputSheetColumn[] = [
    { key: 'submitter', label: '제출자', width: 90, readOnly: true },
    { key: 'po', label: 'PO', width: 170, readOnly: true },
    { key: 'total', label: '인보이스 금액', width: 140, readOnly: true, align: 'right' },
    { key: 'amount', label: '지급액', width: 130, align: 'right', required: true, normalize: normalizePayAmount },
    { key: 'day', label: '지급일', width: 150, date: true, required: true },
  ]
  const read = readBulkPay(sheet)

  const applyAll = (v: string) => {
    setDay(v)
    if (v) setSheet((p) => p.map((r) => ({ ...r, cells: r.cells.map((c, i) => (i === PAY_COL.day ? v : c)) })))
  }

  const go = async () => {
    if (read.bad.size > 0) {
      setOpen(true)
      return
    }
    setBusy(true)
    setFailed(null)
    let ok = 0
    const left: Row[] = []
    let lastError = ''
    for (const r of sheet) {
      const input = payActionOf(r)
      if (typeof input === 'string') {
        left.push(r)
        lastError = input
        continue
      }
      try {
        await act.mutateAsync({ id: r.inv.id, input })
        ok++
      } catch (e) {
        left.push(r)
        lastError = e instanceof Error ? e.message : String(e)
      }
    }
    setBusy(false)
    if (left.length === 0) {
      onDone(`${String(ok)}건 지급 처리했습니다.`)
      onClose()
      return
    }
    setSheet(left)
    setOpen(true)
    setFailed(`${String(ok)}건은 처리했고, ${String(left.length)}건은 처리하지 못했습니다 (창에 남은 줄) — ${lastError}`)
    if (ok > 0) onDone(`${String(ok)}건 지급 처리했습니다.`)
  }

  return (
    <Modal
      title={`지급 처리 — ${String(sheet.length)}건`}
      onClose={busy ? () => undefined : onClose}
      width={760}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={busy}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={busy || sheet.length === 0} onClick={() => void go()}>
            {busy ? '처리 중…' : `지급 처리 (${String(sheet.length)}건)`}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p className={ui.hint} style={{ margin: 0 }}>
          고른 인보이스를 지급 처리합니다. 지급액은 처음에 인보이스 전체 금액이 들어가 있고(전체지급), 개별 입력에서 줄이면 그 줄은 일부지급으로 처리됩니다.
          {read.partial > 0 ? ` 지금 일부지급 ${String(read.partial)}건.` : ''}
        </p>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10 }}>
          <DateField id="bulk-pay-day" label="지급일 일괄 입력" value={day} onChange={applyAll} />
          <span className={ui.hint} style={{ paddingBottom: 6 }}>
            여기 적은 날짜가 모든 줄에 들어갑니다.
          </span>
        </div>

        <div>
          <button type="button" className={ui.btnLink} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? '▾' : '▸'} 지급액·지급일 개별 입력
            {read.custom > 0 || read.partial > 0
              ? ` (${[read.partial > 0 ? `일부지급 ${String(read.partial)}건` : '', read.custom > 0 ? `지급일 따로 ${String(read.custom)}건` : ''].filter(Boolean).join(' · ')})`
              : ''}
          </button>
          {open ? (
            <div style={{ marginTop: 8 }}>
              <p className={ui.hint} style={{ margin: '0 0 6px' }}>
                지급액·지급일 칸만 고칠 수 있습니다. 지급액은 인보이스 통화 그대로 적습니다. 날짜는 12/10 · 20261210 · 2026-12-10 처럼 어떤 모양으로 쳐도 되고, 칸 양옆 ‹ › 로 하루씩, 오른쪽 달력 단추로 고릅니다.
              </p>
              <InputSheet<InputSheetRow & Row>
                columns={columns}
                rows={sheet}
                onChange={setSheet}
                makeRow={() => sheet[0]!}
                bad={read.bad}
                grow={false}
                rowMenu={false}
                disabled={busy}
                height={Math.min(320, 60 + sheet.length * 26)}
              />
            </div>
          ) : null}
        </div>
        {read.bad.size > 0 ? <p style={{ margin: 0, color: '#d93025', fontSize: 13 }}>고쳐야 할 줄이 {read.bad.size}개 있습니다 — 개별 입력에서 빨간 줄을 고쳐 주세요 ({[...read.bad.values()][0]}).</p> : null}
        {failed ? <ErrorNotice error={failed} /> : null}
      </div>
    </Modal>
  )
}
