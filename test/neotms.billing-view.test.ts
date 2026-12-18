// SPDX-License-Identifier: MIT
//
// 프로젝트 청구 페이지 (팀장님 2026-12-18) — L10N 은 LioNKOREA 법인만 먼저 보이고, 법인 드롭다운이 있고,
// 청구요청액/매출액·청구액/매출액 두 열이 고객사와 진행 상태 사이에 있고, 검색분류 토글 글자가 삐져나오지 않는다.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const view = read("frontend/src/features/projects/ProjectBillingView.tsx");
const css = read("frontend/src/shared/ui/ui.module.css");

describe("프로젝트 청구 페이지", () => {
  test("L10N 이면 직접 고르기 전까지 LioNKOREA(LPJ) 법인만 — '전체' 를 고르면 풀린다", () => {
    expect(view).toContain("isL10nUser(profile) ? L10N_CORP_PREFIX : ''");
    // 아직 안 골랐다(null) 와 '전체' 를 직접 고른 것('') 을 구분한다.
    expect(view).toContain("corp: null as string | null");
    expect(view).toContain("corpPrefix: (applied.corp ?? defaultCorp) || undefined");
    expect(view).toContain('<option value="">전체</option>');
  });
  test("법인 드롭다운은 검색부에 있고 법인 목록은 등록창과 같은 PROJECT_CORPS", () => {
    expect(view).toContain('id="pb-corp"');
    expect(view).toContain("PROJECT_CORPS.map");
  });
  test("두 열은 고객사와 진행 상태 사이", () => {
    const head = /<th>고객사<\/th>\s*<th>청구요청액\/매출액<\/th>\s*<th>청구액\/매출액<\/th>\s*<th>진행 상태<\/th>/;
    expect(view).toMatch(head);
    expect(view).toContain("colSpan={9}");
  });
  test("검색분류 토글과 검색어 칸을 같이 넓힌다 — 토글이 칸 폭을 나눠 갖고 글자는 줄바꿈하지 않는다", () => {
    expect(view).toContain("ui.billSearchStack");
    expect(css).toMatch(/\.searchStack\.billSearchStack\s*\{\s*width:\s*\d+px/);
    expect(css).toMatch(/\.billSearchStack > \.jobTabs > \.jobTab\s*\{[^}]*white-space:\s*nowrap/);
  });
});
