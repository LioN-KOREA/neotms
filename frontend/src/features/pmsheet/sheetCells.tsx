/**
 * PM 시트의 ReactGrid 칸 종류.
 *
 * `sheet` — 이 시트의 거의 모든 칸. 보이는 글자(`text`)와 고칠 때의 글자(`raw`)가 **다르다**:
 * 날짜는 `11/13(금)` 으로 보이지만 고칠 때는 `2026-11-13`, 수식은 결과가 보이지만 고칠 때는
 * `=[분량]*2`. 기본 text 칸은 이 둘을 구별하지 못해서, 수식 칸을 한 번 열었다 닫으면 수식이
 * 결과 값으로 덮어써진다. 그래서 칸 종류를 하나 만들었다.
 *
 * 복사는 `text`(보이는 글자)가 나간다 — 엑셀·구글 시트에 붙였을 때 보던 그대로가 들어가도록.
 * 붙여넣기는 `update` 로 들어와 `text` 에 새 글자가 담긴다; 그 글자를 해석하는 것은 시트의 몫이다.
 */
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import {
  getCharFromKey,
  isAlphaNumericKey,
  isNavigationKey,
  keyCodes,
  type Cell,
  type CellTemplate,
  type Compatible,
  type Uncertain,
  type UncertainCompatible,
} from '@silevis/reactgrid'
import { FunnelIcon } from './menuIcons'
import { GhostInput } from './GhostInput'
import { CalendarGlyph } from '@/shared/ui/DateField'
import { PersonEditor } from './PersonEditor'
import css from './PmSheet.module.css'
import { openChoiceMenu } from '@/shared/ui/choiceMenu'
import { cellLink, type FoundLink } from '@/shared/sheetLink'
import { attachRefPicker } from './refPicker'
import { hideNoteHover, openLinkCard, rememberCell, showNoteHover } from './sheetPopups'
import { HeaderName } from './HeaderName'

