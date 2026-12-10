/** Local calendar dates as YYYY-MM-DD strings. The arithmetic runs in UTC so it never meets a DST jump. */

export function localDateAt(instant: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function addDays(date: string, days: number): string {
  const value = toUtc(date);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000);
}

/** The Monday on or before `date`. */
export function mondayOf(date: string): string {
  const weekday = toUtc(date).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

function toUtc(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}
