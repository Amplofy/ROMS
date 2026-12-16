import { describe, expect, it } from "vitest";
import { isIsoDate, shiftDays, todayIn } from "../src/clock.js";

describe("todayIn", () => {
  it("uses the plant's calendar day, not UTC", () => {
    // 22:30 UTC on the 15th is already the 16th in Karachi (UTC+5).
    const at = new Date("2026-12-15T22:30:00Z");
    expect(todayIn("Asia/Karachi", at)).toBe("2026-12-16");
    expect(todayIn("UTC", at)).toBe("2026-12-15");
  });

  it("keeps the previous local day just after midnight in UTC", () => {
    // 02:00 UTC on the 16th is 07:00 in Karachi — same day — but 21:00 on the 15th in New York.
    const at = new Date("2026-12-16T02:00:00Z");
    expect(todayIn("Asia/Karachi", at)).toBe("2026-12-16");
    expect(todayIn("America/New_York", at)).toBe("2026-12-15");
  });

  it("handles a zone ahead of UTC crossing the month boundary", () => {
    const at = new Date("2026-12-31T20:00:00Z");
    expect(todayIn("Asia/Karachi", at)).toBe("2027-01-01");
  });
});

describe("shiftDays", () => {
  it("walks the calendar in both directions", () => {
    expect(shiftDays("2026-12-15", -30)).toBe("2026-11-15");
    expect(shiftDays("2026-12-15", 1)).toBe("2026-12-16");
    expect(shiftDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDays("2024-03-01", -1)).toBe("2024-02-29");
  });

  it("crosses a year boundary", () => {
    expect(shiftDays("2026-01-01", -1)).toBe("2025-12-31");
  });

  it("returns the input unchanged when it is not a date", () => {
    expect(shiftDays("not-a-date", -1)).toBe("not-a-date");
  });
});

describe("isIsoDate", () => {
  it("accepts real dates and rejects impossible ones", () => {
    expect(isIsoDate("2026-12-15")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("15/12/2026")).toBe(false);
    expect(isIsoDate("")).toBe(false);
  });
});
