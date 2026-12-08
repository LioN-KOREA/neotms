/**
 * 행 선택 풀기 (팀장님 2026-12-08) — 행을 고른 뒤 행 번호 칸·우클릭 메뉴가 아닌 다른 곳을 누르면 선택을 푼다.
 * 세부작업 표·IMC PO 표가 같이 쓴다. 우클릭 메뉴가 떠 있는 동안은 그대로 둔다(메뉴 단추가 고른 행을 써야 한다).
 */
import { useEffect, type Dispatch, type SetStateAction } from 'react'

export function useRowDeselect(active: boolean, setRows: Dispatch<SetStateAction<Set<number>>>) {
  useEffect(() => {
    if (!active) return
    const onDown = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null
      if (t?.closest('[data-row-head]')) return
      setRows(new Set())
    }
    document.addEventListener('mousedown', onDown, true)
    return () => document.removeEventListener('mousedown', onDown, true)
  }, [active, setRows])
}
