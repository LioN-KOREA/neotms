import { readFileSync } from "node:fs";
import { join } from "node:path";
import { splitInclusive, splitVat, vatOf } from "../frontend/src/features/jobs/vat";

/*
 * 부가세 (팀장님 2026-11-30, db/017_job_vat.sql). Hometax since late 2023: supply = round(total / 1.1),
 * VAT = total - supply; from a supply amount, VAT = round(supply x 10%). Amounts are cents (KRW x 100).
 */
const won = (n: number) => BigInt(n) * 100n;

describe("VAT split (Hometax rounding)", () => {
  test.each([
    [10000, 9091, 909],
    [20000, 18182, 1818],
    [53000, 48182, 4818],
    [1100000, 1000000, 100000],
    [1000005, 909095, 90910],
    [280000, 254545, 25455],
  ])("%i KRW incl. VAT -> supply %i + VAT %i", (total, supply, vat) => {
    expect(splitInclusive(won(total))).toEqual({ supply: won(supply), vat: won(vat) });
  });

  test("the split always adds back to the entered total", () => {
    for (let t = 1; t < 5000; t += 7) {
      const s = splitInclusive(won(t));
      expect(s.supply + s.vat).toBe(won(t));
    }
  });

  test("VAT from a supply amount rounds to the won", () => {
    expect(vatOf(won(9091))).toBe(won(909));
    expect(vatOf(won(15))).toBe(won(2)); // 1.5 -> 2
    expect(vatOf(won(14))).toBe(won(1));
  });

  test("per-job VAT matches the fixed total; the remainder goes to the first job", () => {
    expect(splitVat([won(100000), won(33333)], won(13334))).toEqual([won(10001), won(3333)]);
    expect(splitVat([won(100000), won(33333)])).toEqual([won(10000), won(3333)]);
  });
});

describe("job VAT column wiring", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

  test("migration adds job.job_price_vat, re-runnable", () => {
    expect(read("db/017_job_vat.sql")).toMatch(/ALTER TABLE job ADD COLUMN IF NOT EXISTS job_price_vat numeric\(18,2\)/);
  });

  test("the server reads and writes it", () => {
    const ops = read("lambdas/neotms/nodejs/neotms/jobs/NeotmsJob.dbops.ts");
    expect(ops).toContain("job_price_vat  AS job_price_vat");
    expect(ops).toContain('{ column: "job_price_vat", kind: "money", read: (i) => i.jobPriceVat }');
    expect(read("lambdas/neotms/nodejs/neotms/neotms.schemas.ts")).toContain("jobPriceVat: settable(MoneySchema)");
  });

  test("the form saves VAT only for KRW; exchanged jobs are zero-rated (0), foreign ones null", () => {
    const form = read("frontend/src/features/jobs/JobFormModal.tsx");
    expect(form).toContain("const vatApplies = isKrw && !zeroRated");
    expect(form).toContain("vatApplies ? (v === null || v === undefined ? null : centsText(v)) : zeroRated ? '0' : null");
    expect(form).toContain("부가세 포함금액 세팅");
    expect(form).not.toContain("원화 환산 합계 = 매출");
  });
});

describe("VAT setter keystrokes (2026-11-30 browser check)", () => {
  test("an amount that cannot be met puts the discount back to what it was before typing", () => {
    const form = readFileSync(join(__dirname, "..", "frontend/src/features/jobs/JobFormModal.tsx"), "utf8");
    expect(form).toContain("if (form[key] !== base) set(key, base)");
    expect(form).toContain("onFocus={() => setInclBase(null)}");
  });
});
