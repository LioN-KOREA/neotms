/**
 * 수식 입력 안내 (팀장님 2026-12-29, 엑셀·구글 시트처럼) — 순수 부분.
 * 여기의 함수는 칸 주소를 쓰는 계산기(imcsheet/imcFormula)가 실제로 계산하는 것만 적는다.
 */
export const FORMULA_FUNCTIONS: Record<string, { args: readonly string[]; help: string }> = {
  ABS: { args: ['숫자'], help: '절댓값' },
  AND: { args: ['조건1', '[조건2, …]'], help: '모두 참이면 TRUE' },
  AVERAGE: { args: ['값1', '[값2, …]'], help: '평균' },
  CONCATENATE: { args: ['글1', '[글2, …]'], help: '글 잇기' },
  CONTAINS: { args: ['글', '찾을_글'], help: '글에 들어 있으면 TRUE' },
  COUNT: { args: ['값1', '[값2, …]'], help: '숫자 칸 수' },
  COUNTA: { args: ['값1', '[값2, …]'], help: '빈 칸이 아닌 칸 수' },
  HOUR: { args: ['시각'], help: '몇 시인지' },
  IF: { args: ['조건', '참일_때', '거짓일_때'], help: '조건에 따라 다른 값' },
  IFERROR: { args: ['값', '오류일_때'], help: '오류면 다른 값' },
  INT: { args: ['숫자'], help: '소수점 아래 버림' },
  ISBLANK: { args: ['값'], help: '비었으면 TRUE' },
  ISNUMBER: { args: ['값'], help: '숫자면 TRUE' },
  LEN: { args: ['글'], help: '글자 수' },
  MAX: { args: ['값1', '[값2, …]'], help: '가장 큰 값' },
  MIN: { args: ['값1', '[값2, …]'], help: '가장 작은 값' },
  NOT: { args: ['조건'], help: '참·거짓 뒤집기' },
  NOW: { args: [], help: '지금 날짜와 시각' },
  OR: { args: ['조건1', '[조건2, …]'], help: '하나라도 참이면 TRUE' },
  ROUND: { args: ['숫자', '자릿수'], help: '반올림' },
  ROUNDDOWN: { args: ['숫자', '자릿수'], help: '내림' },
  ROUNDUP: { args: ['숫자', '자릿수'], help: '올림' },
  SEARCH: { args: ['찾을_글', '글'], help: '몇 번째 글자인지' },
  SUM: { args: ['값1', '[값2, …]'], help: '합계' },
  TODAY: { args: [], help: '오늘 날짜' },
  VLOOKUP: { args: ['검색할_값', '표_범위', '열_인덱스_번호', '[범위_검색]'], help: '표의 첫 열에서 찾아 같은 줄의 값' },
}

/** 따옴표 글 안인지. */
const inString = (s: string) => (s.match(/"/g)?.length ?? 0) % 2 === 1

/** 커서 앞에서 치고 있는 함수 이름 조각과 그 후보. */
export function suggestAt(value: string, caret: number): { from: number; names: string[] } | null {
  const before = value.slice(0, caret)
  if (!value.startsWith('=') || inString(before) || /^[A-Za-z0-9_(]/.test(value.slice(caret))) return null
  const m = /[=(,+\-*/^&<>]\s*([A-Za-z]+)$/.exec(before)
  if (!m) return null
  const word = m[1]!.toUpperCase()
  const names = Object.keys(FORMULA_FUNCTIONS).filter((n) => n.startsWith(word))
  return names.length > 0 ? { from: caret - m[1]!.length, names } : null
}

/** 커서가 들어 있는 가장 안쪽 함수와 몇 번째 자리인지 (0부터). */
export function callAt(value: string, caret: number): { name: string; arg: number } | null {
  if (!value.startsWith('=')) return null
  const stack: { name: string; arg: number }[] = []
  let word = ''
  let quoted = false
  for (const ch of value.slice(1, caret)) {
    if (ch === '"') quoted = !quoted
    if (quoted || ch === '"') continue
    if (/[A-Za-z0-9_]/.test(ch)) word += ch
    else {
      if (ch === '(') stack.push({ name: word.toUpperCase(), arg: 0 })
      else if (ch === ')') stack.pop()
      else if (ch === ',' && stack.length > 0) stack[stack.length - 1]!.arg += 1
      word = ''
    }
  }
  for (let i = stack.length - 1; i >= 0; i -= 1) if (FORMULA_FUNCTIONS[stack[i]!.name]) return stack[i]!
  return null
}
