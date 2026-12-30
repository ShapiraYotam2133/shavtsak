import type { LaterStatus } from './systemTypes.tsx';

const MINUTES_PER_DAY = 24 * 60;

// Attendance hours are stored as fractional hours for compatibility with whole-hour records.
export function attendanceMinutes(hours: number): number | null {
  if (!Number.isFinite(hours) || hours < 0 || hours >= 24) return null;
  const minutes = Math.round(hours * 60);
  return minutes < MINUTES_PER_DAY ? minutes : null;
}

export function attendanceClock(hours: number): string | null {
  const minutes = attendanceMinutes(hours);
  if (minutes === null) return null;
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
}

// Local calendar bounds, shared by the client and the server. Ranges are half-open.
export function attendanceSpan(day: string, status: LaterStatus, hours: number): { start: number; end: number } | null {
  const [year, month, date] = day.split('-').map(Number);
  const start = new Date(year, month - 1, date, 0, 0, 0, 0).getTime();
  const end = new Date(year, month - 1, date + 1, 0, 0, 0, 0).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || status === 'home') return null;
  if (status === 'miluim') return { start, end };

  const minutes = attendanceMinutes(hours);
  if (minutes === null) return null;
  const cut = new Date(year, month - 1, date, Math.floor(minutes / 60), minutes % 60, 0, 0).getTime();
  if (status === 'go') return cut > start ? { start, end: cut } : null;
  if (status === 'return') return cut < end ? { start: cut, end } : null;
  return null;
}
