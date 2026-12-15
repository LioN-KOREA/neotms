/**
 * 결제 > 정산 확인 (팀장님 2026-12-07, 개편 2026-12-15 db/044) — 정산 확인 권한(경영지원부·시스템관리자).
 *
 * 위쪽 탭 두 개:
 *   * [업체별 정산 내역] — 업체마다 한 줄 (CustomerSettlementTab.tsx). 처음 화면 = 금년·발행일 기준.
 *   * [정산 등록 내역]   — TMS 에서 등록한 정산·이월금 한 줄씩, 경영지원부는 [삭제] (SettlementEntriesTab.tsx).
 * 탭 줄 오른쪽: [정산 등록](옛 '정산 내역 일괄 등록' — SettlementBulkModal) · [이월금 설정](CarryModal).
 */
import { useState } from 'react'
import { useProfile } from '@/apis/queries/neotms.query'
import { mayHandleSettlements } from '@/shared/billingAccess'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import { CarryModal } from './CarryModal'
import { CustomerSettlementTab } from './CustomerSettlementTab'
import { SettlementBulkModal } from './SettlementBulkModal'
import { SettlementEntriesTab } from './SettlementEntriesTab'

type Tab = 'customers' | 'entries'
const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'customers', label: '업체별 정산 내역' },
  { value: 'entries', label: '정산 등록 내역' },
]

export function SettlementsView() {
  const { data: profile } = useProfile()
  const allowed = mayHandleSettlements(profile)
  const [tab, setTab] = useState<Tab>('customers')
  const [modal, setModal] = useState<'bulk' | 'carry' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  if (profile && !allowed) {
    return (
      <div className={ui.page}>
        <ErrorNotice sticky error="정산 확인 권한이 없습니다. 시스템관리자에게 역할 관리에서 권한을 받아 주세요." />
      </div>
    )
  }

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          업체별 매출·청구·정산 현황입니다 (금액은 모두 <b>부가세 포함</b>). 입금 내역은 <b>정산 등록</b>으로 엑셀·구글 시트에서 붙여넣어 한꺼번에 등록하고 — PRCODE 가 없으면
          거래처명의 업체 정산으로 들어갑니다 — 옛 잔액은 <b>이월금 설정</b>으로 업체의 전기 이월에 더합니다.
        </p>
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}

      <div className={ui.card}>
        <div className={ui.cardHeader} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className={ui.jobTabs} role="tablist" aria-label="정산 확인 탭">
            {TABS.map((t) => (
              <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} className={`${ui.jobTab} ${tab === t.value ? ui.jobTabOn : ''}`} onClick={() => setTab(t.value)}>
                {t.label}
              </button>
            ))}
          </span>
          <span className={ui.spacer} />
          <button type="button" className={ui.btn} onClick={() => setModal('bulk')} title="엑셀·구글 시트에서 복사한 정산 내역을 붙여넣어 한꺼번에 등록">
            정산 등록
          </button>
          <button type="button" className={ui.btn} onClick={() => setModal('carry')} title="업체의 전기 이월에 금액(부가세 포함)을 더합니다">
            이월금 설정
          </button>
        </div>

        {tab === 'customers' ? <CustomerSettlementTab enabled={allowed} /> : <SettlementEntriesTab enabled={allowed} />}
      </div>

      {modal === 'bulk' ? <SettlementBulkModal onClose={() => setModal(null)} onDone={setNotice} /> : null}
      {modal === 'carry' ? <CarryModal onClose={() => setModal(null)} onDone={setNotice} /> : null}
    </div>
  )
}
