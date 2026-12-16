/**
 * Calendar dates in the plant's timezone.
 *
 * A refinery day belongs to the plant, not to UTC. Karachi is UTC+5, so a night
 * shift entered at 02:00 local is still "yesterday" in UTC — the business date,
 * the 30-day windows and the default form dates must all agree with the plant.
 */

/** Local calendar date (YYYY-MM-DD) for an instant in the given IANA timezone. */
export function todayIn(timeZone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Whole days added to a calendar date, staying on the calendar (no DST drift). */
export function shiftDays(date: string, days: number): string {
  const base = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return date;
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/** True when a date string is a real calendar date. */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
