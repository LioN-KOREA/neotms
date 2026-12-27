// 리포트를 MICE 팀장 이상에게 (팀장님 2026-12-24).
import { withLeadReport } from "../lambdas/common/layers/nodejs/auth/NeotmsAuthorities";

const R = "NEOTMS_PERMISSION_REPORT_READ";
const has = (roleCode: string | null, position: string | null) => withLeadReport({ roleCode, position }, new Set<string>()).has(R);

describe("MICE 팀장 이상 리포트 권한", () => {
  it("MICE 역할의 팀장·이사·대표", () => {
    for (const p of ["팀장", "이사", "대표"]) expect(has("NEOTMS_MICE", p)).toBe(true);
  });
  it("MICE 파트장·매니저·직위 없음은 아니다", () => {
    for (const p of ["파트장", "매니저", null]) expect(has("NEOTMS_MICE", p)).toBe(false);
  });
  it("다른 역할의 팀장은 아니다", () => {
    expect(has("NEOTMS_IMC", "팀장")).toBe(false);
  });
});
