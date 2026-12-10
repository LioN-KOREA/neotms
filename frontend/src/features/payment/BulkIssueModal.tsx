/**
 * 결제 > 청구 요청 — 발행 처리 (팀장님 2026-12-10).
 * 목록에서 고른 요청 건(상태 '요청')을 한 번에 발행 처리한다. 카드결제 건은 '결제 완료'로 처리된다.
 *   * 발행일 일괄 입력 — 하나만 적으면 모든 줄에 적용.
 *   * 발행일 개별 지정 (기본 접힘) — 입력창 시트: PRCODE · 청구 분류 · 금액(청구금액 / 전체금액) · 발행일.
 *     발행일 칸은 어떤 날짜 모양이든 알아보고, ‹ › 하루씩, 달력 단추. 일괄 발행일을 바꾸면 모든 줄이 다시 그 날짜.
 *   * 줄마다 서버에 기존 [발행 완료](카드결제는 [결제 완료]) 와 같은 요청을 차례로 보낸다 — 실패한 줄만 창에 남는다.
 */
import { useState } from 'react'
import { useBillingRequestAction, type BillingRequest } from '@/apis/billing.api'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { InputSheet, type InputSheetColumn, type InputSheetRow } from '@/shared/ui/InputSheet'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { bulkIssueRows, readBulkIssue, type BulkIssueRow } from './bulkIssueModel'

export function BulkIssueModal({ rows: picked, onClose, onDone }: { rows: BillingRequest[]; onClose: () => void; onDone: (message: string) => void }) {
  const run = useBillingRequestAction()
  const [day, setDay] = useState(todayKst())
  const [sheet, setSheet] = useState<BulkIssueRow<BillingRequest>[]>(() => bulkIssueRows(picked, todayKst()))
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const columns: InputSheetColumn[] = [
    { key: 'code', label: 'PRCODE', width: 120, readOnly: true, link: (i) => (sheet[i] ? `/projects/${sheet[i].req.projectId}` : undefined) },
    { key: 'method', label: '청구 분류', width: 100, readOnly: true },
    { key: 'amount', label: '금액 (청구금액 / 전체금액)', width: 230, readOnly: true, align: 'right' },
    { key: 'day', label: '발행일', width: 150, date: true, required: true },
  ]
  const read = readBulkIssue(sheet)

  const applyAll = (v: string) => {
    setDay(v)
    if (v) setSheet((p) => p.map((r) => ({ ...r, cells: [r.cells[0]!, r.cells[1]!, r.cells[2]!, v] })))
  }

  const go = async () => {
    if (read.bad.size > 0) {
      setOpen(true)
      return
    }
    setBusy(true)
    setFailed(null)
    let ok = 0
    const left: BulkIssueRow<BillingRequest>[] = []
    let lastError = ''
    for (const r of sheet) {
      const issueDay = r.cells[3]!
      try {
        await run.mutateAsync({
          id: r.req.id,
          body: r.req.method === '카드결제' ? { action: 'card', day: issueDay } : { action: 'issue', day: issueDay },
        })
        ok++
      } catch (e) {
        left.push(r)
        lastError = e instanceof Error ? e.message : String(e)
      }
    }
    setBusy(false)
    if (left.length === 0) {
      onDone(`${String(ok)}건 발행 처리했습니다.`)
      onClose()
      return
    }
    setSheet(left)
    setOpen(true)
    setFailed(`${String(ok)}건은 처리했고, ${String(left.length)}건은 처리하지 못했습니다 (창에 남은 줄) — ${lastError}`)
    if (ok > 0) onDone(`${String(ok)}건 발행 처리했습니다.`)
  }

  const cardCount = sheet.filter((r) => r.req.method === '카드결제').length
  return (
    <Modal
      title={`발행 처리 — ${String(sheet.length)}건`}
      onClose={busy ? () => undefined : onClose}
      width={720}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={busy}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnBilling}`} disabled={busy || sheet.length === 0} onClick={() => void go()}>
            {busy ? '처리 중…' : `발행 처리 (${String(sheet.length)}건)`}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p className={ui.hint} style={{ margin: 0 }}>
          고른 요청 건을 발행 처리합니다. 처리한 내용은 프로젝트 청구·정산 탭에 남고 청구상태가 저절로 바뀝니다.
          {cardCount > 0 ? ` 카드결제 ${String(cardCount)}건은 '결제 완료'(발행일 = 결제일)로 처리됩니다.` : ''}
        </p>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10 }}>
          <DateField id="bulk-issue-day" label="발행일 일괄 입력" value={day} onChange={applyAll} />
          <span className={ui.hint} style={{ paddingBottom: 6 }}>
            여기 적은 날짜가 모든 줄에 들어갑니다.
          </span>
        </div>

        <div>
          <button type="button" className={ui.btnLink} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? '▾' : '▸'} 발행일 개별 지정{read.custom > 0 ? ` (${String(read.custom)}건 따로 지정)` : ''}
          </button>
          {open ? (
            <div style={{ marginTop: 8 }}>
              <p className={ui.hint} style={{ margin: '0 0 6px' }}>
                발행일 칸만 고칠 수 있습니다. 날짜는 12/10 · 20261210 · 2026-12-10 처럼 어떤 모양으로 쳐도 되고, 칸 양옆 ‹ › 로 하루씩, 오른쪽 달력 단추로 고릅니다.
              </p>
              <InputSheet<InputSheetRow & BulkIssueRow<BillingRequest>>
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
        {read.bad.size > 0 ? <p style={{ margin: 0, color: '#d93025', fontSize: 13 }}>발행일을 알아보지 못한 줄이 {read.bad.size}개 있습니다 — 개별 지정에서 빨간 줄을 고쳐 주세요.</p> : null}
        {failed ? <ErrorNotice error={failed} /> : null}
      </div>
    </Modal>
  )
}
