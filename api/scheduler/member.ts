import {isRestCreditTask,priorityCategory,mandatoryDutyRest} from './optimizationQuality.ts';
import {allowsDirectOfficerToMorning} from '../../shared/restTransitions.ts';
import { attendanceSpan, attendanceMinutes } from '../../shared/attendance.ts';
import type { DayStatus, Rank } from '../../shared/systemTypes.tsx';
import { DEFAULT_ASSIGNMENT_WEIGHT, DEFAULT_HORIZON } from './constants.tsx';
import { restRules, restDeficits, countsAsRest, type RestRules, type RestSettings } from './livePlanning.ts';
import type { PresenceStatus, TimeRange } from './types.ts';
import { dateToDayKey, dayTimeToMiliseconds, shiftDay } from '../globals.ts';

// Shift span type
type DayAssignment = TimeRange & RestRules & { requireBreak:boolean; jobId:string; occurrenceKey?:string; priorityKey?:string; priorityRef?:string; workCredit:number; restCompatible:boolean; missionName?:string };

// Member status type
export type MemberStatus = {
  name: string
  rank: Rank
  qualifications: readonly string[]
  statusTimestamp: Date | string | null
  status: string
  statusHours: number
  statusTomorrow: string
  statusTomorrowHours: number
  statusDayAfterTomorrow: string
  statusDayAfterTomorrowHours: number
};

// Member class
export class Member {
  // Schedule properties
  private readonly dayAssignments: DayAssignment[] = [];
  private readonly jobCounter = new Map<string, number>();
  private readonly occurrenceRefs = new Map<string, number>();
  private readonly priorityCounts = new Map<string,number>();
  private readonly priorityRefs = new Map<string,number>();
  private effectiveWorkHours = 0;
  private readonly jobHours = new Map<string, number>();
  private readonly statusByDay = new Map<string, PresenceStatus>();
  public horizon: string[] = []; // String dates of the member's presence horizon
  private presence: TimeRange[] = [];
  private departureRest: TimeRange[] = []; // Presence intervals of the member

  // Member properties
  readonly name: string;
  readonly rank: Rank;
  readonly rankId: number;
  readonly qualifications: readonly string[];
  readonly weight: number;

  constructor(user: MemberStatus, rankId: number, weight = DEFAULT_ASSIGNMENT_WEIGHT, horizon = DEFAULT_HORIZON) {
    // Check if the member rank is missing
    if (!user.rank) throw new TypeError('member rank is missing');

    // Set the member properties
    this.name = user.name;
    this.rank = user.rank;
    this.rankId = rankId;
    this.qualifications = user.qualifications;
    this.weight = weight;

    // Set the horizon for the member
    if (!user.statusTimestamp) this.horizon = [];
    else {
      const timestamp = user.statusTimestamp instanceof Date ? user.statusTimestamp : new Date(user.statusTimestamp);

      // Set the horizon for the member
      for (let i = 0; i < horizon; i++)
        this.horizon.push(shiftDay(dateToDayKey(timestamp), i));
    }

    // Set the status by day
    const dayStatuses = [user.status as PresenceStatus, user.statusTomorrow as PresenceStatus, user.statusDayAfterTomorrow as PresenceStatus];
    const userHours = [user.statusHours, user.statusTomorrowHours, user.statusDayAfterTomorrowHours];

    // Set the presence for the member in the created horizon
    for (let i = 0; i < this.horizon.length; i++) {
      // Map date key to status
      this.statusByDay.set(this.horizon[i], dayStatuses[i]);

      // Map date key to presence
      const interval = this.presenceOn(this.horizon[i], dayStatuses[i], userHours[i]);
      if (interval !== null) this.presence.push(interval);
      const minutes = attendanceMinutes(userHours[i]);
      if (dayStatuses[i] === 'go' && minutes !== null && minutes <= 360) {
        const day = this.horizon[i];
        const start = dayTimeToMiliseconds(shiftDay(day, -1), '21:00');
        const end = interval?.end ?? dayTimeToMiliseconds(day, '00:00');
        this.departureRest.push({ start, end });
      }
    }
  }

