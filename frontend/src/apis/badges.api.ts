/**
 * 메뉴 숫자 배지 (팀장님 2026-12-10) — GET /api/v0/me/badges.
 *
 * 1분마다 다시 센다. 그리고 무엇이든 저장·처리하면(어떤 mutation 이든 성공하면) 바로 다시 센다 —
 * AppRoot 의 MutationCache 가 `badgeKeys.all` 을 무효화한다.
 */
import { useQuery } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import type { MenuBadgeCounts } from '@/shared/menuBadges'

export const badgeKeys = { all: ['me', 'badges'] as const }

export const fetchBadges = (signal?: AbortSignal) => neotmsApi<MenuBadgeCounts>('/api/v0/me/badges', { signal })

export function useMenuBadges(enabled = true) {
  return useQuery({
    queryKey: badgeKeys.all,
    queryFn: ({ signal }) => fetchBadges(signal),
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    enabled,
  })
}
