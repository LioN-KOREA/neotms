/** 검색어 칸 안내 글 — '전체' 면 찾는 칸 이름들을, 아니면 그 칸 이름 (팀장님 2026-12-01). */
export function searchHint(fields: readonly { value: string; label: string }[], value: string): string {
  if (value === 'all') return `${fields.filter((f) => f.value !== 'all').map((f) => f.label).join(' · ')} 일부`
  return `${fields.find((f) => f.value === value)?.label ?? ''} 일부`
}
