/**
 * PM 공용시트 "카카오" (팀장님 2026-12-16) — PM 모두가 함께 쓰는 시트 한 장.
 *
 * 시트 엔진은 대시보드와 같은 ImcDashGrid (실행취소·서식·열 숨기기·엑셀 받기·셀 수정 기록), 칸 배치는 kakaoModel.ts.
 * 여기서는 단추 셋: A1 [월별 라벨링], B1 [완료 업무 숨김/표시], 인계 열 [인계].
 */
import { useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { pmKakaoKeys, sendKakaoHandovers, usePmKakao } from '@/apis/pmKakao.api'
import { todayKst } from '@/shared/utils/format'
import { askConfirm } from '@/shared/ui/dialogs'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import { ImcDashGrid, type DashCellAction, type DashGridApi } from '@/features/imcdash/ImcDashGrid'
import { expandKakaoRow, HIDE_DONE_KEY, kakaoSpec, MONTH_KEY } from './kakaoModel'

export function KakaoSheet() {
  const q = usePmKakao()
  const qc = useQueryClient()
  const data = q.data
  const spec = useMemo(() => (data ? kakaoSpec({ staff: data.staff, handovers: data.handovers, year: data.year }) : null), [data])
  const api = useRef<DashGridApi | null>(null)
  const busy = useRef(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)

  if (q.error) return <ErrorNotice error={q.error} sticky />
  if (!data || !spec) return <p className={ui.hint} style={{ padding: 12 }}>불러오는 중…</p>

  const handover = async (act: DashCellAction) => {
    if (busy.current) return
    busy.current = true
    try {
      const { items, noPm, already } = expandKakaoRow({ values: act.values, rowId: act.rowId, staff: data.staff, handovers: data.handovers, today: todayKst() })
      const nameOf = (id: string) => data.staff.find((s) => s.id === id)?.name ?? id
      const skipped = [
        noPm.length > 0 ? `1행에 PM 이 없어 빠지는 언어: ${noPm.join(', ')}` : '',
        already.length > 0 ? `이미 인계한 언어: ${already.join(', ')}` : '',
      ].filter(Boolean)
      if (items.length === 0) {
        setNotice(skipped[0] ?? '인계할 언어가 없습니다 — 언어 칸에 상태를 적어 주세요 (취소 제외).')
        return
      }
      const byPm = new Map<string, string[]>()
      for (const i of items) byPm.set(i.to, [...(byPm.get(i.to) ?? []), i.lang])
      const ok = await askConfirm({
        title: '카카오 인계',
        message: `${String(byPm.size)}명에게 ${String(items.length)}건을 인계할까요?`,
        detail: [...[...byPm].map(([to, langs]) => `${nameOf(to)} — ${langs.join(', ')}`), ...skipped].join('\n'),
        confirmLabel: '인계',
      })
      if (!ok) return
      const done = await sendKakaoHandovers(items)
      await qc.invalidateQueries({ queryKey: pmKakaoKeys.view })
      void qc.invalidateQueries({ queryKey: pmKakaoKeys.inbox })
      void qc.invalidateQueries({ queryKey: ['me', 'badges'] })
      setNotice(`${String(done.sent)}건을 인계했습니다.${done.skipped > 0 ? ` (이미 인계된 ${String(done.skipped)}건은 뺐습니다)` : ''}`)
    } catch (err) {
      setError(err)
    } finally {
      busy.current = false
    }
  }

  const onAction = (act: DashCellAction) => {
    if (act.action === 'month') api.current?.writeKeys('월별 라벨링', { [MONTH_KEY]: act.values[MONTH_KEY] === '1' ? '' : '1' })
    else if (act.action === 'done') api.current?.writeKeys('완료 업무 숨김', { [HIDE_DONE_KEY]: act.values[HIDE_DONE_KEY] === '1' ? '' : '1' })
    else if (act.action === 'handover') void handover(act)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
      {error ? <ErrorNotice error={error} onDone={() => setError(null)} /> : null}
      <ImcDashGrid data={data} dataUpdatedAt={q.dataUpdatedAt} incl={false} spec={spec} apiRef={api} onCellAction={onAction} />
    </div>
  )
}
