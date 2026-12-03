import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import { useProfile } from '@/apis/queries/neotms.query'
import { sheetKindAt, sheetKindsFor } from '@/shared/sheetKinds'
import ui from '@/shared/ui/ui.module.css'

/**
 * 업무 워크시트는 시트 종류마다 쓰는 사람이 정해져 있다 (팀장님 2026-12-03) — PM 업무 워크시트는 PM 과
 * 시스템관리자만. 메뉴는 숨겨지지만 주소를 직접 열었을 때 안내한다. 서버도 같은 것을 다시 확인한다.
 */
export function RequireSheetKind({ children }: { children: ReactNode }) {
  const { data: profile, isLoading } = useProfile()
  const { pathname } = useLocation()
  if (isLoading) return null
  const here = sheetKindAt(pathname)
  if (here && sheetKindsFor(profile).some((k) => k.kind === here.kind)) return <>{children}</>
  return (
    <div className={ui.page}>
      <h1 className={ui.pageTitle}>접근 권한이 없습니다</h1>
      <div className={`${ui.alert} ${ui.alertInfo}`} role="alert">
        {here ? `${here.label}는 해당 역할과 시스템관리자만 쓸 수 있습니다.` : '이 업무 워크시트를 쓸 수 없습니다.'}
      </div>
    </div>
  )
}
