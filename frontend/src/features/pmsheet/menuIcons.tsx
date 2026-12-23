/** 도구막대 아이콘 (구글 시트 모양): 가로 정렬 / 세로 정렬 / 텍스트 줄바꿈. */
import type { ReactNode } from 'react'

const svg = (children: ReactNode) => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    {children}
  </svg>
)

export const ALIGN_ICONS = {
  left: svg(<><path d="M3 4h12" /><path d="M3 8h8" /><path d="M3 12h12" /><path d="M3 16h8" /></>),
  center: svg(<><path d="M3 4h12" /><path d="M5 8h8" /><path d="M3 12h12" /><path d="M5 16h8" /></>),
  right: svg(<><path d="M3 4h12" /><path d="M7 8h8" /><path d="M3 12h12" /><path d="M7 16h8" /></>),
}
export const VALIGN_ICONS = {
  top: svg(<><path d="M3 3h12" /><path d="M9 15V6" /><path d="M6 9l3-3 3 3" /></>),
  middle: svg(<><path d="M3 9h12" /><path d="M9 2v4" /><path d="M7 4.5 9 6.5l2-2" /><path d="M9 16v-4" /><path d="M7 13.5 9 11.5l2 2" /></>),
  bottom: svg(<><path d="M3 15h12" /><path d="M9 3v9" /><path d="M6 9l3 3 3-3" /></>),
}
export const WRAP_ICONS = {
  overflow: svg(<><path d="M3 3v12" /><path d="M6 9h9" /><path d="M12 6l3 3-3 3" /></>),
  wrap: svg(<><path d="M3 3v12" /><path d="M15 3v12" /><path d="M6 6h4.5a2.5 2.5 0 0 1 0 5H7" /><path d="M8.5 9.5 7 11l1.5 1.5" /></>),
  clip: svg(<><path d="M3 3v12" /><path d="M12 3v12" /><path d="M5.5 9h5" /></>),
}


export function FunnelIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M1 1.5h10L7.2 6.2V10L4.8 11V6.2z" fill="currentColor" />
    </svg>
  )
}

const tool = (children: ReactNode, color: string) => (
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
)