export interface SheetCell extends Cell {
  type: 'sheet'
  /** 보이는 글자 (복사되는 글자). */
  text: string
  /** 고칠 때 입력칸에 들어가는 글자. 없으면 `text`. */
  raw?: string
  /** 날짜 칸 — 더블클릭하면 편집 대신 달력 (팀장님 2026-12-23). F2·Enter·바로 치기는 그대로. */
  onDatePick?: () => void
  /** 링크. `internal` 이면 앱 안 이동. */
  href?: string
  internal?: boolean
  onNavigate?: (href: string) => void
  /** 칸 서식에 저장된 링크 값 (sheetLink.ts) — 없으면 글 속의 주소에 자동으로 걸린다. */
  linkStored?: string | null
  linkText?: string | null
  /** 'docs.google.com/…' 처럼 http 없는 주소도 링크 (카카오 아지트·구글닥스). */
  looseLink?: boolean
  /** 링크 카드의 수정·제거 — 고칠 수 있는 칸만. */
  onLinkEdit?: () => void
  onLinkRemove?: (url: string) => void
  /** 수식을 치며 이 칸을 눌렀을 때 들어갈 주소 (주소창과 같은 것). */
  addr?: string
  addrA1?: string
  /** 화면 순서와 계산 순서가 달라 범위 대신 낱개 주소로 넣는 화면. */
  addrList?: boolean
  /** 칸 메모 — 있으면 오른쪽 위에 빨간 삼각형. */
  note?: string
  tooltip?: string
  /** 고를 수 있는 값(드롭다운). `free` 면 목록 밖 글자도 적을 수 있다(콤보). */
  choices?: string[]
  free?: boolean
  /** 번역가 칸의 '변경' 단추. */
  onOpen?: () => void
  openLabel?: string
  /** 승인된 PO 의 [보기] — 옅은 파랑 (팀장님 2026-12-02). */
  openApproved?: boolean
  /** 흐린 단추 — 다른 줄에 이미 쓴 원가보고서 내용 (팀장님 2026-12-14). */
  openMuted?: boolean
  /** 칸 안 글꼴·정렬 — ReactGrid 의 CellStyle 이 받지 않는 것들. */
  inner?: CSSProperties
  placeholder?: string
  /** 줄바꿈: 'wrap' 이면 여러 줄, 'clip' 이면 말줄임 없이 자름. 없으면 말줄임(…). */
  wrap?: 'wrap' | 'clip' | null
  /** 한 번 클릭으로 목록 열기(진행 상태). 칸의 화면 좌표를 넘긴다. */
  onQuickPick?: (x: number, y: number) => void
  /** 진행 상태: 오른쪽 ▾ 를 누르면 목록. */
  onCaret?: (x: number, y: number) => void
  /** 우클릭 메뉴 (이 열로 정렬 · 이 값으로 필터). */
  onMenu?: (x: number, y: number) => void
  /** 글자 앞의 작은 단추 (통합 행의 'M'). */
  /** `hover` — 마우스를 올렸을 때만 보인다 (라벨 추가 행의 +, 2026-11-30). */
  badge?: { text: string; title: string; onClick?: (x: number, y: number) => void; hover?: boolean; /** 'tag' = 누르는 단추가 아니라 작은 꼬리표 (IMC 소액부징수, 2026-12-09). */ tone?: 'tag' }
  /** 숨긴 행 화살표 (행 번호 칸, 팀장님 2026-12-16) — 누르면 펼친다. */
  gapAbove?: () => void
  gapBelow?: () => void
  /** 옆 칸을 덮는 칸 수 — ReactGrid 가 모든 칸에서 읽는다 (라벨 시작 행의 ⚙ 칸, 2026-11-30). */
  colspan?: number
  /** 엑셀 받기에서 세로로 합칠 줄 수 (화면은 inner 로 그린다, IMC/MICE 산출내역서 2026-12-14). */
  rowspan?: number
  /** 마우스를 올리면 보이는 ‹ › (납품일 하루씩). */
  step?: { onPrev: () => void; onNext: () => void; title: string; prevTitle?: string; nextTitle?: string; faint?: boolean }
  /** 고른 칸이면 ‹ › 를 늘 보인다 — 마우스를 옮기는 사이에 사라지지 않게 (팀장님 2026-11-26). */
  stepShown?: boolean
  /** 번역가·감수자 칸: 더블클릭하면 찾기 입력기 (팀장님 2026-11-26). */
  person?: { jobId: string | null; which: 'tr' | 'rv' }
  /** 경로 칸: 마우스를 올리면 오른쪽에 복사 단추 (팀장님 2026-11-26). */
  onCopyText?: () => void
  /** 고칠 수 없는 열에 덧붙인 글 — 원래 글자 뒤에 파란색으로 (팀장님 2026-11-26). */
  extra?: string
  /** 글자 뒤 회색 글 — 라벨 ⚙ 칸의 배치 노트 (팀장님 2026-11-30). */
  muted?: string
  /**
   * 덧붙임 칸의 원래 글자 — 입력할 때 입력란 앞에 회색 고정 글자로 보인다(고칠 수 없음, 팀장님 2026-11-30).
   * 입력란에는 덧붙일 글만 친다.
   */
  prefix?: string
  /**
   * 영업 정산 칸: 프로젝트가 소진하는 선결제 — 글자 앞에 '선결제 소진·코드', 코드를 누르면 장부 (팀장님 2026-12-03).
   * 칸 값(정산 방식·날짜)과는 따로다 — 고칠 때 입력란에는 들어가지 않는다.
   */
  prepay?: { codes: readonly { id: string; code: string }[]; onOpen: (id: string) => void; partial?: boolean }
  /** 글자 안 줄바꿈을 그대로 — 영업 정산 칸(청구 줄 / 정산 줄, 팀장님 2026-12-04). */
  multiline?: boolean
  /** 입력기에서 목록으로 고른 번역가 id (고친 결과에 실려 시트로 간다). */
  pickedId?: string | null
  /** 글자를 쳐서 편집을 시작함 (번역가 칸이 처음부터 그 글자로 찾게). */
  typedStart?: boolean
  /**
   * 직접 입력 + 자동완성 (IMC 시트 소분류, 팀장님 2026-12-08): 치는 글과 앞부분이 맞는 항목이 있으면 나머지를 회색으로
   * 보이고, Tab 을 누르면 그 글로 채운다.
   */
  /** '행|열' — 다른 사람이 고른 칸 표시(SheetPresence)가 찾는 자리. */
  pos?: string
  complete?: string[]
  /** complete 를 쉼표로 여러 개. */
  completeMulti?: boolean
  /** 달력 단추 (IMC 시트 지출일자) — 누르면 그 단추를 기준으로 달력을 연다. */
  onCalendar?: (anchor: HTMLElement) => void
  /** 단추만 있는 칸 — 글자 자리를 두지 않아 단추가 칸 정렬(가운데 등)을 따른다 (IMC 시트 TMS 등록, 팀장님 2026-12-08). */
  buttonOnly?: boolean
  /** 글자는 못 고치는 칸에도 ▾ 를 보인다 (IMC 시트 진행 상태 — 목록으로만 바꾼다). */
  caretAlways?: boolean
  /** 같은 칸의 단추를 더 — onOpen 단추 오른쪽에 나란히 (카카오 1행 [월별 라벨링] [완료 업무 숨김] [인계 받기], 팀장님 2026-12-22). */
  moreButtons?: { label: string; onClick: () => void; tone?: string }[]
  /** onOpen 단추의 색 (`.tone_*`). */
  openTone?: string
  /** 글 앞의 접기(−)·펼치기(+) 단추 — 완료 업무 라벨 줄과 같은 모양 (카카오 월별 라벨, 2026-12-23). */
  fold?: { open: boolean; onToggle: () => void; indent?: boolean }
  /** ▾ 를 칸 오른쪽 끝에 띄워 둔다 — 글자는 칸 가운데 그대로 (카카오 시트 언어 열, 팀장님 2026-12-22). */
  caretEdge?: boolean
}



