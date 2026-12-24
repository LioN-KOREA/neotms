// 다른 사람이 고른 칸 표시 (팀장님 2026-12-24).
import { othersOf, presencePermission, PRESENCE_STALE_MS } from "../lambdas/neotms/nodejs/neotms/presence/presenceModel";

describe("시트 보기 권한", () => {
  it("시트마다 그 화면의 권한", () => {
    expect(presencePermission("pm:pm:12")).toBe("NEOTMS_PERMISSION_WORKSPACE_READ");
    expect(presencePermission("imc:5:project")).toBe("NEOTMS_PERMISSION_WORKSPACE_READ");
    expect(presencePermission("dash:mice:MICE")).toBe("NEOTMS_PERMISSION_DASHBOARD_MICE_READ");
    expect(presencePermission("dash:imc:IMC 1팀")).toBe("NEOTMS_PERMISSION_DASHBOARD_IMC_READ");
    expect(presencePermission("dash:kakao:x")).toBe("NEOTMS_PERMISSION_WORKSPACE_READ");
    expect(presencePermission("dash:salesDaily:@DAILY:12")).toBe("NEOTMS_PERMISSION_WORKSPACE_READ");
    expect(presencePermission("SESSION#abc")).toBeNull();
  });
  it("나와 오래된 사람은 뺀다", () => {
    const now = 100_000;
    const list = [
      { id: "1", name: "나", cell: "a|b", at: now },
      { id: "2", name: "남", cell: "a|b", at: now - 1000 },
      { id: "3", name: "나간 사람", cell: "a|b", at: now - PRESENCE_STALE_MS },
    ];
    expect(othersOf(list, "1", now).map((e) => e.id)).toEqual(["2"]);
  });
});