  // Check if the member is present on a given day
  private presenceOn(day: string, status: PresenceStatus, hour: number): TimeRange | null {
    // Legacy behavior (no longer used):
    // No cut was carried from the previous report, so the person is present the whole day.
    // Current imports distinguish known midnight from a missing transition time.
    // Calculate the the member's cutted time
    return attendanceSpan(day, status, hour);
  }

  // Check if in the horizon the member is in miluim
  get inMiluim(): boolean {
    return this.presence.length > 0;
  }

  // Check if the member occupies the given time range
  occupies(range: TimeRange): boolean {
    return this.dayAssignments.some((r) => r.start < range.end && range.start < r.end);
  }

  // Nearest rest-interrupting shift before and after a range (rest-compatible duties still occupy time).
  nearestShift(range: TimeRange, effectiveWork = false): {
    previous: { end: number, requireBreak: boolean, restAfterHours:number, missionName?:string } | null
    nextStart: number | null
    nextBeforeHours: number
    nextMissionName?:string
  } {
    let previous: { end: number, requireBreak: boolean, restAfterHours:number, missionName?:string } | null = null;
    let nextStart: number | null = null;
    let nextBeforeHours=0;
    let nextMissionName:string|undefined;

    // Find the nearest shift before and after the given time range
    for (const span of this.dayAssignments) {
      if(effectiveWork?span.workCredit===0:span.restCompatible)continue;
      if (span.end <= range.start && (previous === null || span.end > previous.end)) {
        previous = { end: span.end, requireBreak: span.requireBreak,restAfterHours:span.restAfterHours,missionName:span.missionName };
      }
      if (span.start >= range.end && (nextStart === null || span.start < nextStart)) {nextStart = span.start;nextBeforeHours=span.restBeforeHours;nextMissionName=span.missionName;}
    }

    return { previous, nextStart, nextBeforeHours, nextMissionName };
  }

  // Check if the member is in the horizon
  inHorizon(day: string): boolean {
    return this.statusByDay.has(day);
  }

  // Get the status of the member on a given day
  statusOn(day: string): PresenceStatus | null {
    return this.statusByDay.get(day) ?? null;
  }

  // Get the duty status of the member on a given day
  dutyStatus(day: string): DayStatus | null {
    const status = this.statusOn(day);
    if (status === 'miluim' || status === 'go' || status === 'return') return 'miluim';

    return status;
  }

  // Get number of counted times the member has been assigned to a given job
  countOf(jobId: string): number {
    return this.jobCounter.get(jobId) ?? 0;
  }