/** 한 번 클릭 목록(onQuickPick)을 연 마우스 누름의 자리·횟수 — 뗄 때 같은 칸에서 한 번 누른 것인지 본다. */
let quickDown: { x: number; y: number; n: number } | null = null

let datalistSeq = 0

/** 링크 글자를 누른 자리 — 끌지 않고 한 번 누른 것만 카드를 연다. */
let linkDown: { x: number; y: number } | null = null

/** 그 칸의 링크 — 화면이 만든 링크(href)는 글 전체. */
const linkOfCell = (cell: SheetCell): FoundLink | null =>
  cell.buttonOnly ? null : cell.href ? { url: cell.href, start: 0, end: cell.text.length } : cellLink(cell.text, cell.linkStored, cell.looseLink, cell.linkText)

function linked(cell: SheetCell, link: FoundLink | null) {
  if (!link || !cell.text) return cell.text
  return (
    <>
      {cell.text.slice(0, link.start)}
      <span className={css.sheetLink} data-link="1">
        {cell.text.slice(link.start, link.end)}
      </span>
      {cell.text.slice(link.end)}
    </>
  )
}

function openCellLink(cell: SheetCell, link: FoundLink, box: Element) {
  const nav = cell.href && cell.internal && cell.onNavigate ? () => cell.onNavigate!(cell.href!) : undefined
  openLinkCard({ url: link.url, onNavigate: nav, onEdit: cell.href ? undefined : cell.onLinkEdit, onRemove: !cell.href && cell.onLinkRemove ? () => cell.onLinkRemove!(link.url) : undefined }, box.getBoundingClientRect())
}

/**
 * 입력기를 닫은 뒤 시트(숨은 칸)로 포커스를 돌려 놓는다 (2026-11-26). 번역가 입력기를 닫으면 포커스가
 * 페이지(body)로 빠져 Ctrl+Z 같은 시트 단축키가 먹지 않았다.
 */
function refocusGrid() {
  window.requestAnimationFrame(() => {
    const active = document.activeElement
    if (active && active !== document.body) return
    document.querySelector<HTMLInputElement>('.rg-hidden-element')?.focus({ preventScroll: true })
  })
}

/**
 * Ctrl(⌘)+누르기 = 떨어진 칸 더해 고르기 (팀장님 2026-12-31) — 그동안은 칸 안 단추·목록·링크가 눌리지 않고, 누름이 시트까지 간다.
 * 칸 틀에 isFocusable 을 두면 ReactGrid 4.1.17 이 Ctrl+클릭을 통째로 무시하므로 두지 않는다 (없으면 모든 칸이 고를 수 있다).
 */
const picking = (e: { ctrlKey: boolean; metaKey: boolean }) => e.ctrlKey || e.metaKey
const stopUnlessPicking = (e: ReactPointerEvent) => {
  if (!picking(e)) e.stopPropagation()
}

export class SheetCellTemplate implements CellTemplate<SheetCell> {
  getCompatibleCell(uncertain: Uncertain<SheetCell>): Compatible<SheetCell> {
    const text = typeof uncertain.text === 'string' ? uncertain.text : ''
    return { ...uncertain, type: 'sheet', text, value: Number.NaN } as Compatible<SheetCell>
  }

  update(cell: Compatible<SheetCell>, cellToMerge: UncertainCompatible<SheetCell>): Compatible<SheetCell> {
    // 붙여넣기·채우기 핸들: 들어온 글자를 그대로 새 '고칠 글자' 로.
    const text = typeof cellToMerge.text === 'string' ? cellToMerge.text : ''
    return this.getCompatibleCell({ ...cell, text, raw: text })
  }

