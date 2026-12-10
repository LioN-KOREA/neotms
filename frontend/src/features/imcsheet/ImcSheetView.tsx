/**
 * IMC 업무 워크시트 (팀장님 2026-12-08, db/033) — 프로젝트마다 시트 한 장.
 *
 * 왼쪽: 사람 고르기(IMC 직원) · 그 사람이 PM 인 IMC 프로젝트 · 펴고 접는 '종료 프로젝트' → 연도 → 프로젝트.
 * 오른쪽: 고른 프로젝트의 시트 — 제목, '프로젝트 수익 관리 현황'(세부작업) + 요약, '예산 사용내역'(IMC PO + PO 없는 줄).
 *
 * 고치기: 그 프로젝트의 PM 이거나 팀장 이상인 IMC 직원, 관리자 (서버가 mayEdit 로 알려 주고 쓰기마다 다시 본다).
 * 사용내역의 PO 없는 줄은 칸을 떠날 때 저장된다. [등록] = 그 줄 값을 채운 IMC PO 등록창, [PO 생성됨] = 그 PO 수정창.
 *
 * MICE 업무 워크시트 (팀장님 2026-12-10) — kind="MICE": 같은 화면, 사람 고르기는 MICE 직원, 목록은 그 사람이
 * 총괄PM·담당PM·작업 담당PM 인 MICE 프로젝트, 시트는 산출내역서·지출상세내역 두 탭(ImcGrid 의 MICE 모양).
 */
import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useProfile } from '@/apis/queries/neotms.query'
import { useImcSheetPeople, useImcSheetProjects, type ImcSheetKind, type ImcSheetProject } from '@/apis/imcSheet.api'
import { ErrorNotice } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import { ImcProjectSheet } from './ImcGrid'
import css from './ImcSheetView.module.css'

const ENDED = '종료'
const FOLD_KEY = 'neotms.imcSheet.sideFolded'
const HANDLE_KEY = 'neotms.imcSheet.handleY'
/** 사람 고르기 글 — '{부서} | {이름} {직위}' (팀장님 2026-12-08). 빈 부분은 뺀다. */
const personLabel = (p: { id: string; name: string | null; team: string | null; position: string | null }) => {
  const who = [p.name ?? p.id, p.position].filter(Boolean).join(' ')
  return p.team ? `${p.team} | ${who}` : who
}

/* -------------------------------------------------------------------------- */
/* 화면 — 왼쪽 목록 + 시트                                                       */
/* -------------------------------------------------------------------------- */

export function ImcSheetView({ kind = 'IMC' }: { kind?: ImcSheetKind }) {
  const { data: profile } = useProfile()
  const [params, setParams] = useSearchParams()
  const people = useImcSheetPeople(kind)
  const staffId = params.get('s') || profile?.staffId || null
  const projects = useImcSheetProjects(staffId, kind)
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
  // 손잡이 높이 (끌어서 옮긴 자리, px — 목록·시트 경계 맨 위에서). 없으면 CSS 기본(가운데 +70px).
  const [handleY, setHandleY] = useState<number | null>(() => {
    const v = Number(localStorage.getItem(HANDLE_KEY))
    return Number.isFinite(v) && v > 0 ? v : null
  })
  const drag = useRef<{ startY: number; from: number; railH: number; moved: boolean } | null>(null)
  const dragged = useRef(false)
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
        <div className={css.sideHead}>{kind} 업무 워크시트</div>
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
        {!projects.isLoading && live.length === 0 ? <p className={css.empty}>PM 으로 들어간 진행 중인 {kind} 프로젝트가 없습니다.</p> : null}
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
      <div
        className={css.foldRail}
        title={folded ? '프로젝트 목록 펼치기' : '프로젝트 목록 접기'}
        // 겹선을 눌러도 접고 펼친다 (팀장님 2026-12-09) — 손잡이 누르기는 손잡이가 처리한다.
        onClick={(e) => {
          if (e.target === e.currentTarget) fold(!folded)
        }}
      >
        <button
          type="button"
          className={css.foldHandle}
          style={handleY !== null ? { top: handleY } : undefined}
          onPointerDown={(e) => {
            // 위아래로 끌어 옮긴다 (팀장님 2026-12-08). 거의 안 움직였으면 누르기(접기·펴기)로 본다.
            const rail = e.currentTarget.parentElement?.getBoundingClientRect()
            if (!rail) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { startY: e.clientY, from: handleY ?? e.currentTarget.getBoundingClientRect().top - rail.top + 28, railH: rail.height, moved: false }
          }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d) return
            const dy = e.clientY - d.startY
            if (!d.moved && Math.abs(dy) < 4) return
            d.moved = true
            setHandleY(Math.max(30, Math.min(d.railH - 30, d.from + dy)))
          }}
          onPointerUp={() => {
            const d = drag.current
            drag.current = null
            dragged.current = !!d?.moved
            if (d?.moved && handleY !== null) localStorage.setItem(HANDLE_KEY, String(Math.round(handleY)))
          }}
          onClickCapture={(e) => {
            if (dragged.current) {
              e.preventDefault()
              e.stopPropagation()
              dragged.current = false
            }
          }}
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