/** 도구막대 단추 아이콘 (팀장님 2026-11-25 — 글자만 있던 메뉴를 아이콘 단추로). 아이콘마다 어울리는 색 (팀장님 2026-12-01). */
export const TOOL_ICONS = {
  /** 메모: 접힌 귀퉁이가 있는 쪽지 */
  note: tool(<><path d="M3 3h12v8l-4 4H3z" /><path d="M11 15v-4h4" /><path d="M6 7h6" /><path d="M6 10h3" /></>, '#EC9820'),
  /** 서식 지우기: 지우개 */
  clearFormat: tool(<><path d="M10.5 3.5 15 8l-6.5 6.5H5L2.5 12z" /><path d="M7 7l4.5 4.5" /><path d="M9 14.5h6.5" /></>, '#d93025'),
  /** 조건부 서식: 칸 위의 붓 */
  cf: tool(<><rect x="2.5" y="2.5" width="8" height="8" rx="1" /><path d="M2.5 6.5h8" /><path d="M6.5 2.5v8" /><path d="M15.5 9.5 11 14" /><path d="M11 14l-1.5 2 2-.5" /></>, '#8e24aa'),
  /** 열 관리: 세로 막대 셋 */
  columns: tool(<><rect x="2.5" y="3" width="13" height="12" rx="1" /><path d="M6.8 3v12" /><path d="M11.2 3v12" /></>, '#1a73e8'),
  /** 단축키: 자판 */
  shortcuts: tool(<><rect x="1.5" y="4.5" width="15" height="9" rx="1.5" /><path d="M4.5 7.5h.01" /><path d="M7.5 7.5h.01" /><path d="M10.5 7.5h.01" /><path d="M13.5 7.5h.01" /><path d="M5.5 10.5h7" /></>, '#5f6368'),
  /** 행 통합: 두 줄이 하나로 */
  merge: tool(<><path d="M3 4h5l2 5h5" /><path d="M3 14h5l2-5" /><path d="M13 7l2 2-2 2" /></>, '#188038'),
  /** 통합 해제: 한 줄이 둘로 */
  unmerge: tool(<><path d="M3 9h5l2-5h5" /><path d="M8 9l2 5h5" /><path d="M13 2l2 2-2 2" /><path d="M13 12l2 2-2 2" /></>, '#e37400'),
  /** 행 빼기: 줄에 빼기 */
  hide: tool(<><rect x="2.5" y="5.5" width="13" height="7" rx="1" /><path d="M6.5 9h5" /></>, '#c5221f'),
  /** 아카이빙: 보관 상자 (팀장님 2026-11-26) */
  bulkDone: tool(<><circle cx="9" cy="9" r="6.5" /><path d="M5.8 9.2l2.2 2.2 4.2-4.6" /></>, '#188038'),
  archive: tool(<><rect x="2" y="3" width="14" height="4" rx="1" /><path d="M3.5 7v7.5h11V7" /><path d="M7 10h4" /></>, '#8d6e63'),
  /** 필터 저장: 별 */
  favSave: tool(<path d="M9 2.5l1.9 4 4.3.5-3.2 3 .9 4.3L9 12.2l-3.9 2.1.9-4.3-3.2-3 4.3-.5z" />, '#f9ab00'),
  /** 필터 해제: 깔때기에 × */
  filterClear: tool(<><path d="M2.5 3h11L9.5 8.5V14l-3 1.5v-7z" /><path d="M12.5 11.5l3 3" /><path d="M15.5 11.5l-3 3" /></>, '#d93025'),
  /** 바뀐 칸 확인: 체크 */
  confirm: tool(<><path d="M3 9.5l3.5 3.5L15 4.5" /></>, '#188038'),
  /** 배율: 돋보기 */
  /** 고정: 압정 */
  freeze: tool(<><path d="M7 2.5h4" /><path d="M7.8 2.5v4.2L5 9.5h8l-2.8-2.8V2.5" /><path d="M9 9.5v6" /></>, '#1e88e5'),
  zoom: tool(<><circle cx="7.5" cy="7.5" r="5" /><path d="M11.2 11.2 15.5 15.5" /></>, '#00897b'),
  /** 완료 업무 → 내 업무 이동: 상자에서 나와 왼쪽으로 돌아가는 화살표 (팀장님 2026-12-15) */
  moveBack: tool(<><path d="M9.5 3.5h5v11h-5" /><path d="M11.5 9H2.5" /><path d="M5.5 6 2.5 9l3 3" /></>, '#1a73e8'),
  /** 추가 업무(복사): 겹친 쪽지에 + */
  addCopy: tool(<><rect x="5.5" y="5.5" width="10" height="10" rx="1.5" /><path d="M3 12.5V3.5a1 1 0 0 1 1-1h8.5" /><path d="M10.5 8v5" /><path d="M8 10.5h5" /></>, '#188038'),
  /** 모두 펼치기: 위아래로 벌어지는 화살표 */
  expandAll: tool(<><path d="M5.5 6 9 2.5 12.5 6" /><path d="M5.5 12 9 15.5 12.5 12" /><path d="M9 2.5v13" /></>, '#5f6368'),
  /** 모두 접기: 가운데로 모이는 화살표 */
  collapseAll: tool(<><path d="M5.5 3 9 6.5 12.5 3" /><path d="M5.5 15 9 11.5 12.5 15" /><path d="M2.5 9h13" /></>, '#5f6368'),
  /* 시트 줄 우클릭 메뉴 (팀장님 2026-12-23) */
  /** 업무 생성: 새 문서에 + */
  taskNew: tool(<><path d="M10.5 2.5h-6v13h9v-10z" /><path d="M10.5 2.5v3h3" /><path d="M9 8v5" /><path d="M6.5 10.5h5" /></>, '#1a73e8'),
  /** 인계 받기: 받침에 내려받기 */
  takeIn: tool(<><path d="M9 2.5v8" /><path d="M5.5 7 9 10.5 12.5 7" /><path d="M2.5 11v4.5h13V11" /></>, '#8e24aa'),
  /** 번역완료: 동그라미 속 체크 */
  translated: tool(<><circle cx="9" cy="9" r="6.5" /><path d="M6 9.2 8.2 11.4 12.2 7" /></>, '#B10202'),
  /** 납품완료: 종이비행기 */
  delivered: tool(<><path d="M15.5 2.5 2.5 7.5l5 2.5 2.5 5.5z" /><path d="M7.5 10l8-7.5" /></>, '#188038'),
  /** 위에 행 넣기 */
  rowAbove: tool(<><rect x="2.5" y="10" width="13" height="5.5" rx="1" /><path d="M9 2v5.5" /><path d="M6.2 4.8h5.6" /></>, '#188038'),
  /** 아래에 행 넣기 */
  rowBelow: tool(<><rect x="2.5" y="2.5" width="13" height="5.5" rx="1" /><path d="M9 10.5V16" /><path d="M6.2 13.2h5.6" /></>, '#188038'),
  /** 행 지우기: 휴지통 */
  rowDelete: tool(<><path d="M3 5h12" /><path d="M7 5V3h4v2" /><path d="M4.5 5l.8 10.5h7.4L13.5 5" /><path d="M7.5 8v5" /><path d="M10.5 8v5" /></>, '#c5221f'),
}