  handleKeyDown(
    cell: Compatible<SheetCell>,
    keyCode: number,
    ctrl: boolean,
    shift: boolean,
    alt: boolean,
    key?: string,
    capsLock?: boolean,
  ): { cell: Compatible<SheetCell>; enableEditMode: boolean } {
    if (cell.nonEditable) return { cell, enableEditMode: false }
    if (key === 'DoubleClick' && cell.onDatePick) {
      // ReactGrid 가 상태를 고치는 중에 불리므로 한 박자 뒤에 연다.
      queueMicrotask(cell.onDatePick)
      return { cell, enableEditMode: false }
    }
    if (!ctrl && !alt && isAlphaNumericKey(keyCode) && !(shift && keyCode === keyCodes.SPACE) && !cell.choices) {
      // 글자를 치면 그 글자로 새로 쓰기 시작 — 엑셀과 같다.
      const char = getCharFromKey(key ?? '', shift, capsLock)
      return { cell: this.getCompatibleCell({ ...cell, text: char, raw: char, typedStart: true }), enableEditMode: true }
    }
    if (keyCode === keyCodes.DELETE || keyCode === keyCodes.BACKSPACE) {
      return { cell: this.getCompatibleCell({ ...cell, text: '', raw: '' }), enableEditMode: false }
    }
    return { cell, enableEditMode: keyCode === keyCodes.POINTER || keyCode === keyCodes.ENTER || keyCode === keyCodes.F2 }
  }

  handleCompositionEnd(cell: Compatible<SheetCell>, eventData: string) {
    // 한글 입력(IME) — 조합이 끝난 글자로 편집을 시작한다.
    return { cell: this.getCompatibleCell({ ...cell, text: eventData, raw: eventData, typedStart: true }), enableEditMode: !cell.nonEditable }
  }

  getClassName(cell: Compatible<SheetCell>): string {
    return `${css.sheetCell} ${cell.className ?? ''}`
  }

