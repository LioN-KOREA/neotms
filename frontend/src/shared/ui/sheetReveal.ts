/**
 * 등록창 시트에서 쓰는 칸이 화면 밖으로 숨지 않게 (팀장님 2026-12-10, 모든 등록창 시트 공통 규칙).
 *  - Enter·방향키로 칸을 옮기거나 줄이 늘어나도, 고른 칸이 시트 상자 안과 창 안에 늘 보이도록 필요한 만큼만 굴린다.
 *  - 시트 머리(고정 줄)·맨 아래 고정 합계 줄에 가리지 않게 시트 상자에 scroll-padding 을 준다(sheetScrollPad).
 * 손으로 만든 HTML 표 시트: 시트 상자 onFocusCapture 에서 revealCell(e.target).
 * ReactGrid 시트(InputSheet): 칸이 바뀔 때 시트 상자 자체를 창 안에 보이게(시트 안 굴림은 ReactGrid 가 한다).
 */
import type { CSSProperties } from 'react'

export function revealCell(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

/** 시트 상자 style — 위 고정 머리 높이 · 아래 고정 합계 줄 높이 (px). */
export function sheetScrollPad(top: number, bottom = 8): CSSProperties {
  return { scrollPaddingTop: top, scrollPaddingBottom: bottom, scrollPaddingLeft: 40 }
}
