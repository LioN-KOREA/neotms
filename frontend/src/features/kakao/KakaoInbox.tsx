/**
 * 인계 탭의 '카카오 인계' (팀장님 2026-12-16) — 내게 온 대기 건. [인계 받기]하면 내 업무의 '카카오' 라벨 안에
 * 직접 입력 행으로 들어간다(라벨이 없으면 만든다). [거절]은 사유를 적고, 보낸 사람과 PM 팀장에게 알림이 간다.
 */
import { LinkText } from '@/features/pmsheet/LinkText'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { answerKakaoHandovers, pmKakaoKeys, useKakaoInbox, type KakaoInboxItem } from '@/apis/pmKakao.api'
import { fetchSheetOf, orderPmRows, prefKindFor, sheetKeyOf, writePmPref } from '@/apis/pmsheet.api'
import { askText } from '@/shared/ui/dialogs'
import ui from '@/shared/ui/ui.module.css'
import css from '@/features/pmsheet/PmSheet.module.css'
import { planKakaoAccept } from './kakaoAccept'

const COLS: { key: string; label: string }[] = [
  { key: 'handoverAt', label: '인계일' },
  { key: 'cusCodeName', label: '내용' },
  { key: 'cusMgrName', label: '업체 담당' },
  { key: 'lang', label: '번역어' },
  { key: 'trVolume', label: '원본 분량' },
  { key: 'jobEday', label: '납품일' },
  { key: 'jobTime', label: 'D·시간' },
  { key: 'remark', label: '비고' },
  { key: 'prjCode', label: 'PRCODE' },
  { key: 'path', label: '경로' },
]
const shown = (key: string, v: string) => (key === 'trVolume' && /^\d+(\.\d+)?$/.test(v) ? Number(v).toLocaleString('ko-KR') : v)

export function KakaoInbox(props: {
  onNotice: (m: string) => void
  onError: (m: string) => void
  /** 받은 뒤 — 내 업무로 넘어가 들어온 자리(pos)를 강조한다. */
  onAccepted?: (positions: number[]) => void
}) {
  const q = useKakaoInbox(true)
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const items = q.data?.items ?? []
  if (items.length === 0) return null

  const chosen = items.filter((i) => picked.has(i.key))
  const targets = chosen.length > 0 ? chosen : items

  const refresh = async () => {
    setPicked(new Set())
    await Promise.all([qc.invalidateQueries({ queryKey: pmKakaoKeys.inbox }), qc.invalidateQueries({ queryKey: pmKakaoKeys.view })])
    void qc.invalidateQueries({ queryKey: ['me', 'badges'] })
  }

  const accept = async (list: KakaoInboxItem[]) => {
    if (busy) return
    setBusy(true)
    try {
      const fresh = await fetchSheetOf('pm', null)
      const view = fresh.prefs.view ?? {}
      const plan = planKakaoAccept({ jobs: fresh.rows, freeRows: view.freeRows, labels: view.labels, items: list.map((i) => i.values), newLabelId: `kakao-${String(Date.now())}` })
      // 내 시트에 먼저 쓰고 그다음 '받음' — 중간에 끊겨도 인계가 사라지지 않는다.
      await writePmPref(undefined, prefKindFor('pm', 'view'), { ...view, freeRows: plan.freeRows, labels: plan.labels })
      const moved = fresh.rows.filter((j) => plan.jobPos.has(j.jobId) && plan.jobPos.get(j.jobId) !== j.ordNo).map((j) => ({ jobId: j.jobId, ordNo: plan.jobPos.get(j.jobId)! }))
      if (moved.length > 0) await orderPmRows(undefined, moved)
      await answerKakaoHandovers(list.map((i) => i.key), 'accept', null)
      await qc.invalidateQueries({ queryKey: sheetKeyOf('pm', null) })
      await refresh()
      props.onNotice(`${String(list.length)}건을 받았습니다. 내 업무의 '카카오' 라벨에 들어갔습니다.`)
      props.onAccepted?.(plan.positions)
    } catch (err) {
      props.onError(err instanceof Error ? err.message : '처리하지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  const reject = async (list: KakaoInboxItem[]) => {
    if (busy) return
    const reply = await askText({ title: '인계 거절', message: `${String(list.length)}건을 거절합니다. 사유를 적어 주세요.`, confirmLabel: '거절' })
    if (!reply?.trim()) return
    setBusy(true)
    try {
      await answerKakaoHandovers(list.map((i) => i.key), 'reject', reply.trim())
      await refresh()
      props.onNotice(`${String(list.length)}건을 거절했습니다.`)
    } catch (err) {
      props.onError(err instanceof Error ? err.message : '처리하지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  const toggle = (key: string) => {
    const next = new Set(picked)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setPicked(next)
  }

  return (
    <div className={css.hoWrap} style={{ flex: '0 0 auto' }}>
      <p style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '4px 0' }}>
        <b>카카오 인계 {items.length}건</b>
        <span className={ui.spacer} />
        <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnPrimary}`} disabled={busy} onClick={() => void accept(targets)}>
          {chosen.length > 0 ? `고른 ${String(chosen.length)}건 받기` : '모두 받기'}
        </button>
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} onClick={() => void reject(targets)}>
          {chosen.length > 0 ? `고른 ${String(chosen.length)}건 거절` : '모두 거절'}
        </button>
      </p>
      <table className={css.hoTable}>
        <thead>
          <tr>
            <th>고르기</th>
            <th>보낸 사람</th>
            {COLS.map((c) => (
              <th key={c.key}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.key}>
              <td style={{ textAlign: 'center' }}>
                <input type="checkbox" aria-label="고르기" checked={picked.has(i.key)} onChange={() => toggle(i.key)} />
              </td>
              <td>{i.fromName}</td>
              {COLS.map((c) => (
                <td key={c.key}><LinkText text={String(shown(c.key, i.values[c.key] ?? ''))} /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
