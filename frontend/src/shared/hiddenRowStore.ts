/** 이 컴퓨터에 남기는 숨긴 행 id (IMC 시트의 열 숨기기와 같은 방식). */
export function readHiddenRowIds(key: string): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(key) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
