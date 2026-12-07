/** 작업 그룹 코드 'J6012a7'(db/028 부터 뒤 두 자리) 또는 옛 'J6012' → 6012 (정렬용). 모양이 틀리면 맨 뒤. 화면과 시험이 같이 쓴다. */
export function groupNumber(code: string | null | undefined): number {
  // 새 모양: 번호(4자리 이상) + 끝 두 자리. 두 자리가 숫자뿐이어도('X601708') 끝 두 자리를 뗀다.
  const m = /^[A-Z](\d{4,})[a-z0-9]{2}$/.exec(code ?? '') ?? /^[A-Z](\d+)$/.exec(code ?? '')
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER
}