  render(
    cell: Compatible<SheetCell>,
    isInEditMode: boolean,
    onCellChanged: (cell: Compatible<SheetCell>, commit: boolean) => void,
  ) {
    if (!isInEditMode) {
      const link = linkOfCell(cell)
      const body = cell.buttonOnly ? null : (
        <span
          className={`${css.cellText} ${cell.badge ? css.cellTextFit : ''}`}
          style={
            cell.wrap === 'wrap'
              ? { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', textOverflow: 'clip' }
              : cell.multiline || cell.text.includes('\n')
                ? { whiteSpace: 'pre', textOverflow: 'clip' }
                : cell.wrap === 'clip'
                  ? { textOverflow: 'clip' }
                  : undefined
          }
        >
          {/* 선결제 정산: [선] 단추(누르면 그 선결제 장부) + '·전체 정산' / '·일부 정산' (팀장님 2026-12-04 2차). */}
          {cell.prepay && cell.prepay.codes.length > 0 ? (
            <>
              {cell.prepay.codes.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={css.prepayChip}
                  title={`선결제 ${p.code} 장부 보기`}
                  onPointerDown={stopUnlessPicking}
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    cell.prepay?.onOpen(p.id)
                  }}
                >
                  선
                </button>
              ))}
              {cell.text ? `·${cell.text}` : ''}
            </>
          ) : null}
          {cell.prepay && cell.prepay.codes.length > 0
            ? null
            : (cell.text ? linked(cell, link) : null) || (cell.placeholder && !cell.prepay?.codes.length ? <i className={css.placeholder}>{cell.placeholder}</i> : '')}
          {cell.extra ? <span style={{ color: '#1a73e8' }}>{cell.text ? ' ' : ''}{cell.extra}</span> : null}
          {cell.muted ? <span style={{ color: '#9aa0a6' }}>{cell.text ? ' ' : ''}{cell.muted}</span> : null}
        </span>
      )
      // 드롭다운 칸은 어디든 한 번 누르면 목록 (팀장님 2026-12-24) — 화면이 따로 정한 것이 없으면 공용 목록.
      const quickPick =
        cell.onQuickPick ??
        (cell.choices && !cell.nonEditable && !cell.step
          ? (x: number, y: number) =>
              openChoiceMenu(x, y, cell.choices!, cell.raw ?? cell.text, (text) => onCellChanged(this.getCompatibleCell({ ...cell, text, raw: text }), true))
          : undefined)
      const caretShown = !!cell.onCaret && (!cell.nonEditable || !!cell.caretAlways)
      const hasIcon = (!!cell.onCalendar && !cell.nonEditable) || (caretShown ? !cell.caretEdge : !!cell.choices && !cell.nonEditable && !cell.step)
      return (
        <div
          className={`${css.cellInner} ${hasIcon ? css.hasCaret : ''} ${cell.step ? css.hasStep : ''}`}
          style={cell.inner}
          title={cell.tooltip}
          onClickCapture={(e) => {
            if (!picking(e)) return
            e.preventDefault()
            e.stopPropagation()
          }}
          data-addr={cell.addr} data-a1={cell.addrA1} data-pos={cell.pos}
          data-addr-list={cell.addrList ? '' : undefined}
          onMouseEnter={cell.note ? (e) => showNoteHover(cell.note!, e.currentTarget.getBoundingClientRect()) : undefined}
          onMouseLeave={cell.note ? hideNoteHover : undefined}
          onContextMenu={
            cell.onMenu
              ? (e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  rememberCell(e.currentTarget)
                  hideNoteHover()
                  cell.onMenu?.(e.clientX, e.clientY)
                }
              : undefined
          }
          // 한 번 클릭 목록 — 마우스를 떼는 순간 바로 연다 (타이머 없음, 팀장님 2026-12-17: 0.1초 안에).
          // 누를 때 ReactGrid 가 칸을 다시 그려 안쪽 요소가 바뀌면 브라우저가 click 을 보내지 않으므로(사람 손으로 누를 때만
          // 겪는 일: 첫 클릭에 목록이 안 뜨고 더블클릭해야 했다), click 대신 누른 자리와 뗀 자리로 판단한다.
          // 끌어서 범위를 고른 것(4px 넘게 움직임)과 더블클릭(두 번째 누름)에는 열지 않는다 — 더블클릭은 직접 입력.
          onMouseDown={(e) => {
            hideNoteHover()
            linkDown = e.button === 0 && (e.target as Element).closest('[data-link]') ? { x: e.clientX, y: e.clientY } : null
            if (quickPick) quickDown = e.button === 0 ? { x: e.clientX, y: e.clientY, n: e.detail } : null
          }}
          onMouseUp={(e) => {
            const at = linkDown
            linkDown = null
            if (picking(e)) return
            // 링크 글자를 한 번 눌렀으면 카드 (바로 열지 않는다 — 구글 스프레드시트처럼).
            if (link && at && e.button === 0 && e.detail <= 1 && Math.abs(e.clientX - at.x) <= 4 && Math.abs(e.clientY - at.y) <= 4) {
              quickDown = null
              openCellLink(cell, link, e.currentTarget)
              return
            }
            if (!quickPick || picking(e)) return
            const down = quickDown
            quickDown = null
            if (!down || e.button !== 0 || down.n > 1 || e.detail > 1) return
            if (Math.abs(e.clientX - down.x) > 4 || Math.abs(e.clientY - down.y) > 4) return
            const r = e.currentTarget.getBoundingClientRect()
            if (down.x < r.left || down.x > r.right || down.y < r.top || down.y > r.bottom) return
            quickPick(r.left, r.bottom)
          }}
        >
          {cell.step ? (
            <button
              type="button"
              className={`${css.stepBtn} ${cell.step.faint ? css.stepFaint : ''} ${cell.stepShown ? css.stepOn : ''}`}
              title={cell.step.prevTitle ?? `${cell.step.title} 하루 앞으로`}
              onPointerDown={stopUnlessPicking}
              onClick={(e) => {
                e.stopPropagation()
                cell.step?.onPrev()
              }}
            >
              ‹
            </button>
          ) : null}
          {cell.fold ? (
            <button
              type="button"
              className={css.archiveToggle}
              style={{ flex: 'none', marginLeft: cell.fold.indent ? 18 : 0 }}
              title={cell.fold.open ? '접기' : '펼치기'}
              aria-label={cell.fold.open ? '접기' : '펼치기'}
              aria-expanded={cell.fold.open}
              onPointerDown={stopUnlessPicking}
              onClick={(e) => {
                e.stopPropagation()
                cell.fold?.onToggle()
              }}
            >
              {cell.fold.open ? '−' : '+'}
            </button>
          ) : null}
          {body}
          {/* 통합 행의 M — 숫자 뒤에 (팀장님 2026-11-25). */}
          {cell.badge ? (
            <button
              type="button"
              className={`${css.badgeBtn} ${cell.badge.hover ? css.badgeHover : ''} ${cell.badge.tone === 'tag' ? css.badgeTag : ''}`}
              title={cell.badge.title}
              onPointerDown={stopUnlessPicking}
              onClick={(e) => {
                e.stopPropagation()
                cell.badge?.onClick?.(e.clientX, e.clientY)
              }}
            >
              {cell.badge.text}
            </button>
          ) : null}
          {cell.step ? (
            <button
              type="button"
              className={`${css.stepBtn} ${css.stepNext} ${cell.step.faint ? css.stepFaint : ''} ${cell.stepShown ? css.stepOn : ''}`}
              title={cell.step.nextTitle ?? `${cell.step.title} 하루 뒤로`}
              onPointerDown={stopUnlessPicking}
              onClick={(e) => {
                e.stopPropagation()
                cell.step?.onNext()
              }}
            >
              ›
            </button>
          ) : null}
          {cell.onCopyText ? (
            <button
              type="button"
              className={`${css.stepBtn} ${css.stepNext} ${css.copyBtn} ${cell.stepShown ? css.stepOn : ''}`}
              title="경로 복사"
              aria-label="경로 복사"
              onPointerDown={stopUnlessPicking}
              onClick={(e) => {
                e.stopPropagation()
                cell.onCopyText?.()
              }}
            >
              <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
                <rect x="5.5" y="5.5" width="8" height="9" rx="1.3" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <path d="M10.5 3.2V2.8c0-.7-.6-1.3-1.3-1.3H3.8c-.7 0-1.3.6-1.3 1.3v6.4c0 .7.6 1.3 1.3 1.3h.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </svg>
            </button>
          ) : null}
          {cell.onOpen ? (
            <button
              type="button"
              className={cell.openTone ? `${css.pickBtn} ${css[`tone_${cell.openTone}`] ?? ''}` : cell.openApproved ? `${css.pickBtn} ${css.pickBtnApproved}` : cell.openMuted ? `${css.pickBtn} ${css.pickBtnMuted}` : css.pickBtn}
              title={cell.openApproved ? '승인된 PO' : cell.buttonOnly ? cell.tooltip : undefined}
              onPointerDown={stopUnlessPicking}
              onClick={(e) => {
                e.stopPropagation()
                cell.onOpen?.()
              }}
            >
              {cell.openLabel ?? '변경'}
            </button>
          ) : null}
          {cell.moreButtons?.map((b) => (
            <button
              key={b.label}
              type="button"
              className={b.tone ? `${css.pickBtn} ${css[`tone_${b.tone}`] ?? ''}` : css.pickBtn}
              onPointerDown={stopUnlessPicking}
              onClick={(e) => {
                e.stopPropagation()
                b.onClick()
              }}
            >
              {b.label}
            </button>
          ))}
          {cell.onCalendar && !cell.nonEditable ? (
            <button
              type="button"
              className={css.caretBtn}
              title="달력"
              aria-label="달력"
              onPointerDown={stopUnlessPicking}
              onClick={(e) => {
                e.stopPropagation()
                cell.onCalendar?.(e.currentTarget)
              }}
            >
              <CalendarGlyph />
            </button>
          ) : null}
          {cell.onCaret && (!cell.nonEditable || cell.caretAlways) ? (
            <button
              type="button"
              className={cell.caretEdge ? `${css.caretBtn} ${css.caretEdge}` : css.caretBtn}
              title="목록에서 고르기"
              aria-label="진행 상태 목록"
              onPointerDown={stopUnlessPicking}
              onClick={(e) => {
                e.stopPropagation()
                const r = e.currentTarget.closest(`.${css.cellInner}`)?.getBoundingClientRect() ?? e.currentTarget.getBoundingClientRect()
                cell.onCaret?.(r.left, r.bottom)
              }}
            >
              ▾
            </button>
          ) : cell.choices && !cell.nonEditable && !cell.step ? (
            <span className={css.caret}>▾</span>
          ) : null}
          {cell.gapAbove ? <GapArrow side="Top" onOpen={cell.gapAbove} /> : null}
          {cell.gapBelow ? <GapArrow side="Bottom" onOpen={cell.gapBelow} /> : null}
          {cell.note ? <span className={css.noteMark} /> : null}
        </div>
      )
    }

    const initial = cell.raw ?? cell.text
    if (cell.complete) {
      return (
        <GhostInput
          initial={initial}
          options={cell.complete}
            multi={cell.completeMulti}
          onChange={(text) => onCellChanged(this.getCompatibleCell({ ...cell, text, raw: text }), false)}
          onCommit={(text) => onCellChanged(this.getCompatibleCell({ ...cell, text, raw: text }), true)}
          onCancel={() => onCellChanged(cell, false)}
        />
      )
    }
    if (cell.person) {
      return (
        <PersonEditor
          initial={initial}
          jobId={cell.person.jobId}
          which={cell.person.which}
          typed={cell.typedStart}
          onCommit={(name, id) => {
            onCellChanged(this.getCompatibleCell({ ...cell, text: name, raw: name, pickedId: id }), true)
            refocusGrid()
          }}
          onCancel={() => {
            onCellChanged(cell, false)
            refocusGrid()
          }}
        />
      )
    }
    if (cell.choices && !cell.free) {
      return (
        <select
          className={css.cellSelect}
          autoFocus
          defaultValue={initial}
          onPointerDown={stopUnlessPicking}
          onKeyDown={(e) => {
            if (isNavigationKey(e.keyCode) || e.keyCode === keyCodes.ENTER) e.stopPropagation()
            if (e.keyCode === keyCodes.ESCAPE) onCellChanged(cell, false)
          }}
          onChange={(e) => onCellChanged(this.getCompatibleCell({ ...cell, text: e.target.value, raw: e.target.value }), true)}
          onBlur={() => onCellChanged(cell, false)}
        >
          <option value="">(없음)</option>
          {cell.choices.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      )
    }

    let escaped = false
    let pendingEnter: { shift: boolean } | null = null
    const listId = cell.choices ? `pmsheet-dl-${String(++datalistSeq)}` : undefined
    const input = (
        <input
          className={cell.prefix ? `${css.cellInput} ${css.appendInput}` : css.cellInput}
          ref={(input) => {
            // 처음 한 번만 — 다시 그릴 때마다 커서를 끝으로 보내면 수식 가운데에 칸을 넣을 수 없다.
            if (!input) return
            if (document.activeElement !== input) input.focus()
            if (!input.dataset.ready) {
              input.dataset.ready = '1'
              input.setSelectionRange(input.value.length, input.value.length)
              attachRefPicker(input)
            }
          }}
          list={listId}
          defaultValue={initial}
          data-self-addr={cell.addrA1 ?? cell.addr}
          onChange={(e) => onCellChanged(this.getCompatibleCell({ ...cell, text: e.currentTarget.value, raw: e.currentTarget.value }), false)}
          onBlur={(e) =>
            onCellChanged(this.getCompatibleCell({ ...cell, text: e.currentTarget.value, raw: e.currentTarget.value }), !escaped)
          }
          onCopy={(e) => e.stopPropagation()}
          onCut={(e) => e.stopPropagation()}
          onPaste={(e) => e.stopPropagation()}
          onPointerDown={stopUnlessPicking}
          onCompositionEnd={(e) => {
            if (!pendingEnter) return
            const { shift } = pendingEnter
            pendingEnter = null
            const target = e.currentTarget
            queueMicrotask(() => {
              target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, shiftKey: shift, bubbles: true, cancelable: true }))
            })
          }}
          onKeyDown={(e) => {
            if ((e.nativeEvent.isComposing || e.keyCode === 229) && (e.code === 'Enter' || e.code === 'NumpadEnter')) {
              pendingEnter = { shift: e.shiftKey }
              e.stopPropagation()
              return
            }
            if (isAlphaNumericKey(e.keyCode) || isNavigationKey(e.keyCode)) e.stopPropagation()
            if (e.keyCode === keyCodes.ESCAPE) escaped = true
          }}
        />
    )
    return (
      <>
        {cell.prefix ? (
          // 원래 글자(회색, 고칠 수 없음) + 덧붙일 글 입력란 (팀장님 2026-11-30).
          <div className={css.appendEdit}>
            <span className={css.appendPrefix} title={cell.prefix}>
              {cell.prefix}
            </span>
            {input}
          </div>
        ) : (
          input
        )}
        {listId ? (
          <datalist id={listId}>
            {cell.choices!.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        ) : null}
      </>
    )
  }
}

