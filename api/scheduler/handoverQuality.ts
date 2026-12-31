import {normalizeTaskName} from '../../shared/importMatching.ts';
import type {TimeRange} from './types.ts';

export type HandoverKind='patrol-lead'|'patrol-member'|'watch'|'standby-lead'|'standby-member';
export function handoverKind(name:string):HandoverKind|undefined {
  const key=normalizeTaskName(name);
  const lead=key.startsWith('מפקד ');
  const base=lead?key.slice('מפקד '.length):key;
  if(base==='כרמל ב')return lead?'standby-lead':'standby-member';
  if(/^סיור(?:\s|$|[-–])/.test(base))return lead?'patrol-lead':'patrol-member';
  if(!lead&&/^(?:שג|תפוז|שמירה)(?:$|\s|[-–])/.test(base))return 'watch';
}
export type HandoverSeat = TimeRange & {name:string;member:string};
export const isStandby=(name:string)=>{const k=handoverKind(name);return k==='standby-lead'||k==='standby-member';};
// Soft preference only: exact elapsed boundary, distinguish lead from member.
export function handoverCandidateRank(name:string,start:number,member:string,seats:readonly HandoverSeat[]):number {
  const kind=handoverKind(name);
  const prior=seats.filter(s=>s.member===member&&s.end===start).map(s=>handoverKind(s.name));
  if(kind==='standby-lead')return prior.includes('patrol-lead')?0:2;
  if(kind==='standby-member')return prior.includes('patrol-member')?0:prior.includes('watch')?1:2;
  return 2;
}
// Evaluate each actual handover as a group: match the patrol team first and
// fill any extra member seat from the just-ended watch. An absent predecessor
// is not invented. Every unmatched seat incurs a soft cost, never a veto.
export function handoverQuality(seats:readonly HandoverSeat[],relevant:ReadonlySet<number>) {
  const groups=new Map<number,HandoverSeat[]>();
  for(const seat of seats)if(isStandby(seat.name)&&relevant.has(seat.start)){
    const group=groups.get(seat.start)??[];group.push(seat);groups.set(seat.start,group);
  }
  let target=0,matched=0;
  for(const [start,group] of groups){
    const previous=seats.filter(s=>s.end===start);
    const ids=(kind:HandoverKind)=>new Set(previous.filter(s=>handoverKind(s.name)===kind).map(s=>s.member));
    const leaders=ids('patrol-lead'),patrol=ids('patrol-member'),watch=ids('watch');
    const lead=group.filter(s=>handoverKind(s.name)==='standby-lead');
    const members=group.filter(s=>handoverKind(s.name)==='standby-member');
    const expectedPatrol=Math.min(patrol.size,members.length);
    // Expected standard composition is the complete departing patrol plus an extra guard.
    target+=lead.length+members.length;
    matched+=lead.filter(s=>leaders.has(s.member)).length;
    matched+=Math.min(expectedPatrol,members.filter(s=>patrol.has(s.member)).length);
    matched+=Math.min(members.length-expectedPatrol,members.filter(s=>watch.has(s.member)&&!patrol.has(s.member)).length);
  }
  return {target,matched,penalty:target?(target-matched)/target:0};
}
