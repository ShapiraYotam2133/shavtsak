import { restRules, localClock } from './livePlanning.ts';
import { makeAssignmentTimeline } from './assignmentTimeline.ts';
import type { SchedulerJob, StoredJob } from './types.ts';

export type MissionOccurrence = {
  _id: string
  missionId: string
  day: string
  name: string
  fairnessJobId: string
  startHour: string
  endHour: string
  minMembers: number
  maxMembers: number
  minRank: string
  maxRank: string
  qualifications: string[]
  requireBreak: boolean
  restBeforeHours?: number
  restAfterHours?: number
  restAdvisory?: boolean
  revisions?: { at:Date; previousStartAt:Date; previousEndAt:Date; minMembers:number; maxMembers:number }[]
  preferLastPatrol: boolean
  plannedStartAt: Date
  plannedEndAt: Date
  cancelled?: boolean
};

export function occurrenceKey(missionId: string, day: string): string {
  return `${missionId}|${day}`;
}

export function createOccurrence(job: StoredJob, day: string): MissionOccurrence {
  const missionId = String(job._id);
  const minMembers = job.minMembers ?? job.requiredMembers ?? 1;
  const maxMembers = job.maxMembers ?? minMembers;
  if (!Number.isInteger(minMembers) || !Number.isInteger(maxMembers) || minMembers < 1 || maxMembers < minMembers)
    throw new TypeError('Invalid occurrence headcount');
  const timeline = makeAssignmentTimeline({
    missionId, day, missionName: job.name, fairnessJobId: job.jobId ?? missionId,
    startHour: job.startHour, endHour: job.endHour, requireBreak: job.requireBreak !== false,
    restBeforeHours:job.restBeforeHours, restAfterHours:job.restAfterHours, restAdvisory:job.restAdvisory,
  });
  const startAt=job.plannedStartAt??timeline.startAt, originalEnd=job.plannedEndAt??timeline.endAt;
  const stopped=job.stoppedAt?new Date(job.stoppedAt):undefined;
  const endAt=stopped&&stopped>startAt&&stopped<originalEnd?stopped:originalEnd;
  return {
    _id: occurrenceKey(missionId, day), missionId, day, name: job.name,
    fairnessJobId: timeline.fairnessJobId, startHour: timeline.startHour, endHour: endAt===originalEnd?timeline.endHour:localClock(endAt.getTime()),
    minMembers, maxMembers, minRank: job.minRank, maxRank: job.maxRank,
    qualifications: [...(job.qualifications ?? [])], requireBreak: timeline.requireBreak,
    ...restRules(job),
    preferLastPatrol: job.preferLastPatrol === true, plannedStartAt:startAt,plannedEndAt:endAt,
  };
}

export function storedJobForOccurrence(occurrence: MissionOccurrence): StoredJob {
  return {
    _id: occurrence.missionId, name: occurrence.name, jobId: occurrence.fairnessJobId,
    days: occurrence.cancelled?[]:[occurrence.day], cancelled:occurrence.cancelled, startHour: occurrence.startHour, endHour: occurrence.endHour,
    minMembers: occurrence.minMembers, maxMembers: occurrence.maxMembers,
    minRank: occurrence.minRank, maxRank: occurrence.maxRank,
    qualifications: [...occurrence.qualifications], requireBreak: occurrence.requireBreak,
    restBeforeHours:occurrence.restBeforeHours, restAfterHours:occurrence.restAfterHours, restAdvisory:occurrence.restAdvisory,
    plannedStartAt:occurrence.plannedStartAt, plannedEndAt:occurrence.plannedEndAt,
    preferLastPatrol: occurrence.preferLastPatrol,
  };
}

export function occurrenceSchedulerJob(occurrence: MissionOccurrence): SchedulerJob {
  return {
    id: occurrence.missionId, name: occurrence.name, fairnessJobId: occurrence.fairnessJobId,
    days: [occurrence.day], minMembers: occurrence.minMembers,
    startHour: occurrence.startHour, endHour: occurrence.endHour,
    minRank: occurrence.minRank, maxRank: occurrence.maxRank,
    qualifications: [...occurrence.qualifications], requireBreak: occurrence.requireBreak,
    restBeforeHours:occurrence.restBeforeHours, restAfterHours:occurrence.restAfterHours, restAdvisory:occurrence.restAdvisory,
    plannedStartAt:occurrence.plannedStartAt, plannedEndAt:occurrence.plannedEndAt,
    preferLastPatrol: occurrence.preferLastPatrol,
  };
}

// Keep recurrence templates for untouched dates; materialized dates use their own definition.
export function effectiveSchedulerJobs(templates: readonly SchedulerJob[], occurrences: readonly MissionOccurrence[]): SchedulerJob[] {
  const materialized = new Set(occurrences.map(o => occurrenceKey(o.missionId, o.day)));
  const remaining = templates.map(job => ({
    ...job, days: job.days.filter(day => !materialized.has(occurrenceKey(job.id, day))),
  }));
  return [...remaining, ...occurrences.filter(o=>!o.cancelled).map(occurrenceSchedulerJob)];
}

export function resolveStoredJob(templates: readonly StoredJob[], occurrences: readonly MissionOccurrence[], missionId: string, day: string): StoredJob | undefined {
  const occurrence = occurrences.find(o => o._id === occurrenceKey(missionId, day));
  return occurrence ? storedJobForOccurrence(occurrence) : templates.find(job => String(job._id) === missionId);
}

export function schedulerJobForDay(jobs: readonly SchedulerJob[], missionId: string, day: string): SchedulerJob | undefined {
  return jobs.find(job => job.id === missionId && job.days.includes(day)) ?? jobs.find(job => job.id === missionId);
}