/** 머리글 — 열 이름, 정렬 단추, 필터 단추. */
export interface SheetHeaderCell extends Cell {
  type: 'sheetHeader'
  text: string
  hint?: string
  direction?: 'asc' | 'desc' | null
  filtered?: boolean
  /** ⚙ 단추 (진행 상태 열). */
  onSettings?: () => void
  /** 추가한 열: 이름을 누르면 그 자리에서 바꾼다 (팀장님 2026-11-30). */
  onRename?: (label: string) => void
  /** 정렬·필터 메뉴 (우클릭, 또는 걸려 있다는 표시를 눌렀을 때). */
  onMenu?: (x: number, y: number) => void
  inner?: CSSProperties
  /** 왼쪽 위 모서리 칸: 누르면 시트 전체(모든 행·열)를 고른다 (팀장님 2026-12-03). */
  selectAll?: boolean
  /** 필수 열 — 이름 뒤에 빨간 * (팀장님 2026-12-10, 입력창 시트). */
  required?: boolean
  /** 숨긴 열 화살표 (열 글자 칸) — 누르면 펼친다. */
  gapLeft?: () => void
  gapRight?: () => void
  /** 행 번호 칸이 머리 칸인 시트(IMC·대시보드)의 숨긴 행 화살표. */
  gapAbove?: () => void
  gapBelow?: () => void
}