  // Credit a finished assignment to the member
  credit(jobId: string, range: TimeRange | null, requireBreak = false, settings:RestSettings & {occurrenceKey?:string;missionName?:string;startHour?:string} = {}): void {
    const key = settings.occurrenceKey ? jobId + '|' + settings.occurrenceKey : undefined;
    const refs = key ? (this.occurrenceRefs.get(key) ?? 0) : 0;
    if (!refs) this.jobCounter.set(jobId, this.countOf(jobId) + 1);
    if (key) this.occurrenceRefs.set(key,refs+1);
    if (range) {
      const duration=(range.end-range.start)/3600000;
      const workCredit=isRestCreditTask(settings.missionName??'')?0:duration;
      const priorityKey=priorityCategory(settings.missionName??'',settings.startHour??'');
      const priorityRef=priorityKey&&key?priorityKey+'|'+key:undefined;
      const previous=priorityRef?(this.priorityRefs.get(priorityRef)??0):0;
      if(priorityKey&&!previous)this.priorityCounts.set(priorityKey,this.priorityCountOf(priorityKey)+1);
      if(priorityRef)this.priorityRefs.set(priorityRef,previous+1);
      this.effectiveWorkHours+=workCredit;
      this.jobHours.set(jobId,this.hoursOf(jobId)+duration);
      const rules=mandatoryDutyRest(settings.missionName??'',restRules({requireBreak,...settings}));
      const restCompatible=settings.missionName?isRestCreditTask(settings.missionName):countsAsRest(rules);
      this.dayAssignments.push({ ...range, requireBreak, ...rules, jobId, occurrenceKey:key,priorityKey,priorityRef,workCredit,restCompatible,missionName:settings.missionName });
    }
  }
  priorityCountOf(key:string):number { return this.priorityCounts.get(key)??0; }
  workHours():number { return this.effectiveWorkHours; }
  hoursOf(jobId:string):number { return this.jobHours.get(jobId) ?? 0; }
  totalHours(): number { return [...this.jobHours.values()].reduce((sum, hours) => sum + hours, 0); }
  earlyDepartureConflict(range: TimeRange): boolean {
    return this.departureRest.some(span => span.start < range.end && range.start < span.end);
  }
  restConflicts(range:TimeRange,rules:RestRules,missionName?:string) {
    const current=missionName?isRestCreditTask(missionName):countsAsRest(rules);
    if(current)return [];
    return this.dayAssignments.filter(span=>!span.restCompatible).filter(span=>
      !allowsDirectOfficerToMorning(span.missionName??'',span.end,missionName??'',range.start)&&
      !allowsDirectOfficerToMorning(missionName??'',range.end,span.missionName??'',span.start)
    ).flatMap(span=>restDeficits(range,rules,{
      previous:span.end<=range.start ? span : null,
      next:span.start>=range.end ? span : null,
    },{current:false,previous:false,next:false}).map(deficit=>({...deficit,jobId:span.jobId,start:span.start,end:span.end})));
  }

  // Check if the member covers the given time range
  covers(range: TimeRange): boolean {
    if (this.horizon.length === 0) return false;
    let cursor = range.start;

    // Check if the member covers the given time range
    for (const interval of this.presence) {
      if (interval.end <= cursor) continue;
      
      if (interval.start > cursor) return false;
      cursor = interval.end;
      if (cursor >= range.end) return true;
    }
    if (cursor >= range.end) return true;

    // Check if the member covers the given time range past the horizon
    return false;
  }

  // Calculate the distance of both before and after shifts from the given time range
  restDistance(range: TimeRange): number {
    const { previous, nextStart } = this.nearestShift(range,true);
    
    // Calculations for before and after shifts
    const cap = 24 * 3600000;
    const beforeRest = previous ? Math.min(cap, Math.max(0,range.start-previous.end)) : cap;
    const afterRest = nextStart !== null ? Math.min(cap,Math.max(0,nextStart-range.end)) : cap;
    return 1 - (2*beforeRest+afterRest)/(3*cap);
  }

  // Release a finished assignment from the member
  release(jobId: string, range: TimeRange): void {
    // Decrement the job counter
    // Remove the assignment from the day assignments
    const index = this.dayAssignments.findIndex((r) => r.jobId===jobId && r.start === range.start && r.end === range.end);
    if (index < 0) return;
    const [removed]=this.dayAssignments.splice(index,1);
    this.effectiveWorkHours=Math.max(0,this.effectiveWorkHours-removed.workCredit);
    const priorityRemaining=removed.priorityRef?Math.max(0,(this.priorityRefs.get(removed.priorityRef)??1)-1):0;
    if(removed.priorityRef){if(priorityRemaining)this.priorityRefs.set(removed.priorityRef,priorityRemaining);else this.priorityRefs.delete(removed.priorityRef);}
    if(removed.priorityKey&&!priorityRemaining)this.priorityCounts.set(removed.priorityKey,Math.max(0,this.priorityCountOf(removed.priorityKey)-1));
    const key=removed.occurrenceKey;
    const refs=key ? Math.max(0,(this.occurrenceRefs.get(key)??1)-1) : 0;
    if(key) { if(refs) this.occurrenceRefs.set(key,refs); else this.occurrenceRefs.delete(key); }
    if(!refs) this.jobCounter.set(jobId,Math.max(0,this.countOf(jobId)-1));
    this.jobHours.set(jobId,Math.max(0,this.hoursOf(jobId)-(range.end-range.start)/3600000));
  }
}

