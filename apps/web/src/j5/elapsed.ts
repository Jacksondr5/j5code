import { parseTimestampDate } from "../timestampFormat";

/** Whether `formatElapsedDurationLabel` reads `isoDate` as "just now": under five seconds ago. */
export function isJustNow(isoDate: string, nowMs: number = Date.now()): boolean {
  const date = parseTimestampDate(isoDate);
  return date !== null && nowMs - date.getTime() < 5_000;
}
