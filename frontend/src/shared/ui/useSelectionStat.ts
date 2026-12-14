/** 시트가 고른 칸 정보를 알리는 hook (팀장님 2026-12-14) — 보이는 자리는 SelectionStat.tsx. */
import { useEffect } from 'react'
import { selectedTexts, selectionStatText, type StatRange, type StatRow } from '../selectionStat'
import { publish } from '../selectionStatStore'

/** 시트가 고른 칸 정보를 알린다 — 화면을 떠나면 지운다. */
export function useSelectionStat(rows: readonly StatRow[], columnIds: readonly (string | number)[], ranges: readonly StatRange[]) {
  useSelectionStatValues(selectedTexts(rows, columnIds, ranges))
}
/** 고른 칸 글자를 직접 넘기는 시트용. */
export function useSelectionStatValues(values: readonly string[]) {
  const text = selectionStatText(values)
  useEffect(() => {
    publish(text)
  }, [text])
  useEffect(() => () => publish(null), [])
}

