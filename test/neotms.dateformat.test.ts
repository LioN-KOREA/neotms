import { formatDate, formatDateFull, formatDateTime, formatTime, parseDateField } from "../frontend/src/shared/utils/format";

/*
 * 날짜 모양 통일 (팀장님 2026-11-30): shown dates are `yyyy. mm. dd(ddd)`, and `mm. dd(ddd)` when the
 * year is the viewer's current year (KST). Input boxes and outbound documents keep their old forms.
 */
const NOW = new Date("2026-11-30T03:00:00Z");

describe("shown date format", () => {
  test("this year drops the year, other years keep it", () => {
    expect(formatDate("2026-11-27", NOW)).toBe("11. 27(금)");
    expect(formatDate("2025-11-27", NOW)).toBe("2025. 11. 27(목)");
    expect(formatDate("2027-01-04", NOW)).toBe("2027. 01. 04(월)");
    expect(formatDate(null, NOW)).toBe("-");
  });

  test("next year, this year's dates gain the year automatically", () => {
    expect(formatDate("2026-11-27", new Date("2027-01-02T03:00:00Z"))).toBe("2026. 11. 27(금)");
  });

  test("timestamps are Korean time, minutes only", () => {
    expect(formatDateTime("2026-11-25T15:30:00Z", NOW)).toBe("11. 26(목) 00:30");
    expect(formatDateTime("2025-12-31T14:59:00Z", NOW)).toBe("2025. 12. 31(수) 23:59");
  });

  test("times drop the seconds", () => {
    expect(formatTime("18:00:00")).toBe("18:00");
    expect(formatTime("09:30")).toBe("09:30");
    expect(formatTime(null)).toBe("");
  });

  test("print documents keep the old full form", () => {
    expect(formatDateFull("2026-11-27")).toBe("2026. 11. 27.");
  });

  test("a shown full date pasted back into a date box still reads", () => {
    expect(parseDateField("2025. 11. 27(목)")).toEqual({ ok: true, value: "2025-11-27" });
  });
});
