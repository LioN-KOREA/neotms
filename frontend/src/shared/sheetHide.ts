/**
 * 행·열 숨기기의 화살표 자리 (팀장님 2026-12-16) — 구글 스프레드시트처럼 숨긴 곳의 앞뒤 머리에 표시를 남긴다.
 * `before` 는 그 항목 바로 앞에, `after` 는 바로 뒤에 숨어 있는 항목들.
 */
export interface HiddenGaps {
  before: Map<string, string[]>
  after: Map<string, string[]>
}

export function hiddenGaps(all: readonly string[], isHidden: (id: string) => boolean): HiddenGaps {
  const before = new Map<string, string[]>()
  const after = new Map<string, string[]>()
  let run: string[] = []
  let prev: string | null = null
  for (const id of all) {
    if (isHidden(id)) {
      run.push(id)
      continue
    }
    if (run.length > 0) {
      before.set(id, run)
      if (prev !== null) after.set(prev, run)
      run = []
    }
    prev = id
  }
  if (run.length > 0 && prev !== null) after.set(prev, run)
  return { before, after }
}
