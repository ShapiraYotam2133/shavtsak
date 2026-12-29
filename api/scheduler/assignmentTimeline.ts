// Planned assignment data is copied from the mission, not linked to its mutable hours.
export type AssignmentTimeline = {
  occurrenceKey: string
  missionName: string
  fairnessJobId: string
  startHour: string
  endHour: string
  startAt: Date
  endAt: Date
  requireBreak: boolean
  restBeforeHours?: number
  restAfterHours?: number
  restAdvisory?: boolean
};

const DAY_HOUR = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function clockInstant(day: string, hour: string): number | null {
  const match = DAY_HOUR.exec(`${day}T${hour}`);
  if (!match) return null;
  const [, y, m, d, hh, mm] = match;
  const year = Number(y), month = Number(m), date = Number(d), hours = Number(hh), minutes = Number(mm);
  if (month < 1 || month > 12 || date < 1 || date > 31 || hours > 23 || minutes > 59) return null;
  const value = new Date(year, month - 1, date, hours, minutes, 0, 0);
  if (value.getFullYear() !== year || value.getMonth() !== month - 1 || value.getDate() !== date ||
      value.getHours() !== hours || value.getMinutes() !== minutes) return null;
  return value.getTime();
}

export function clockRange(day: string, startHour: string, endHour: string): { start: number, end: number } | null {
  const start = clockInstant(day, startHour);
  if (start === null || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endHour)) return null;
  if (endHour > startHour) {
    const end = clockInstant(day, endHour);
    return end !== null && end > start ? { start, end } : null;
  }
  // Advance the calendar day rather than adding a fixed 24 hours across DST.
  const [y, m, d] = day.split('-').map(Number);
  const next = new Date(y, m - 1, d + 1, 12);
  const nextDay = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
  const end = clockInstant(nextDay, endHour);
  return end !== null && end > start ? { start, end } : null;
}

export function makeAssignmentTimeline(input: {
  missionId: string, day: string, missionName: string, fairnessJobId: string,
  startHour: string, endHour: string, requireBreak: boolean,
  restBeforeHours?:number, restAfterHours?:number, restAdvisory?:boolean,
}): AssignmentTimeline {
  const span = clockRange(input.day, input.startHour, input.endHour);
  if (!span) throw new TypeError('Invalid assignment range');
  return {
    occurrenceKey: `${input.missionId}|${input.day}`,
    missionName: input.missionName,
    fairnessJobId: input.fairnessJobId,
    startHour: input.startHour,
    endHour: input.endHour,
    startAt: new Date(span.start),
    endAt: new Date(span.end),
    requireBreak: input.requireBreak,
    restBeforeHours:input.restBeforeHours, restAfterHours:input.restAfterHours, restAdvisory:input.restAdvisory,
  };
}

export function timelineRange(timeline: AssignmentTimeline | undefined): { start: number, end: number } | null {
  if (!timeline) return null;
  const start = new Date(timeline.startAt).getTime();
  const end = new Date(timeline.endAt).getTime();
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
}
