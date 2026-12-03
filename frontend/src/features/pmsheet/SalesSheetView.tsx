/**
 * 영업 업무 워크시트 (팀장님 2026-12-03) — 영업담당자의 '나의 업무'.
 *
 *   * 행 = 내가 영업담당자(프로젝트의 영업 담당)인 프로젝트의 작업. 프로젝트·작업을 등록하면 바로 들어온다.
 *   * 열: Proj. No(작업 그룹) · Proj Code.(PRCODE) · 착수일 · 납품일 · 운영PM · 업체명 · 프로젝트명 · 담당자 ·
 *     Email · 연락처 · 물량 · 단가 · 할인액 · 금액(공급가액) · 정산 · 비고.
 *   * 고친 값은 작업·프로젝트에 저장된다(착수일·납품일 → 작업, 프로젝트명·담당자·정산 → 프로젝트).
 *     정산은 프로젝트 단위 — `12/03 발행`(세금계산서), `12/03 카드결제`, `12/03 나라빌 청구`.
 *   * PM 시트와 같은 화면(PmSheet)이고, 인계·완료 업무 탭은 없다.
 */
import { useState } from 'react'
import { useSalesSheet } from '@/apis/pmsheet.api'
import { ERROR_HIDE_MS, ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { PmSheet } from './PmSheet'
import css from './PmSheet.module.css'

export function SalesSheetView() {
  const q = useSalesSheet(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const show = (m: string) => {
    setError(null)
    setNotice(m)
    window.setTimeout(() => setNotice((n) => (n === m ? null : n)), 5000)
  }
  const fail = (m: string, hideMs = ERROR_HIDE_MS) => {
    setNotice(null)
    setError(m)
    window.setTimeout(() => setError((e) => (e === m ? null : e)), hideMs)
  }

  return (
    <div className={css.fullPage}>
      {notice || error ? (
        <div className={css.toastBox}>
          {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
          {error ? (
            <div onClick={() => setError(null)} title="눌러서 닫기" style={{ cursor: 'pointer' }}>
              <ErrorNotice error={new Error(error)} />
            </div>
          ) : null}
        </div>
      ) : null}
      <div className={css.fullBody}>
        {q.isLoading ? <p style={{ padding: 16 }}>영업 업무 워크시트를 불러오는 중…</p> : null}
        {!q.isLoading && (q.error || !q.data) ? <ErrorNotice error={q.error ?? new Error('시트를 불러오지 못했습니다.')} sticky /> : null}
        {q.data ? (
          <div className={css.sheetFrame}>
            <PmSheet sheet={q.data} mode="sales" onNotice={show} onError={fail} />
          </div>
        ) : null}
      </div>
    </div>
  )
}
