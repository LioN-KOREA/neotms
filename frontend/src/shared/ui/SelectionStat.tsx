/**
 * 고른 칸 정보 (팀장님 2026-12-14) — 구글 시트처럼 시트 탭 줄 오른쪽 끝에 오른쪽 정렬로.
 *   - 숫자가 있으면 '합계: 1,234' (숫자 칸만 더한다)
 *   - 숫자가 없으면 '개수: 4' (값이 있는 칸 수)
 * 칸을 두 개 이상 골랐을 때만 보인다. 모든 업무 워크시트(PM·영업·IMC·MICE)가 같이 쓴다:
 * 시트는 `useSelectionStat`(ui/useSelectionStat.ts) 로 알리고, 탭 줄은 `<SelectionStatSlot />` 을 둔다.
 */
import { useSyncExternalStore } from 'react'
import { currentStat, subscribe } from '../selectionStatStore'

/** 탭 줄 오른쪽 끝 자리. */
export function SelectionStatSlot() {
  const text = useSyncExternalStore(subscribe, currentStat)
  return (
    <span
      aria-live="polite"
      style={{
        marginLeft: 'auto',
        position: 'sticky',
        right: 0,
        flex: 'none',
        alignSelf: 'center',
        padding: '0 14px',
        fontSize: 12.5,
        color: '#3c4043',
        background: 'inherit',
        whiteSpace: 'nowrap',
        textAlign: 'right',
        minWidth: 60,
      }}
    >
      {text ?? ''}
    </span>
  )
}
