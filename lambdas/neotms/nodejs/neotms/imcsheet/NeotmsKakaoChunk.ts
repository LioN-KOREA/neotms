// SPDX-License-Identifier: MIT
//
// 카카오 시트 나눠 담기 (팀장님 2026-12-29) — 표의 data 한 칸이 512KB 로 막혀 있어 줄(d1, d2 …)의 칸은 200줄씩
// team '@KAKAO#<블록>' 문서에 담고, 나머지(1행·추가 행·열 너비·서식 규칙)는 '@KAKAO' 에 둔다. 표 구조 변경 없음.

export const KAKAO_DOC = "@KAKAO";
export const KAKAO_CHUNK_ROWS = 200;

/** 칸 열쇠가 담기는 문서. */
export function kakaoDocOfKey(key: string): string {
  const m = /^d([1-9]\d{0,5}):/.exec(key);
  return m ? `${KAKAO_DOC}#${String(Math.floor((Number(m[1]) - 1) / KAKAO_CHUNK_ROWS))}` : KAKAO_DOC;
}

export function splitKakaoCells<T>(cells: Readonly<Record<string, T>>): Map<string, Record<string, T>> {
  const out = new Map<string, Record<string, T>>();
  for (const [k, v] of Object.entries(cells)) {
    const doc = kakaoDocOfKey(k);
    let part = out.get(doc);
    if (!part) out.set(doc, (part = {}));
    part[k] = v;
  }
  return out;
}

const blockOf = (doc: string) => (doc === KAKAO_DOC ? Number.MAX_SAFE_INTEGER : Number(doc.slice(KAKAO_DOC.length + 1)));

/** 화면이 가진 판과 다른 문서 — 기본 문서 먼저, 그다음 최근 블록부터. */
export const changedKakaoDocs = (versions: Readonly<Record<string, string>>, have: Readonly<Record<string, string>>): string[] =>
  Object.keys(versions)
    .filter((d) => versions[d] !== have[d])
    .sort((a, b) => blockOf(b) - blockOf(a));
