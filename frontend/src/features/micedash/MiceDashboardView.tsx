/**
 * 대시보드 > 대시보드(MICE) (팀장님 2026-12-14, db/043) — 모든 MICE 프로젝트 현황.
 *
 *   1. 위 숫자 칸 — 대시보드(IMC)와 같은 총 수주금액 · 발생 금액 · 원가 · 수익 · 수익률 (고른 해 MICE 프로젝트 전체).
 *   2. 시트 한 장(ImcDashGrid + miceDashModel) — MICE 역할·시스템관리자가 함께 고치고, 다른 사람은 보기만.
 */
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useMiceDashboard } from '@/apis/miceDashboard.api'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { formatMoney } from '@/shared/utils/money'
import { centsToText } from '@/features/imc/imc'
import { BulkCompleteProjectsButton } from '@/features/projects/BulkCompleteProjectsModal'
import ui from '@/shared/ui/ui.module.css'
import pm from '@/features/pmsheet/PmSheet.module.css'
import { dashTotals } from '@/features/imcdash/imcDashModel'
import { ImcDashGrid } from '@/features/imcdash/ImcDashGrid'
import { miceDashSpec } from './miceDashModel'
import { useMiceDashEditor } from './useMiceDashEditor'

const INCL_KEY = 'neotms.miceDash.incl'
const won = (c: bigint) => formatMoney(centsToText(c))

export function MiceDashboardView() {
  const [params, setParams] = useSearchParams()
  const year = Number(params.get('year') ?? '') || null
  const q = useMiceDashboard(year)
  const data = q.data
  const [incl, setInclState] = useState(() => localStorage.getItem(INCL_KEY) !== '0')
  const setIncl = (v: boolean) => {
    setInclState(v)
    localStorage.setItem(INCL_KEY, v ? '1' : '0')
  }
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
  }
  const editor = useMiceDashEditor(data?.projects ?? [])
  const spec = useMemo(() => (data ? miceDashSpec(data, editor.rights) : null), [data, editor.rights])
  const t = data ? dashTotals(data.projects, incl) : null
  const basis = incl ? '부·포' : '공급가'

  return (
    <div className={ui.page} style={{ display: 'flex', flexDirection: 'column', minHeight: 'calc(100vh - 80px)' }}>
      <div className={ui.card}>
        <div className={ui.cardHeader} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0 }}>대시보드(MICE)</h2>
          <span className={ui.hint}>모든 MICE 프로젝트 (보류·취소 제외){data && !data.mayEdit ? ' — 보기 전용' : ''}</span>
          <span style={{ flex: 1 }} />
          {data ? (
            <label className={ui.hint} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              연도
              <select className={ui.select} value={String(data.year)} onChange={(e) => setParam('year', e.target.value)}>
                {data.years.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}년
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <span className={pm.group} title="금액 보기 기준 — 위 숫자 칸과 아래 시트 모두">
            <button type="button" className={`${pm.tool} ${incl ? '' : pm.toolOn}`} style={{ width: 'auto', padding: '0 10px' }} aria-pressed={!incl} onClick={() => setIncl(false)}>
              공급가
            </button>
            <button type="button" className={`${pm.tool} ${incl ? pm.toolOn : ''}`} style={{ width: 'auto', padding: '0 10px' }} aria-pressed={incl} onClick={() => setIncl(true)}>
              부·포
            </button>
          </span>
          {/*
            프로젝트 일괄 완료처리 (팀장님 2026-12-29). 이 화면의 '보기 전용'(`data.mayEdit`)과
            걸지 않는다 — 그것은 **이 시트를 고칠 수 있는가**(MICE 역할·시스템관리자)이고, 이
            단추가 바꾸는 것은 시트가 아니라 누르는 사람 자신이 담당 PM 인 프로젝트다. 서버도
            PROJECT_UPDATE 와 `prj_pm_id` 로 따로 막으므로, 여기서 더 좁히면 **자기 프로젝트를
            정리할 권리**를 시트 편집 권한에 묶는 셈이 된다.
          */}
          <BulkCompleteProjectsButton
            className={`${ui.btn} ${ui.btnSm}`}
            onDone={() => q.refetch().then(() => undefined)}
          />
        </div>
        <div className={ui.cardBody}>
          <ErrorNotice error={q.error} sticky />
          {q.isLoading ? <p className={ui.hint}>불러오는 중…</p> : null}
          {t ? (
            <div className={ui.statGrid} style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
              <div className={ui.stat}>
                <span className={ui.statLabel}>총 수주금액 ({basis})</span>
                <span className={ui.statValue}>{won(t.sales)}</span>
              </div>
              <div className={`${ui.stat} ${ui.statInfo}`} title="청구 확인에 기록된 세금계산서 발행 금액">
                <span className={ui.statLabel}>발생 금액 — 세금계산서 발행 ({basis})</span>
                <span className={ui.statValue}>{won(t.issued)}</span>
              </div>
              <div className={ui.stat} title="프로젝트별 PO 발행 금액 (미승인 포함)">
                <span className={ui.statLabel}>원가 ({basis})</span>
                <span className={ui.statValue}>{won(t.cost)}</span>
              </div>
              <div className={`${ui.stat} ${ui.statOk}`}>
                <span className={ui.statLabel}>수익 ({basis})</span>
                <span className={`${ui.statValue} ${t.profit < 0n ? ui.statValueWarn : ''}`}>{won(t.profit)}</span>
              </div>
              <div className={`${ui.stat} ${ui.statWarn}`}>
                <span className={ui.statLabel}>수익률</span>
                <span className={ui.statValue}>{t.rate || '-'}</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
      {data && spec ? (
        <div className={ui.card} style={{ flex: '1 1 auto', display: 'flex', flexDirection: 'column', minHeight: 520 }}>
          <ImcDashGrid key={String(data.year)} data={data} dataUpdatedAt={q.dataUpdatedAt} incl={incl} spec={spec} onApiEdit={editor.apply} />
        </div>
      ) : null}
    </div>
  )
}
