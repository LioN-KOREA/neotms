/**
 * 결제 > 정산 확인 (팀장님 2026-12-07, 개편 2026-12-15 db/044) — 정산 확인 권한(경영지원부·시스템관리자).
 *
 * 위쪽 탭 네 개 (팀장님 2026-12-15, db/045):
 *   * [업체별 정산 내역(국내)] — 업체 통화 KRW·없음 (CustomerSettlementTab scope domestic). 처음 화면 = 금년·발행일 기준.
 *   * [업체별 정산 내역(해외)] — 업체 통화가 외화, 금액은 그 통화 (CustomerSettlementTab scope overseas).
 *   * [정산 등록 내역]   — TMS 에서 등록한 정산 한 줄씩, 경영지원부는 [삭제] (SettlementEntriesTab.tsx).
 *   * [이월금 등록 내역] — 이월금 한 줄씩, [수정]·[삭제] (CarryEntriesTab.tsx).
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
import { CarryEntriesTab } from './CarryEntriesTab'
import { SettlementEntriesTab } from './SettlementEntriesTab'

type Tab = 'customers' | 'overseas' | 'entries' | 'carries'
const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'customers', label: '업체별 정산 내역(국내)' },
  { value: 'overseas', label: '업체별 정산 내역(해외)' },
  { value: 'entries', label: '정산 등록 내역' },
  { value: 'carries', label: '이월금 등록 내역' },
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
          거래처명의 업체 정산으로 들어갑니다 — 옛 잔액은 <b>이월금 설정</b>으로 업체의 전기 이월에 더합니다. 해외 업체(업체 통화가 원화가 아닌 곳)는 정산액·이월금을 <b>그 업체 통화</b>로 넣습니다.
        </p>
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}

      <div className={ui.card}>
        {/* 폴더 탭 모양 (팀장님 2026-12-15 — 토글과 구분되게): 고른 탭이 아래 검색 줄과 이어진다. */}
        <div className={ui.pageTabBar}>
          <span className={ui.pageTabs} role="tablist" aria-label="정산 확인 탭">
            {TABS.map((t) => (
              <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} className={`${ui.pageTab} ${tab === t.value ? ui.pageTabOn : ''}`} onClick={() => setTab(t.value)}>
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

        {tab === 'customers' ? <CustomerSettlementTab key="dom" enabled={allowed} scope="domestic" /> : null}
        {tab === 'overseas' ? <CustomerSettlementTab key="abroad" enabled={allowed} scope="overseas" /> : null}
        {tab === 'entries' ? <SettlementEntriesTab enabled={allowed} /> : null}
        {tab === 'carries' ? <CarryEntriesTab enabled={allowed} onAdd={() => setModal('carry')} /> : null}
      </div>

      {modal === 'bulk' ? <SettlementBulkModal onClose={() => setModal(null)} onDone={setNotice} /> : null}
      {modal === 'carry' ? <CarryModal onClose={() => setModal(null)} onDone={setNotice} /> : null}
    </div>
  )
}
