/**
 * IMC PO 엑셀 표 계산 (팀장님 2026-12-08) — 세부작업 표(subtaskGrid.ts)와 같은 방식의 끌어서 복사.
 * 테스트가 이 파일을 불러오므로 상대 경로 import 만 쓴다.
 */
import type { DeductKind } from './imc'

export type Line = { jobId: string; subtask: string; day: string; amount: string; kind: DeductKind }

const LINE_KEYS = ['jobId', 'subtask', 'day', 'amount', 'kind'] as const

/** 끌어서 복사 — from 줄의 c 칸 값을 같은 열 위·아래 to 줄까지 그대로 (세부작업 표와 같다). */
export function fillPoLines(lines: readonly Line[], from: { r: number; c: number }, toR: number): Line[] {
  const src = lines[from.r]
  const key = LINE_KEYS[from.c]
  if (!src || !key) return [...lines]
  const [a, b] = from.r <= toR ? [from.r, toR] : [toR, from.r]
  return lines.map((l, i) => {
    if (i < a || i > b || i === from.r) return l
    // 작업을 바꾸면 소분류는 그 작업의 것이 아닐 수 있어 같이 복사한다.
    return key === 'jobId' ? { ...l, jobId: src.jobId, subtask: src.subtask } : { ...l, [key]: src[key] }
  })
}

