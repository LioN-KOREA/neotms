/**
 * T·PO / E·PO 칸의 기본 글자 (팀장님 2026-12-29). 시트에 직접 적은 값이 있으면 그 값이 먼저다.
 *
 * PO 발행 → '발행', 타 발행 처리 → '-', 이름은 있는데 미발행 → 빈칸(빨간 음영), 이름 없음 → '-'.
 * 빨간 음영 규칙은 '-' 를 제외하므로, 미발행은 '-' 가 아니라 빈칸이어야 경고가 남는다.
 *
 * 이 파일은 화면을 가져오지 않는다 — 서버 테스트가 그대로 시험한다.
 */
export function poMark(hasPo: boolean, otherIssued: boolean, name: string): string {
  if (hasPo) return '발행'
  if (otherIssued) return '-'
  return name.trim() ? '' : '-'
}
