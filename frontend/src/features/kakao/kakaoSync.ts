/**
 * 카카오 시트 받기 (팀장님 2026-12-29) — 서버가 200줄 블록 문서로 나눠 담아, 화면은 판이 달라진 문서만 받아 합친다.
 * 바뀐 것이 없으면 `format` 을 같은 참조로 돌려줘 시트가 다시 계산하지 않는다.
 */
import type { ImcSheetFormat } from '../../apis/imcSheet.types'

const MAIN = '@KAKAO'
export interface KakaoParts {
  format: ImcSheetFormat
  versions?: Record<string, string>
  parts?: Record<string, ImcSheetFormat>
  more?: boolean
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function mergeKakao<T extends KakaoParts & { staff: unknown; handovers: unknown }>(prev: T | undefined, res: T): T {
  if (!res.parts) return res
  const parts: Record<string, ImcSheetFormat> = { ...(prev?.parts ?? {}), ...res.parts }
  const changed = !prev?.parts || Object.keys(res.parts).length > 0
  let format = prev?.format ?? res.format
  if (changed) {
    const cells = Object.assign({}, ...Object.values(parts).map((p) => p.cells ?? {})) as ImcSheetFormat['cells']
    format = { ...(parts[MAIN] ?? res.format), cells }
  }
  // 내용을 받은 문서의 판만 갱신한다 — 서버는 판을 모두 알려 주지만 내용은 한 번에 몇 개만 보낸다.
  const versions = { ...(prev?.versions ?? {}) }
  for (const doc of Object.keys(res.parts)) if (res.versions?.[doc]) versions[doc] = res.versions[doc]
  return {
    ...res,
    versions,
    parts,
    format,
    staff: prev && same(prev.staff, res.staff) ? prev.staff : res.staff,
    handovers: prev && same(prev.handovers, res.handovers) ? prev.handovers : res.handovers,
  }
}

/** 다음 요청에 실을 '가진 판' — 내용을 받은 문서만. */
export function haveOf(data: KakaoParts | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const doc of Object.keys(data?.parts ?? {})) if (data?.versions?.[doc]) out[doc] = data.versions[doc]
  return out
}
