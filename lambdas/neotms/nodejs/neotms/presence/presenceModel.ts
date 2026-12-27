/** 다른 사람이 고른 칸 표시 (팀장님 2026-12-24) — 시트 이름과 '누가 볼 수 있는가'. 순수 함수. */
import {
  NEOTMS_PERMISSION_DASHBOARD_IMC_READ,
  NEOTMS_PERMISSION_DASHBOARD_MICE_READ,
  NEOTMS_PERMISSION_WORKSPACE_READ,
  type NeotmsPermission,
} from "../../../../common/layers/nodejs/auth/NeotmsAuthorities.js";

/** 이 시간 동안 소식이 없으면 나간 것으로 본다. */
export const PRESENCE_STALE_MS = 20_000;

export type PresenceEntry = { id: string; name: string; cell: string; at: number };

/** 시트 이름 → 그 시트를 보려면 필요한 권한. 모르는 모양이면 null. */
export function presencePermission(sheet: string): NeotmsPermission | null {
  if (sheet.length > 120) return null;
  if (/^(pm|imc):[^#]+$/.test(sheet)) return NEOTMS_PERMISSION_WORKSPACE_READ;
  const dash = /^dash:([A-Za-z]+):[^#]*$/.exec(sheet);
  if (!dash) return null;
  if (dash[1] === "imc") return NEOTMS_PERMISSION_DASHBOARD_IMC_READ;
  if (dash[1] === "mice") return NEOTMS_PERMISSION_DASHBOARD_MICE_READ;
  return NEOTMS_PERMISSION_WORKSPACE_READ;
}

/** 나를 빼고 아직 살아 있는 사람만. */
export function othersOf(entries: readonly PresenceEntry[], me: string, now: number): PresenceEntry[] {
  return entries.filter((e) => e.id !== me && e.cell && now - e.at < PRESENCE_STALE_MS);
}
