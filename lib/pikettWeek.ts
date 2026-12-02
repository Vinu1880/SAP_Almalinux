// Pikett rows are stored per day, but a pikett is planned and changed by the
// week. These helpers answer, for one pikett week, who holds each day now and
// which rows are only history (replaced, refused, cancelled).

export const LIVE_STATUSES = new Set(['PENDING', 'TENTATIVE', 'ACCEPTED']);

export const dayOf = (v: unknown): string => String(v).slice(0, 10);

export const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const mondayOf = (day: string): string => {
  const d = new Date(`${day}T12:00:00Z`);
  return addDays(day, -((d.getUTCDay() + 6) % 7));
};

/** "mer. 16/12", or "16/12" without the weekday. */
export const dayLabel = (day: string, locale: string, weekday = true): string =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, weekday
    ? { weekday: 'short', day: '2-digit', month: '2-digit' }
    : { day: '2-digit', month: '2-digit' });

export const daysFrom = (first: string, last: string): string[] => {
  const out: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) out.push(d);
  return out;
};

export interface PikettDay {
  /** The row that stands for the day now, or null when nobody holds it. */
  current: any | null;
  /** Earlier rows of that day, newest first. */
  history: any[];
}

/**
 * Per day: the row in force and the rest. A live row always wins: handing a
 * day back to someone who had it reuses their old row (one row per day and
 * person), so two rows can point at each other and "handed over" alone
 * cannot tell who holds it. Without a live row, the most recent one not
 * handed over stands for the day — so a day everybody refused still has a
 * row to act on.
 */
export function splitByDay(rows: any[]): Map<string, PikettDay> {
  const handedOver = new Set(rows.map(r => r.resentFromId).filter(Boolean));
  const byDay = new Map<string, any[]>();
  for (const r of rows) {
    const d = dayOf(r.date);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d)!.push(r);
  }
  const newest = (a: any, b: any) =>
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  const out = new Map<string, PikettDay>();
  for (const [d, list] of byDay) {
    const sorted = [...list].sort(newest);
    const standing = sorted.filter(r => !handedOver.has(r.id));
    const current =
      standing.find(r => LIVE_STATUSES.has(r.status)) ||
      sorted.find(r => LIVE_STATUSES.has(r.status)) ||
      standing[0] || sorted[0] || null;
    out.set(d, { current, history: sorted.filter(r => r !== current) });
  }
  return out;
}

/** A stand-in for a day nobody holds, so it can still be reassigned. */
export const virtualPikettRow = (pikett: any, day: string) => ({
  id: `virtual:${pikett?.id}:${day}`,
  _virtual: true,
  date: `${day}T00:00:00.000Z`,
  pikettId: pikett?.id,
  pikett,
  userId: null,
  user: null,
  status: 'NONE',
  ccUserIds: [] as string[],
});