const GAP_MARK = { Top: '▴', Bottom: '▾', Left: '◂', Right: '▸' } as const

export function GapArrow({ side, onOpen }: { side: keyof typeof GAP_MARK; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={`${css.gapArrow} ${css[`gap${side}`]}`}
      title={side === 'Top' || side === 'Bottom' ? '숨긴 행 펼치기' : '숨긴 열 펼치기'}
      onPointerDown={stopUnlessPicking}
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
    >
      {GAP_MARK[side]}
    </button>
  )
}

/**
 * 시트 전체 고르기 — ReactGrid 에는 선택을 바꾸는 API 가 없어서, 표의 숨은 입력칸에 Ctrl+A 를 보낸다
 * (ReactGrid 가 Ctrl+A 를 '전체 범위 선택' 으로 처리한다).
 */
export function selectWholeSheet(from: HTMLElement) {
  const hidden = from.closest('.reactgrid-content')?.querySelector<HTMLInputElement>('.rg-hidden-element')
  if (!hidden) return
  // 표가 마우스로 고른 범위(모서리 칸 = 행 번호 열)를 다 반영한 뒤에 보낸다 — 클릭 안에서 바로 보내면
  // 표의 마우스 처리가 뒤이어 선택을 덮었다 (2026-12-03 배포 뒤 확인).
  window.setTimeout(() => {
    hidden.focus({ preventScroll: true })
    const ev = new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', ctrlKey: true, bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'keyCode', { get: () => 65 })
    Object.defineProperty(ev, 'which', { get: () => 65 })
    hidden.dispatchEvent(ev)
  }, 30)
}

