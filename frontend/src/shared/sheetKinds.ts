/**
 * 업무 워크시트 종류 (팀장님 2026-12-03).
 *
 * 업무 워크시트는 사용자 분류(역할)마다 따로 둔다. 지금 있는 것은 PM·영업 업무 워크시트이고,
 * 경지부 / IMC / MICE 시트는 만들 예정 — 만들면 여기에 한 줄 더한다(만든 시트만 보인다).
 *
 *   - PM 업무 워크시트: 나의 업무 세부 권한 'PM 업무 워크시트' (db/050 이 PRJ_MGR 역할에 처음 부여)과 시스템관리자.
 *   - 영업 업무 워크시트 (2026-12-03): 세부 권한 '영업 업무 워크시트' (db/050 이 SALES_MGR 에 처음 부여)과 시스템관리자. 영업담당자에게는 이것이
 *     '나의 업무' 다 — 메뉴의 나의 업무(/workspace)를 열면 이 시트로 간다.
 *   - IMC 업무 워크시트 (2026-12-08): IMC 속성(직무 IMC)이 있는 사람과 시스템관리자. 프로젝트마다 시트가 하나.
 *   - MICE 업무 워크시트 (2026-12-10): MICE 속성이 있는 사람과 시스템관리자. 프로젝트마다 산출내역서·지출상세내역.
 *   - 시스템관리자 = 역할 '시스템관리자' 또는 시스템관리자 속성 (둘 중 하나, 팀장님 "가/나 둘 다").
 *     모든 종류의 시트를 하나씩 가지며, 왼쪽 레일과 시트 사이 `›` 손잡이로 종류를 골라 옮겨 다닌다.
 *   - 어느 시트에도 해당하지 않는 사람에게는 '업무 워크시트' 메뉴가 보이지 않는다.
 *
 * 서버의 같은 판단: lambdas/neotms/nodejs/neotms/pmsheet/NeotmsSheetAccess.ts.
 * 이 파일은 화면을 가져오지 않는다 — 서버 테스트가 그대로 시험한다(상대 경로 import 만).
 */
import type { ProfileView } from '../apis/neotms.types'
import { NEOTMS_PERMISSION_WORKSPACE_PM_SHEET, NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET } from '../apis/neotms.authorities'

export const SYSADMIN_ROLE = 'NEOTMS_SYSADMIN'
export const PM_ROLE = 'PRJ_MGR'
export const SALES_ROLE = 'SALES_MGR'
const SUPERUSER_ATTRIBUTE = 'NEOTMS_USER_ATTRIBUTE_SUPERUSER'
export const IMC_ATTRIBUTE = 'NEOTMS_USER_ATTRIBUTE_IMC'
export const MICE_ATTRIBUTE = 'NEOTMS_USER_ATTRIBUTE_MICE'

export interface SheetKind {
  kind: string
  label: string
  /** 이 시트를 쓰는 역할 코드 (속성으로 정하는 시트는 빈 글자). */
  role: string
  /** 이 시트를 쓰는 세부 권한 (팀장님 2026-12-17, db/050) — 있으면 역할 대신 이것으로 본다. */
  permission?: string
  /** 이 시트를 쓰는 속성 — 있으면 역할 대신 이것으로 본다 (IMC, 2026-12-08). */
  attribute?: string
  /** 화면 주소. */
  path: string
}

/** 만든 시트만, 메뉴 순서대로. */
export const SHEET_KINDS: readonly SheetKind[] = [
  { kind: 'pm', label: 'PM 업무 워크시트', role: PM_ROLE, permission: NEOTMS_PERMISSION_WORKSPACE_PM_SHEET, path: '/workspace' },
  { kind: 'sales', label: '영업 업무 워크시트', role: SALES_ROLE, permission: NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET, path: '/workspace/sales' },
  { kind: 'imc', label: 'IMC 업무 워크시트', role: '', attribute: IMC_ATTRIBUTE, path: '/workspace/imc' },
  { kind: 'mice', label: 'MICE 업무 워크시트', role: '', attribute: MICE_ATTRIBUTE, path: '/workspace/mice' },
]

type Who = Pick<ProfileView, 'roleCode' | 'attributes' | 'bootstrapAdmin' | 'permissions'> | undefined

export const isSheetAdmin = (who: Who): boolean =>
  !!who && (who.roleCode === SYSADMIN_ROLE || who.attributes.includes(SUPERUSER_ATTRIBUTE) || who.bootstrapAdmin === true)

/** 이 사람이 쓸 수 있는 시트 종류 — 관리자는 모두. */
export const sheetKindsFor = (who: Who): readonly SheetKind[] =>
  isSheetAdmin(who)
    ? SHEET_KINDS
    : SHEET_KINDS.filter((k) =>
        k.permission ? !!who?.permissions.includes(k.permission) : k.attribute ? !!who?.attributes.includes(k.attribute) : k.role === who?.roleCode,
      )

/** 주소에 맞는 시트 종류 (없으면 첫 종류). */
export const sheetKindAt = (pathname: string): SheetKind | undefined =>
  [...SHEET_KINDS].sort((a, b) => b.path.length - a.path.length).find((k) => pathname === k.path || pathname.startsWith(`${k.path}/`)) ??
  SHEET_KINDS[0]
