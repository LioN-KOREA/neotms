/**
 * IMC 업무 워크시트 (팀장님 2026-12-08, db/033) — 프로젝트마다 시트 한 장.
 *
 * 왼쪽: 사람 고르기(IMC 직원) · 그 사람이 PM 인 IMC 프로젝트 · 펴고 접는 '종료 프로젝트' → 연도 → 프로젝트.
 * 오른쪽: 고른 프로젝트의 시트 — 제목, '프로젝트 수익 관리 현황'(세부작업) + 요약, '예산 사용내역'(IMC PO + PO 없는 줄).
 *
 * 고치기: 그 프로젝트의 PM 이거나 팀장 이상인 IMC 직원, 관리자 (서버가 mayEdit 로 알려 주고 쓰기마다 다시 본다).
 * 사용내역의 PO 없는 줄은 칸을 떠날 때 저장된다. [등록] = 그 줄 값을 채운 IMC PO 등록창, [PO 생성됨] = 그 PO 수정창.
 */
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useProfile } from '@/apis/queries/neotms.query'
import { useImcSheetPeople, useImcSheetProjects, type ImcSheetProject } from '@/apis/imcSheet.api'
import { ErrorNotice } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import { ImcProjectSheet } from './ImcGrid'
import css from './ImcSheetView.module.css'

const ENDED = '종료'
const FOLD_KEY = 'neotms.imcSheet.sideFolded'
/** 사람 고르기 글 — '{부서} | {이름} {직위}' (팀장님 2026-12-08). 빈 부분은 뺀다. */
const personLabel = (p: { id: string; name: string | null; team: string | null; position: string | null }) => {
  const who = [p.name ?? p.id, p.position].filter(Boolean).join(' ')
  return p.team ? `${p.team} | ${who}` : who
}

/* -------------------------------------------------------------------------- */
/* 화면 — 왼쪽 목록 + 시트                                                       */
/* -------------------------------------------------------------------------- */

export function ImcSheetView() {
  const { data: profile } = useProfile()
  const [params, setParams] = useSearchParams()
  const people = useImcSheetPeople()
  const staffId = params.get('s') || profile?.staffId || null
  const projects = useImcSheetProjects(staffId)
  const items = projects.data?.items ?? []
  const live = items.filter((p) => p.prjState !== ENDED)
  const ended = items.filter((p) => p.prjState === ENDED)
  const years = [...new Set(ended.map((p) => p.year))].sort((a, b) => b - a)
  const asked = params.get('p')
  const projectId = asked && items.some((p) => p.id === asked) ? asked : (live[0]?.id ?? null)
  const pickedEnded = ended.some((p) => p.id === projectId)
  const [endedOpen, setEndedOpen] = useState(false)
  const [yearOpen, setYearOpen] = useState<Set<number>>(new Set())
  // 왼쪽 목록 접기 (팀장님 2026-12-08) — 이 컴퓨터에 기억. 관리자의 시트 종류 손잡이(세로 가운데)는 그대로 두고 단추는 위쪽.
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLD_KEY) === '1')
  const fold = (v: boolean) => {
    setFolded(v)
    localStorage.setItem(FOLD_KEY, v ? '1' : '0')
  }

  const pick = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('p', id)
    setParams(next, { replace: true })
  }
  const pickPerson = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('s', id)
    next.delete('p')
    setParams(next, { replace: true })
  }
  const toggleYear = (y: number) => {
    const next = new Set(yearOpen)
    if (next.has(y)) next.delete(y)
    else next.add(y)
    setYearOpen(next)
  }

  const peopleList = people.data?.items ?? []
  const meListed = peopleList.some((p) => p.id === profile?.staffId)
  const projectButton = (p: ImcSheetProject) => (
    <button key={p.id} type="button" className={`${css.prj} ${p.id === projectId ? css.prjOn : ''}`} onClick={() => pick(p.id)} title={p.prjName ?? p.prjCode}>
      <span className={css.prjName}>{p.prjName || p.prjCode}</span>
      <span className={css.prjMeta}>
        {p.prjCode}
        {p.prjState ? <em>{p.prjState}</em> : null}
      </span>
    </button>
  )

  return (
    <div className={css.page}>
      {folded ? null : (
      <aside className={css.side}>
        <div className={css.sideHead}>IMC 업무 워크시트</div>
        <label className={css.personLabel} htmlFor="imc-sheet-person">
          사람
        </label>
        <select id="imc-sheet-person" className={ui.select} value={staffId ?? ''} onChange={(e) => pickPerson(e.target.value)}>
          {profile && !meListed ? <option value={profile.staffId}>나 ({profile.name})</option> : null}
          {peopleList.map((p) => (
            <option key={p.id} value={p.id}>
              {personLabel(p)}
            </option>
          ))}
        </select>

        <div className={css.group}>진행 프로젝트</div>
        {projects.isLoading ? <p className={css.empty}>불러오는 중…</p> : null}
        {!projects.isLoading && live.length === 0 ? <p className={css.empty}>PM 으로 들어간 진행 중인 IMC 프로젝트가 없습니다.</p> : null}
        {live.map(projectButton)}

        <button type="button" className={css.folder} aria-expanded={endedOpen || pickedEnded} onClick={() => setEndedOpen(!(endedOpen || pickedEnded))}>
          {endedOpen || pickedEnded ? '▾' : '▸'} 종료 프로젝트 <span>{ended.length}</span>
        </button>
        {endedOpen || pickedEnded
          ? years.map((y) => {
              const inYear = ended.filter((p) => p.year === y)
              const open = yearOpen.has(y) || inYear.some((p) => p.id === projectId)
              return (
                <div key={y} className={css.year}>
                  <button type="button" className={css.yearBtn} aria-expanded={open} onClick={() => toggleYear(y)}>
                    {open ? '▾' : '▸'} {y > 0 ? `${String(y)}년` : '연도 없음'} <span>{inYear.length}</span>
                  </button>
                  {open ? inYear.map(projectButton) : null}
                </div>
              )
            })
          : null}
        {(endedOpen || pickedEnded) && ended.length === 0 ? <p className={css.empty}>종료된 프로젝트가 없습니다.</p> : null}
      </aside>
      )}
      {/*
       * 접고 펴는 손잡이 — 목록과 시트의 경계, 세로 가운데보다 조금 아래 (팀장님 2026-12-08: 관리자 시트 종류 손잡이와
       * 나란히 붙지 않게). 모양은 그 손잡이와 같다.
       */}
      <div className={css.foldRail}>
        <button
          type="button"
          className={css.foldHandle}
          title={folded ? '프로젝트 목록 펼치기' : '프로젝트 목록 접기'}
          aria-label={folded ? '프로젝트 목록 펼치기' : '프로젝트 목록 접기'}
          aria-expanded={!folded}
          onClick={() => fold(!folded)}
        >
          {folded ? '»' : '«'}
        </button>
      </div>

      <main className={css.main}>
        <ErrorNotice error={projects.error ?? people.error} sticky />
        {projectId ? <ImcProjectSheet key={projectId} projectId={projectId} /> : <p className={css.empty}>왼쪽에서 프로젝트를 골라 주세요.</p>}
      </main>
    </div>
  )
}
