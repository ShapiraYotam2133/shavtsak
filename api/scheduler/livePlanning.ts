import { timelineRange, type AssignmentTimeline } from './assignmentTimeline.ts';
import type { TimeRange } from './types.ts';

export type RestRules = { restBeforeHours: number; restAfterHours: number; restAdvisory: boolean };
export type RestSettings = Partial<RestRules> & { requireBreak?: boolean };
export function restRules(input: RestSettings): RestRules {
  const before = input.restBeforeHours ?? 0;
  const after = input.restAfterHours ?? (input.requireBreak === false ? 0 : 8);
  if (![before, after].every(v => Number.isFinite(v) && v >= 0 && v <= 72)) throw new TypeError('Invalid rest hours');
  return { restBeforeHours: before, restAfterHours: after, restAdvisory: input.restAdvisory === true };
}
// An explicitly zero/zero rest policy represents a rest-compatible duty:
// it occupies the person, but does not interrupt the elapsed rest interval between other duties.
export function countsAsRest(rules:Partial<RestRules>):boolean {
  return rules.restBeforeHours===0&&rules.restAfterHours===0;
}
export function localClock(ms: number): string {
  const date = new Date(ms);
  return String(date.getHours()).padStart(2,'0') + ':' + String(date.getMinutes()).padStart(2,'0');
}
export function segmentTimeline(base: AssignmentTimeline, start: number, end: number): AssignmentTimeline {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new TypeError('Invalid segment');
  return { ...base, startAt:new Date(start), endAt:new Date(end), startHour:localClock(start), endHour:localClock(end) };
}
export function overlap(a: TimeRange,b:TimeRange): boolean { return a.start < b.end && b.start < a.end; }
function localDateTime(ms:number):string {
  const date=new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')} ${localClock(ms)}`;
}
function describeRange(range:TimeRange):string {
  return `${localDateTime(range.start)} עד ${localDateTime(range.end)}`;
}
// Report the saved assignment segment and its exact intersection, not the recurring mission hours.
export function describeAssignmentOverlap(timeline:AssignmentTimeline,requested:TimeRange):string|null {
  const range=timelineRange(timeline);
  if(!range||!overlap(range,requested))return null;
  return `${timeline.missionName} (${describeRange(range)}) — טווח החפיפה: ${describeRange({start:Math.max(range.start,requested.start),end:Math.min(range.end,requested.end)})}`;
}
export function missingSpans(window:TimeRange, assigned:readonly TimeRange[], required:number): TimeRange[] {
  if (window.end <= window.start || required <= 0) return [];
  const boundaries = [...new Set([window.start,window.end,...assigned.flatMap(a=>[
    Math.max(window.start,Math.min(window.end,a.start)), Math.max(window.start,Math.min(window.end,a.end))
  ])])].sort((a,b)=>a-b);
  const layers: TimeRange[][] = Array.from({length:required},()=>[]);
  for(let i=0;i+1<boundaries.length;i++){
    const part={start:boundaries[i],end:boundaries[i+1]};
    const deficit=Math.max(0,required-assigned.filter(a=>overlap(a,part)).length);
    for(let k=0;k<deficit;k++){
      const last=layers[k].at(-1);
      if(last && last.end===part.start) last.end=part.end; else layers[k].push({...part});
    }
  }
  return layers.flat();
}
export function restDeficits(range:TimeRange, rules:RestRules, neighbors:{previous:{end:number;restAfterHours:number;restBeforeHours?:number;restAdvisory:boolean}|null;next:{start:number;restBeforeHours:number;restAfterHours?:number;restAdvisory:boolean}|null}, compatibility?:{current?:boolean;previous?:boolean;next?:boolean}) {
  const hour=3600000;
  const out:{side:'before'|'after';missingHours:number;advisory:boolean}[]=[];
  if(compatibility?.current??countsAsRest(rules))return out;
  if(neighbors.previous&&!(compatibility?.previous??countsAsRest(neighbors.previous))){
    const prior=neighbors.previous, gap=(range.start-prior.end)/hour;
    if(rules.restBeforeHours>gap) out.push({side:'before',missingHours:rules.restBeforeHours-gap,advisory:rules.restAdvisory});
    if(prior.restAfterHours>gap) out.push({side:'before',missingHours:prior.restAfterHours-gap,advisory:prior.restAdvisory});
  }
  if(neighbors.next&&!(compatibility?.next??countsAsRest(neighbors.next))){
    const next=neighbors.next,gap=(next.start-range.end)/hour;
    if(rules.restAfterHours>gap) out.push({side:'after',missingHours:rules.restAfterHours-gap,advisory:rules.restAdvisory});
    if(next.restBeforeHours>gap) out.push({side:'after',missingHours:next.restBeforeHours-gap,advisory:next.restAdvisory});
  }
  return out;
}