export class SheetHeaderTemplate implements CellTemplate<SheetHeaderCell> {
  getCompatibleCell(uncertain: Uncertain<SheetHeaderCell>): Compatible<SheetHeaderCell> {
    const text = typeof uncertain.text === 'string' ? uncertain.text : ''
    return { ...uncertain, type: 'sheetHeader', text, value: Number.NaN } as Compatible<SheetHeaderCell>
  }
  getClassName = () => 'rg-header-cell'
  /**
   * 머리글도 포커스를 받는다 (팀장님 2026-11-30): ReactGrid 는 Shift+클릭 열 선택의 시작점을 '포커스가 있는 칸의 열'
   * 로 잡는데, 머리글이 포커스를 못 받으면 B 열을 눌러도 시작점이 예전 칸(C 등)에 남아 B→D 가 C~D 만 골라졌다.
   */  render(cell: Compatible<SheetHeaderCell>) {
    return (
      <div
        className={css.headerCell}
        data-header-inner="1"
        style={cell.selectAll ? { ...cell.inner, cursor: 'cell' } : cell.inner}
        data-select-all={cell.selectAll ? '1' : undefined}
        title={cell.selectAll ? '눌러서 시트 전체 선택' : cell.hint ? `${cell.hint}
(우클릭: 정렬·필터)` : '우클릭: 정렬·필터'}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          cell.onMenu?.(e.clientX, e.clientY)
        }}
      >
        {cell.gapLeft ? <GapArrow side="Left" onOpen={cell.gapLeft} /> : null}
        {cell.gapRight ? <GapArrow side="Right" onOpen={cell.gapRight} /> : null}
        {cell.gapAbove ? <GapArrow side="Top" onOpen={cell.gapAbove} /> : null}
        {cell.gapBelow ? <GapArrow side="Bottom" onOpen={cell.gapBelow} /> : null}
        {cell.onRename ? <HeaderName text={cell.text} onRename={cell.onRename} /> : <span className={css.headerText}>{cell.text}{cell.required ? <span style={{ color: '#d93025' }}> *</span> : null}</span>}
        {cell.onSettings ? (
          <button
            type="button"
            className={css.hdrBtn}
            title="진행 상태 설정 (목록·색·연동, 나만 적용)"
            onPointerDown={stopUnlessPicking}
            onClick={(e) => {
              e.stopPropagation()
              cell.onSettings?.()
            }}
          >
            ⚙
          </button>
        ) : null}
        {/* 정렬·필터는 우클릭 메뉴로. 걸려 있을 때만 표시가 남고, 표시를 눌러도 같은 메뉴가 열린다. */}
        {cell.direction ? (
          <button
            type="button"
            className={`${css.hdrBtn} ${css.hdrOn}`}
            title={cell.direction === 'asc' ? '오름차순 정렬 중 — 눌러서 메뉴' : '내림차순 정렬 중 — 눌러서 메뉴'}
            onPointerDown={stopUnlessPicking}
            onClick={(e) => {
              e.stopPropagation()
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
              cell.onMenu?.(r.left, r.bottom)
            }}
          >
            {cell.direction === 'asc' ? '▲' : '▼'}
          </button>
        ) : null}
        {cell.filtered ? (
          <button
            type="button"
            className={`${css.hdrBtn} ${css.hdrOn}`}
            title="필터 걸림 — 눌러서 메뉴"
            onPointerDown={stopUnlessPicking}
            onClick={(e) => {
              e.stopPropagation()
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
              cell.onMenu?.(r.left, r.bottom)
            }}
          >
            <FunnelIcon />
          </button>
        ) : null}
      </div>
    )
  }
}

