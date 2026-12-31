/**
 * 대시보드 > 대시보드(IMC) (팀장님 2026-12-09, db/037) — IMC 사용자의 팀 대시보드.
 *
 *   1. 전체 프로젝트 현황 — 총 수주금액 · 발생 금액(세금계산서 발행) · 원가 · 수익 · 수익률 (고른 해·팀 프로젝트 전체).
 *   2. IMC 전체 프로젝트 현황판 — 엑셀 모양 시트 한 장(ImcDashGrid), 같은 팀이 함께 보고 고친다.
 *
 * 맨 위 = 공급가/부·포 토글(두 곳 금액 모두), 연도(기본 올해), 관리자는 팀 고르기.
 */
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useImcDashboard } from '@/apis/imcDashboard.api'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { formatMoney } from '@/shared/utils/money'
import { centsToText } from '@/features/imc/imc'
import { BulkCompleteProjectsButton } from '@/features/projects/BulkCompleteProjectsModal'
import ui from '@/shared/ui/ui.module.css'
import pm from '@/features/pmsheet/PmSheet.module.css'
import { dashTotals, imcDashSpec } from './imcDashModel'
import { ImcDashGrid } from './ImcDashGrid'

const INCL_KEY = 'neotms.imcDash.incl'
const won = (c: bigint) => formatMoney(centsToText(c))

export function ImcDashboardView() {
  const [params, setParams] = useSearchParams()
  const team = params.get('team') ?? ''
  const year = Number(params.get('year') ?? '') || null
  const q = useImcDashboard(team, year)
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
  const spec = useMemo(() => (data ? imcDashSpec(data) : null), [data])
  const t = data ? dashTotals(data.projects, incl) : null
  const basis = incl ? '부·포' : '공급가'

  return (
    <div className={ui.page} style={{ display: 'flex', flexDirection: 'column', minHeight: 'calc(100vh - 80px)' }}>
      <div className={ui.card}>
        <div className={ui.cardHeader} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0 }}>대시보드(IMC)</h2>
          <span className={ui.hint}>{data?.team ? `${data.team} — 팀 IMC 프로젝트 (보류·취소 제외)` : '팀 IMC 프로젝트'}</span>
          <span style={{ flex: 1 }} />
          {/*
            팀 고르기 — 서버가 고를 수 있는 팀만 내려준다. 시스템관리자는 전부, 여러 팀에 걸쳐 있는
            사람(국장 — staff.mgr_team 에 'MICE 1팀, MICE 2팀' 처럼 쉼표로 적혀 있다, 팀장님 2026-12-31)은
            자기 팀들. 한 팀뿐인 사람은 빈 목록을 받아 고를 것이 없으므로 이 칸 자체가 안 보인다.
          */}
          {data && data.teams.length > 0 ? (
            <label className={ui.hint} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              팀
              <select className={ui.select} value={data.team} onChange={(e) => setParam('team', e.target.value)}>
                {data.team ? null : <option value="">팀을 고르세요</option>}
                {data.teams.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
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
            프로젝트 일괄 완료처리 (팀장님 2026-12-29). 팀·연도 고르기와 상관없이 늘 보인다 —
            대상은 화면이 보고 있는 팀이 아니라 **누르는 사람이 담당 PM 인 프로젝트**이고,
            그것을 서버가 정한다. 화면의 팀 선택으로 좁혀지는 것처럼 보이면 안 되므로 창의 설명이
            '내가 담당 PM 인' 을 굵게 적는다.
          */}
          <BulkCompleteProjectsButton
            className={`${ui.btn} ${ui.btnSm}`}
            onDone={() => q.refetch().then(() => undefined)}
          />
        </div>
        <div className={ui.cardBody}>
          <ErrorNotice error={q.error} sticky />
          {q.isLoading ? <p className={ui.hint}>불러오는 중…</p> : null}
          {data && !data.team && data.teams.length === 0 ? (
            <div className={`${ui.alert} ${ui.alertInfo}`} role="status">
              내 정보에 팀이 지정되어 있지 않아 팀 현황을 보여 드릴 수 없습니다. 시스템관리자에게 사용자 관리 [수정]에서 팀을 넣어 달라고 해 주세요.
            </div>
          ) : null}
          {t && data?.team ? (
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
      {data && data.team && spec ? (
        <div className={ui.card} style={{ flex: '1 1 auto', display: 'flex', flexDirection: 'column', minHeight: 520 }}>
          <ImcDashGrid key={`${data.team}|${String(data.year)}`} data={data} dataUpdatedAt={q.dataUpdatedAt} incl={incl} spec={spec} />
        </div>
      ) : data && data.teams.length > 0 ? (
        <p className={ui.hint}>위에서 팀을 고르면 그 팀의 현황판이 보입니다.</p>
      ) : null}
    </div>
  )
}
