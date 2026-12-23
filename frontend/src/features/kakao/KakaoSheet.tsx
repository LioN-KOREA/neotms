/**
 * PM 공용시트 "카카오" (팀장님 2026-12-16) — PM 모두가 함께 쓰는 시트 한 장.
 *
 * 시트 엔진은 대시보드와 같은 ImcDashGrid (실행취소·서식·열 숨기기·엑셀 받기·셀 수정 기록), 칸 배치는 kakaoModel.ts.
 * 여기서는 1행(B~E 합친 칸)의 단추 셋 [월별 라벨링] [완료 업무 숨김] [인계 받기] 와, 3행부터 줄 우클릭 '업무 생성'(빈 줄 하나)·'인계 받기'·'번역완료 처리'·'납품완료 처리'.
 * 인계는 누른 사람 본인의 인계 탭으로만 간다 — 1행에 내 이름이 적힌 언어 열의 '착수' 칸만, 받으면 '진행중' (팀장님 2026-12-22).
 */
import { useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { pmKakaoKeys, sendKakaoHandovers, usePmKakao } from '@/apis/pmKakao.api'
import { todayKst } from '@/shared/utils/format'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import { ImcDashGrid, type DashCellAction, type DashGridApi } from '@/features/imcdash/ImcDashGrid'
import { KakaoCreateModal } from './KakaoCreateModal'
import { createValues, isBlankRow, type KakaoForm } from './kakaoCreate'
import { cellKeyOfHandover, DELIVERED_STATUS, expandKakaoRow, HIDE_DONE_KEY, KAKAO_LANGS, kakaoRowMenu, kakaoSpec, halfRowId, kstMonth, lineIds, mergeFolds, MONTH_KEY, monthRowId, planKakaoStatus, pmKey, TRANSLATED_STATUS, WORKING_STATUS } from './kakaoModel'

/** 접고 편 월별 라벨 — 사람마다(이 브라우저), 기본과 다르게 한 것만. */
const FOLD_STORE = 'neotms.kakao.monthFold'
function readFolds(): Record<string, boolean> {
  try {
    const v = JSON.parse(window.localStorage.getItem(FOLD_STORE) ?? '{}') as unknown
    return v && typeof v === 'object' ? (v as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}

export function KakaoSheet() {
  const q = usePmKakao()
  const qc = useQueryClient()
  const data = q.data
  const [folds, setFolds] = useState(readFolds)
  const spec = useMemo(() => (data ? kakaoSpec({ staff: data.staff, handovers: data.handovers, year: data.year, folds }) : null), [data, folds])
  const api = useRef<DashGridApi | null>(null)
  const busy = useRef(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  /** '업무 생성' 창을 연 줄. */
  const [creating, setCreating] = useState<string | null>(null)

  const saveFolds = (change: Record<string, boolean>) => {
    const next = mergeFolds(folds, change, kstMonth())
    setFolds(next)
    try {
      window.localStorage.setItem(FOLD_STORE, JSON.stringify(next))
    } catch {
      /* 저장이 막힌 브라우저 — 이번 화면에서만 기억한다. */
    }
  }

  if (q.error) return <ErrorNotice error={q.error} sticky />
  if (!data || !spec) return <p className={ui.hint} style={{ padding: 12 }}>불러오는 중…</p>

  /**
   * 내 인계 탭으로 가져오기 — '착수' 칸만, 가져오면 그 칸을 '진행중' 으로 (팀장님 2026-12-22).
   * `cells` 가 있으면 우클릭 '인계 받기'(고른 줄·칸), 없으면 [인계 받기] 단추(모든 줄).
   * 고른 칸 중 언어 칸이 있으면 그 칸만, 없으면(줄 번호·다른 열) 그 줄의 내 언어 열 전부.
   */
  const take = async (act: DashCellAction, cells: { rowId: string; col: string }[] | null) => {
    if (busy.current) return
    busy.current = true
    try {
      const me = data.me
      const mine = KAKAO_LANGS.filter((l) => act.values[pmKey(l.col)] === me).map((l) => l.col)
      const langCols = new Set<string>(KAKAO_LANGS.map((l) => l.col))
      const byRow = new Map<string, string[]>()
      if (cells) {
        for (const c of cells) {
          if (c.rowId.startsWith('h')) continue
          const has = byRow.get(c.rowId) ?? []
          byRow.set(c.rowId, langCols.has(c.col) ? [...has, c.col] : has)
        }
        // 언어 칸을 하나도 안 골랐거나 줄 전체를 골랐으면 그 줄의 내 언어 열 전부 (다른 사람 칸을 '뺐다' 고 안내하지 않는다).
        for (const [rowId, cols] of byRow) if (cols.length === 0 || cols.length >= langCols.size) byRow.set(rowId, mine)
        if (byRow.size === 0) return
      } else {
        for (const rowId of lineIds(act.values)) byRow.set(rowId, mine)
      }
      if (mine.length === 0) {
        setNotice('1행에 내 이름이 적힌 언어 열이 없습니다.')
        return
      }
      const rowIds = [...byRow.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      const items = []
      let already = 0
      let notMine = 0
      for (const rowId of rowIds) {
        const r = expandKakaoRow({ values: act.values, rowId, staff: data.staff, handovers: data.handovers, today: todayKst(), take: { me, cols: byRow.get(rowId) } })
        items.push(...r.items)
        already += r.already.length
        notMine += r.notMine.length
      }
      const skipped = [already > 0 ? `이미 인계한 ${String(already)}건` : '', notMine > 0 ? `내 이름의 언어 열이 아닌 ${String(notMine)}건` : ''].filter(Boolean).join(', ')
      if (items.length === 0) {
        setNotice(skipped ? `가져올 건이 없습니다 — ${skipped}은(는) 뺐습니다.` : "가져올 건이 없습니다 — 내 언어 열에 '착수' 상태인 칸이 없습니다.")
        return
      }
      const done = await sendKakaoHandovers(items)
      // 가져온 칸은 진행중으로 — 한 번에 실행취소 된다.
      api.current?.writeKeys('인계 받기', Object.fromEntries(items.map((i) => [cellKeyOfHandover(i.key), WORKING_STATUS])))
      await qc.invalidateQueries({ queryKey: pmKakaoKeys.view })
      void qc.invalidateQueries({ queryKey: pmKakaoKeys.inbox })
      void qc.invalidateQueries({ queryKey: ['me', 'badges'] })
      setNotice(`${String(done.sent)}건을 내 인계 탭에 넣고 '진행중' 으로 바꿨습니다.${skipped ? ` (${skipped}은(는) 뺐습니다)` : ''}`)
    } catch (err) {
      setError(err)
    } finally {
      busy.current = false
    }
  }

  /** 줄 우클릭 '번역완료 처리'·'납품완료 처리' — 고른 줄들에 적용, 한 번에 실행취소. */
  const setStatus = (act: DashCellAction, kind: 'translated' | 'delivered') => {
    const rowIds = [...new Set((act.cells ?? [{ rowId: act.rowId, col: act.col }]).map((c) => c.rowId))].filter((id) => !id.startsWith('h'))
    const changes = planKakaoStatus(kind, act.values, rowIds, data.me)
    const n = Object.keys(changes).length
    if (n === 0) {
      setNotice(kind === 'translated' ? "고른 줄에 내 언어 열의 '진행중' 칸이 없습니다." : "고른 줄에 '착수'·'진행중'·'번역완료' 칸이 없습니다.")
      return
    }
    const label = kind === 'translated' ? '번역완료 처리' : '납품완료 처리'
    api.current?.writeKeys(label, changes)
    setNotice(`${String(rowIds.length)}줄의 ${String(n)}칸을 '${kind === 'translated' ? TRANSLATED_STATUS : DELIVERED_STATUS}' 로 바꿨습니다.`)
  }

  /** '업무 생성' 저장 — 공용 시트라 저장 직전에 그 줄이 아직 비었는지 다시 본다. 돌려주는 글 = 못 쓴 까닭. */
  const create = async (rowId: string, form: KakaoForm): Promise<string> => {
    const fresh = await q.refetch()
    if (fresh.error || !fresh.data) return '최신 시트를 확인하지 못했습니다. 잠시 뒤 다시 눌러 주세요.'
    const saved = Object.fromEntries(Object.entries(fresh.data.format.cells ?? {}).map(([k, c]) => [k, c.v]))
    const now = api.current?.readValues()
    if (!now) return '시트를 찾지 못했습니다.'
    if (!isBlankRow(saved, rowId) || !isBlankRow(now, rowId)) return '그 사이 이 줄에 내용이 적혔습니다. 창을 닫고 다른 빈 줄에서 만들어 주세요.'
    api.current?.writeKeys('업무 생성', createValues(form, rowId, data.year))
    // 지난 달 날짜로 만들면 접힌 라벨 안이라 안 보인다 — 그 라벨을 편다.
    if (form.day && now[MONTH_KEY] === '1') {
      const past = form.day.slice(0, 4) < kstMonth().slice(0, 4)
      saveFolds({ ...(past ? { [halfRowId(form.day)]: true } : {}), [monthRowId(form.day)]: true })
    }
    return ''
  }

  const onAction = (act: DashCellAction) => {
    if (act.action === 'create') setCreating(act.rowId)
    else if (act.action.startsWith('fold-')) {
      const [kind, id] = act.action.split(':')
      saveFolds({ [id!]: kind === 'fold-open' })
    }
    else if (act.action === 'month') api.current?.writeKeys('월별 라벨링', { [MONTH_KEY]: act.values[MONTH_KEY] === '1' ? '' : '1' })
    else if (act.action === 'done') {
      const on = act.values[HIDE_DONE_KEY] !== '1'
      api.current?.writeKeys('완료 업무 숨김', { [HIDE_DONE_KEY]: on ? '1' : '' })
      // 월별 라벨링 중에 숨기면 이번 달 말고는 모두 접는다 (팀장님 2026-12-23).
      if (on && act.values[MONTH_KEY] === '1') {
        const current = monthRowId(kstMonth())
        const labels = spec.build({ mayEdit: false, incl: false, values: act.values }).filter((r) => Object.values(r.cells).some((c) => c.fold))
        saveFolds(Object.fromEntries(labels.map((r) => [r.id, r.id === current])))
      }
    }
    else if (act.action === 'take') void take(act, null)
    else if (act.action === 'take-mine') void take(act, act.cells ?? [{ rowId: act.rowId, col: act.col }])
    else if (act.action === 'translated' || act.action === 'delivered') setStatus(act, act.action)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
      {error ? <ErrorNotice error={error} onDone={() => setError(null)} /> : null}
      <ImcDashGrid data={data} dataUpdatedAt={q.dataUpdatedAt} incl={false} spec={spec} apiRef={api} onCellAction={onAction} rowMenuItems={kakaoRowMenu} />
      {creating ? <KakaoCreateModal onClose={() => setCreating(null)} onSave={(form) => create(creating, form)} /> : null}
    </div>
  )
}
