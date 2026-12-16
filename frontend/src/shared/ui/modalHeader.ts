import { createContext, type ReactNode } from 'react'

/**
 * 창(Modal) 머리줄의 × 왼쪽에 넣는 것 — 창 제목을 받아 그린다 (팀장님 2026-12-16: 창이 열려 있어도 [오류 보고]).
 * Modal 이 ErrorReport 를 직접 부르면 서로를 import 하게 되어(ErrorReport 도 Modal 을 쓴다) 앱 껍데기가 넣어 준다.
 */
export const ModalHeaderExtra = createContext<((title: string) => ReactNode) | null>(null)
