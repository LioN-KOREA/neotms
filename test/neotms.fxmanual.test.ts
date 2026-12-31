import { readFileSync } from "node:fs";
import { toPerOne, toShown } from "../frontend/src/features/payment/fxRateInput";

const read = (p: string): string => readFileSync(p, "utf8");
const P = "NEOTMS_PERMISSION_FX_RATE_ADMIN";

describe("환율 지정 (db/006, 2026-12-31)", () => {
  test("엔화는 100엔당으로 치고 1엔당으로 저장한다", () => {
    expect(toPerOne("JPY", "821.87")).toBe("8.2187");
    expect(toPerOne("USD", "1,334.80")).toBe("1334.8");
    expect(toPerOne("JPY", "5")).toBe("0.05");
    expect(toShown("JPY", "8.218700")).toBe("821.87");
    expect(toShown("GBP", "1695.330000")).toBe("1,695.33");
  });

  test("0·글자·소수 여섯 자리 초과는 받지 않는다", () => {
    for (const bad of ["", "0", "-1", "abc", "1.1234567"]) expect(toPerOne("USD", bad)).toBeNull();
    expect(toPerOne("JPY", "1.12345")).toBeNull();
  });

  test("001 의 권한은 모두 006 에 남고 새 권한은 경영지원부·관리자만", () => {
    const names = (sql: string): string[] => {
      const from = sql.indexOf("CHECK ((permission IN (");
      return [...sql.slice(from, sql.indexOf(")))", from)).matchAll(/'(NEOTMS_PERMISSION_[A-Z0-9_]+)'/g)].map((m) => m[1]!);
    };
    const sql = read("db/006_fixed_arbitrary_fx_rate.sql");
    expect(names(sql)).toEqual([...names(read("db/001_schemas.sql")), P]);
    expect(sql).toContain("r.role_code IN ('NEOTMS_SYSADMIN', 'NEOTMS_HRMGMT')");
    expect(sql).toContain("WHERE released_at IS NULL");
  });

  test("세 길 모두 권한으로 막고, 정산 확인도 같은 뷰를 본다", () => {
    const handler = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    expect(handler.match(new RegExp(`path: [^\\n]*FX_MANUAL[^\\n]*permission: ${P}`, "g"))).toHaveLength(3);
    const dbops = read("lambdas/neotms/nodejs/neotms/projects/NeotmsSettlements.dbops.ts");
    expect(dbops).toContain("FROM fx_rate_latest f WHERE f.currency_code = upper(c.cus_coin)");
  });
});
