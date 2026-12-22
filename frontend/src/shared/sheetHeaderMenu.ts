/**
 * 행 번호·열 머리 칸의 우클릭 되살리기 (팀장님 2026-12-22) — 행 높이 끌기(ReactGrid 의 조절 띠, 칸 아래쪽 11px)를 켜자 20px 짜리
 * 행 번호 칸의 60% 가까이를 띠가 덮어 그 자리를 우클릭하면 우리 메뉴 대신 브라우저 기본 메뉴가 떴다.
 * 시트 상자의 onContextMenuCapture 에 달면, 머리 칸 안이지만 글자 영역(data-header-inner) 밖(띠·여백)을 우클릭한 것을 글자 영역으로 넘긴다.
 */
export function forwardHeaderContextMenu(e: { target: EventTarget; clientX: number; clientY: number; preventDefault: () => void; stopPropagation: () => void }): void {
  const target = e.target
  if (!(target instanceof HTMLElement)) return
  const cell = target.closest<HTMLElement>('.rg-header-cell')
  if (!cell) return
  const inner = cell.querySelector<HTMLElement>('[data-header-inner]')
  if (!inner || inner.contains(target)) return
  e.preventDefault()
  e.stopPropagation()
  inner.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }))
}
