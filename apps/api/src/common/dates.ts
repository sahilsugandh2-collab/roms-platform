/** Timezone-aware date helpers. All business-day boundaries use the outlet timezone. */

export function tzOffsetMinutes(date: Date, timeZone: string): number {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const parts = dtf.formatToParts(date);
    const map: Record<string, number> = {};
    for (const p of parts) if (p.type !== 'literal') map[p.type] = Number(p.value);
    const hour = map.hour === 24 ? 0 : map.hour;
    const asUtc = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
    return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
  } catch {
    return 330; // Asia/Kolkata fallback
  }
}

/** Format a Date as YYYY-MM-DD in a given timezone. */
export function dateKeyInTz(date: Date, timeZone = 'Asia/Kolkata'): string {
  const dtf = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return dtf.format(date); // en-CA → YYYY-MM-DD
}

/** UTC instants for the start (inclusive) and end (exclusive) of a local calendar day. */
export function dayRangeInTz(dateStr: string, timeZone = 'Asia/Kolkata'): { start: Date; end: Date } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utcMidnight = Date.UTC(y, (m || 1) - 1, d || 1, 0, 0, 0);
  // Offset at the local midnight (approximate by evaluating at noon UTC to avoid DST edge issues)
  const guess = new Date(utcMidnight - tzOffsetMinutes(new Date(utcMidnight), timeZone) * 60000);
  const offset = tzOffsetMinutes(guess, timeZone);
  const start = new Date(utcMidnight - offset * 60000);
  const next = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 1, 0, 0, 0));
  const guessNext = new Date(next.getTime() - tzOffsetMinutes(new Date(next.getTime()), timeZone) * 60000);
  const offsetNext = tzOffsetMinutes(guessNext, timeZone);
  const end = new Date(next.getTime() - offsetNext * 60000);
  return { start, end };
}

/** Parse a YYYY-MM-DD query parameter into a UTC range; defaults to today in tz. */
export function parseDateRange(
  from: string | undefined,
  to: string | undefined,
  timeZone = 'Asia/Kolkata',
  defaultDays = 0,
): { from: Date; to: Date; fromKey: string; toKey: string } {
  const todayKey = dateKeyInTz(new Date(), timeZone);
  const toKey = /^\d{4}-\d{2}-\d{2}$/.test(to ?? '') ? (to as string) : todayKey;
  let fromKey = /^\d{4}-\d{2}-\d{2}$/.test(from ?? '') ? (from as string) : '';
  if (!fromKey) {
    if (defaultDays > 0) {
      const base = dayRangeInTz(toKey, timeZone).start;
      fromKey = dateKeyInTz(new Date(base.getTime() - defaultDays * 86400000), timeZone);
    } else {
      fromKey = toKey;
    }
  }
  const start = dayRangeInTz(fromKey, timeZone).start;
  const end = dayRangeInTz(toKey, timeZone).end;
  return { from: start, to: end, fromKey, toKey };
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86400000);
}

/** Calendar date (YYYY-MM-DD) → UTC midnight Date for @db.Date columns. */
export function dateOnly(value: string | Date): Date {
  if (value instanceof Date) return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** Add months, clamping to end of month. */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

export function round2(n: number): number { return Math.round((n + Number.EPSILON) * 100) / 100; }
export function round4(n: number): number { return Math.round((n + Number.EPSILON) * 10000) / 10000; }
export function round6(n: number): number { return Math.round((n + Number.EPSILON) * 1000000) / 1000000; }

/** Convenience: Prisma-compatible inclusive filter for a YYYY-MM-DD in/out range. */
export function dateRangeFilter(from?: string, to?: string, defaultDays = 0): { gte: Date; lte: Date } {
  const r = parseDateRange(from, to, 'Asia/Kolkata', defaultDays);
  return { gte: r.from, lte: new Date(r.to.getTime() - 1) };
}