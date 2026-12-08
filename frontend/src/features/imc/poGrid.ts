/**
 * IMC PO 엑셀 표 계산 (팀장님 2026-12-08) — 세부작업 표(subtaskGrid.ts)와 같은 방식의 끌어서 복사.
 * 테스트가 이 파일을 불러오므로 상대 경로 import 만 쓴다.
 */
import type { DeductKind } from './imc'

/** day = 칸에 보이는 글(칸을 떠나면 'mm월 dd일'), iso = 그 글이 뜻하는 날짜 YYYY-MM-DD(해를 잃지 않게, 2026-12-08). */
/** poId = 이미 있는 PO 를 불러온 줄(수정), 없으면 새 PO (2026-12-08 여러 PO 한꺼번에 수정). */
/** memo = 지출내역 (팀장님 2026-12-08) — PO 의 po_name 에 저장, IMC 업무 워크시트의 '지출내역' 과 같은 값. */
export type Line = { poId?: string; jobId: string; subtask: string; day: string; iso?: string; memo?: string; amount: string; kind: DeductKind }

/** 'YYYY-MM-DD' → 'mm월 dd일' (팀장님 2026-12-08 — 지출일자는 칸을 떠나면 이 모양). */
export function dayLabel(iso: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso)
  return m ? `${m[1]!}월 ${m[2]!}일` : iso
}

/** 글을 날짜로 읽어 칸 모양으로 — 못 읽으면 글 그대로(iso 없음). */
export function withDay(l: Line, text: string, read: (t: string) => string | null): Line {
  // 보이는 글이 지금 날짜의 'mm월 dd일' 그대로면 해를 지킨다 (팀장님 2026-12-08 — 25-12-08 로 친 날이 칸을 오갈 때
  // 'mm월 dd일' 을 다시 읽어 올해로 바뀌던 문제). 해 없이 새로 친 글만 올해로 읽는다.
  if (l.iso && text.trim() === dayLabel(l.iso)) return { ...l, day: dayLabel(l.iso), iso: l.iso }
  const iso = read(text)
  return iso ? { ...l, day: dayLabel(iso), iso } : { ...l, day: text, iso: undefined }
}

/** 저장할 날짜 — 보이는 글이 iso 의 모양 그대로면 iso, 아니면 글을 다시 읽는다. */
export function lineIso(l: Line, read: (t: string) => string | null): string | null {
  if (l.iso && dayLabel(l.iso) === l.day) return l.iso
  return read(l.day)
}

const LINE_KEYS = ['jobId', 'subtask', 'day', 'memo', 'amount', 'kind'] as const

/** 끌어서 복사 — from 줄의 c 칸 값을 같은 열 위·아래 to 줄까지 그대로 (세부작업 표와 같다). */
export function fillPoLines(lines: readonly Line[], from: { r: number; c: number }, toR: number): Line[] {
  const src = lines[from.r]
  const key = LINE_KEYS[from.c]
  if (!src || !key) return [...lines]
  const [a, b] = from.r <= toR ? [from.r, toR] : [toR, from.r]
  return lines.map((l, i) => {
    if (i < a || i > b || i === from.r) return l
    // 작업을 바꾸면 소분류는 그 작업의 것이 아닐 수 있어 같이 복사한다.
    if (key === 'jobId') return { ...l, jobId: src.jobId, subtask: src.subtask }
    if (key === 'day') return { ...l, day: src.day, iso: src.iso }
    return { ...l, [key]: src[key] }
  })
}

