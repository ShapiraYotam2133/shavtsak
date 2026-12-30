export const PLANNING_START_HOUR = 5;

export function planningDayWindow(day: string): { start: number; end: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [year, month, date] = day.split('-').map(Number);
  const start = new Date(year, month - 1, date, PLANNING_START_HOUR);
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== date) return null;
  const end = new Date(year, month - 1, date + 1, PLANNING_START_HOUR);
  return { start: start.getTime(), end: end.getTime() };
}

type Span = { start: number; end: number };

// Restrict the start of new work, not its end: attendance must cover the full shift.
export function openingWindow(planned: Span, selection: Span | undefined, now: number): Span | null {
  const start = Math.max(planned.start, Math.ceil(now / 60000) * 60000, selection?.start ?? -Infinity);
  if (planned.end <= start || (selection && start >= selection.end)) return null;
  return { start, end: planned.end };
}
