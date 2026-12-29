/**
 * PM 공용시트 "카카오" API (팀장님 2026-12-16) — 서버 `imcsheet/NeotmsPmKakao.ts` 와 짝.
 * 칸·꾸밈·수정 기록은 대시보드(IMC)와 같은 모양이라 imcDashboard.api 의 함수에 길만 바꿔 쓴다.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import type { ImcSheetFormat } from './imcSheet.types'
import { haveOf, mergeKakao } from '@/features/kakao/kakaoSync'
import type { KakaoHandoverState, KakaoSendItem, KakaoStaff } from '@/features/kakao/kakaoModel'

export const PM_KAKAO_BASE = '/api/v0/pm-kakao'

export interface PmKakaoView {
  team: string
  year: number
  mayEdit: boolean
  format: ImcSheetFormat
  /** 나눠 받은 문서들 (kakaoSync). */
  versions?: Record<string, string>
  parts?: Record<string, ImcSheetFormat>
  more?: boolean
  updatedAt: string | null
  updatedByName: string | null
  staff: KakaoStaff[]
  handovers: Record<string, KakaoHandoverState>
  /** 지금 보는 사람의 직원 id — '내 업무 인계'·[인계 받기] 가 내 언어 열을 가린다 (2026-12-22). */
  me: string
}

export interface KakaoInboxItem {
  key: string
  fromName: string
  at: string
  values: Record<string, string>
}

export const pmKakaoKeys = { view: ['pm-kakao', 'view'] as const, inbox: ['pm-kakao-inbox'] as const }

export function usePmKakao() {
  const qc = useQueryClient()
  return useQuery({
    queryKey: pmKakaoKeys.view,
    // 가진 판을 보내 바뀐 문서만 받는다. 남은 문서가 있으면 마저 받은 뒤에 돌려준다 — 반쪽 시트를 띄우지 않는다.
    queryFn: async ({ signal }) => {
      let data = qc.getQueryData<PmKakaoView>(pmKakaoKeys.view)
      for (let i = 0; i < 40; i++) {
        const res: PmKakaoView = await neotmsApi<PmKakaoView>(`${PM_KAKAO_BASE}?have=${encodeURIComponent(JSON.stringify(haveOf(data)))}`, { signal })
        data = mergeKakao(data, res)
        if (!res.more) break
      }
      return data!
    },
    structuralSharing: false,
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
  })
}

export function useKakaoInbox(enabled: boolean) {
  return useQuery({
    queryKey: pmKakaoKeys.inbox,
    queryFn: ({ signal }) => neotmsApi<{ items: KakaoInboxItem[] }>(`${PM_KAKAO_BASE}/handovers`, { signal }),
    refetchInterval: 60_000,
    enabled,
  })
}

export const sendKakaoHandovers = (items: KakaoSendItem[]) =>
  neotmsApi<{ sent: number; skipped: number }>(`${PM_KAKAO_BASE}/handovers`, {
    method: 'POST',
    body: { items: items.map((i) => ({ key: i.key, to: i.to, sig: i.sig, values: i.values })) },
  })

export const answerKakaoHandovers = (keys: string[], action: 'accept' | 'reject', reply: string | null) =>
  neotmsApi<{ done: number }>(`${PM_KAKAO_BASE}/handovers/answer`, { method: 'POST', body: { keys, action, reply } })
