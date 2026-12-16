import { one } from "./db.ts";
import { todayIn } from "@roms/core";

const FALLBACK_TZ = "Asia/Karachi";

/** The timezone the plant keeps its books in. */
export function orgTimezone(orgId: string): string {
  const row = one<{ timezone: string }>(
    "SELECT timezone FROM plants WHERE org_id = ? AND active = 1 ORDER BY code LIMIT 1",
    orgId,
  );
  return row?.timezone?.trim() || FALLBACK_TZ;
}

/** Today's business date for the plant — not the UTC date. */
export function orgToday(orgId: string): string {
  return todayIn(orgTimezone(orgId));
}
