import { scheduledDays, type MissionRecord, type MissionOccurrenceRecord, type Weekday } from './systemTypes.tsx';

type Calendar = Parameters<typeof scheduledDays>[0] & {
  plannedStartAt?: string | Date;
  plannedEndAt?: string | Date;
  cancelled?: boolean;
  oneOff?: boolean;
};

// Historical template reuse is explicit, and never changes the recurring definition.
export function historicalDateAllowed(job: Calendar, day: string, today: string, allowEarlier: boolean): boolean {
  if (job.cancelled || day > today) return false;
  if (scheduledDays(job, day, day).includes(day)) return true;
  if (job.oneOff || !allowEarlier || day > today || !job.startDate || day >= job.startDate || job.plannedStartAt || job.plannedEndAt) return false;
  return scheduledDays({ ...job, startDate: day }, day, day).includes(day);
}

export type ImportWorkState = 'completed' | 'in_progress';
export function workState(start: number, end: number, now: number): ImportWorkState | null {
  if (![start, end, now].every(Number.isFinite) || start >= end || start > now) return null;
  return end <= now ? 'completed' : 'in_progress';
}

// Exact imports are idempotent and may later confirm completion of an active record.
export function confirmationAction(existing: {actualStartAt?:Date|string;actualEndAt?:Date|string}, start:number, end:number, state:ImportWorkState): 'duplicate'|'confirm'|'conflict' {
  if (existing.actualStartAt && new Date(existing.actualStartAt).getTime() !== start) return 'conflict';
  if (existing.actualEndAt) return new Date(existing.actualEndAt).getTime() === end && state === 'completed' ? 'duplicate' : 'conflict';
  if (existing.actualStartAt && state === 'in_progress') return 'duplicate';
  return 'confirm';
}

export function importMissionsOnDay(templates:MissionRecord[],occurrences:MissionOccurrenceRecord[],day:string,today:string,allowEarlier:boolean,planned=false):MissionRecord[] {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||(!planned&&day>today))return []
  const snapshots=occurrences.filter(o=>o.day===day)
  const keys=new Set(snapshots.map(o=>o.missionId))
  const weekdays=[new Date(day+'T12:00').getDay() as Weekday]
  const dated=templates.filter(m=>!keys.has(m.id)&&(planned?scheduledDays(m,day,day).includes(day):historicalDateAllowed(m,day,today,allowEarlier)))
    .map(m=>({...m,startDate:day,endDate:day,weekdays}))
  return [...dated,...snapshots.filter(o=>!o.cancelled).map(o=>({...o,id:o.missionId,jobId:o.fairnessJobId,startDate:day,endDate:day,weekdays}))]
}