/** 별도 관리 프로젝트 라벨 — 꼬리표 (팀장님 2026-11-30: 🏷 이모지가 눈에 잘 안 띈다). */
export function TagIcon({ color = '#EC9820' }: { color?: string }) {
  return (
    <svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true" style={{ verticalAlign: '-3px' }}>
      <path d="M2.5 3.5v5.2l7.3 7.3 6-6-7.3-7.3H3.5z" fill={color} fillOpacity="0.18" />
      <circle cx="6.2" cy="6.2" r="1.3" fill={color} stroke="none" />
    </svg>
  )
}

/**
 * 메뉴 글머리 아이콘(⤒ ⤓ ⚙ ✖ …)에 뜻에 맞는 색 (팀장님 2026-12-01).
 * 추가=초록, 옮기기=주황, 빼기=진한 주황, 지우기·해제=빨강, 설정=회청, 구분선=파랑·보라, 정렬=파랑.
 */
const MENU_ICON_COLOR = {
  add: '#188038',
  move: '#EC9820',
  pullOut: '#e37400',
  remove: '#d93025',
  settings: '#4a6fa5',
  zone: '#1e88e5',
  divider: '#8e24aa',
  sort: '#1a73e8',
  reset: '#5f6368',
} as const

export function MenuGlyph({ kind, children }: { kind: keyof typeof MENU_ICON_COLOR; children: ReactNode }) {
  const color = MENU_ICON_COLOR[kind]
  return (
    <span aria-hidden="true" style={{ color, fontWeight: 700, display: 'inline-block', minWidth: '1.15em', textAlign: 'center' }}>
      {children}
    </span>
  )
}

/**
 * 접기·펼치기 아이콘 (팀장님 2026-12-17) — 위·아래 이동 화살표(▲▼)와 헷갈리지 않게 화살표를 쓰지 않고,
 * 상자 속 ＋(펼치기)·－(접기)로 그렸다.
 */
export function FoldIcon({ open }: { open: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 4 }}>
      <rect x="1.75" y="1.75" width="10.5" height="10.5" rx="2" />
      <path d="M4.5 7h5" />
      {open ? null : <path d="M7 4.5v5" />}
    </svg>
  )
}
