import type { DirectoryUser, ScheduleSlot, MissionOccurrenceRecord } from './systemTypes.tsx'
import { planningDayWindow, PLANNING_START_HOUR } from './planningWindow.ts'
import { exportDateTime, savedSlotSpan, storedDay } from './scheduleExport.ts'
import { normalizeTaskName } from './importMatching.ts'
import {allowsDirectOfficerToMorning} from './restTransitions.ts'

const HOUR=3600000
type Span={start:number;end:number}
type Policy=NonNullable<ScheduleSlot['restPolicy']>
export type AnalysisTask=Span&{
  key:string;name:string;occurrence:string;category:string;occurrenceStart:number;
  withinHours:number;policy?:Policy;restCompatible:boolean;confirmed:boolean;
  freeBeforeHours:number|null
}
export type AnalysisFlag={kind:'overlap'|'rest-deficit'|'advisory'|'short-gap'|'repeat'|'unknown';message:string}
export type DayAnalysis={day:string;hours:number;unassignedHours:number;restCompatibleHours:number;tasks:number}
export type TaskBreakdown={name:string;count:number;hours:number;restCompatible:boolean}
export type PersonAnalysis={
  name:string;rank:string|null;assignedHours:number;unassignedHours:number;
  restCompatibleHours:number;planningRestHours:number;occurrenceCount:number;
  minGapHours:number|null;longestUnassignedHours:number;tasks:AnalysisTask[];
  workHours:number;effectiveRestHours:number;restPeriods:Span[];byTask:TaskBreakdown[];
  days:DayAnalysis[];flags:AnalysisFlag[];invalidRows:number;unknownPolicies:number
}
export type AnalysisScope='one'|'two'|'all'
export type TwoDayAnalysis={
  scope:AnalysisScope;firstDay:string;secondDay:string;lastDay:string;dates:string[];start:number;end:number;durationHours:number;
  people:PersonAnalysis[];assignedPeople:number;directoryWithoutWork:number;
  dayCounts:number[];invalidRows:number;unknownPolicies:number;
  averages:{assigned:number;unassigned:number;restCompatible:number;planningRest:number;work:number;effectiveRest:number;tasks:number}|null
}
const dayKey=(d:Date)=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')
function shiftDay(day:string,offset:number){const d=new Date(day+'T12:00');d.setDate(d.getDate()+offset);return dayKey(d)}
function operationalDay(ms:number){
  const d=new Date(ms)
  if(d.getHours()<PLANNING_START_HOUR)d.setDate(d.getDate()-1)
  return dayKey(d)
}
function validPolicy(p:ScheduleSlot['restPolicy']):Policy|undefined {
  return p&&[p.beforeHours,p.afterHours].every(v=>Number.isFinite(v)&&v>=0&&v<=72)?p:undefined
}
// Administrative report convention, independent of today's rest requirements.
function countsAsEffectiveRest(name:string):boolean {
  const key=normalizeTaskName(name)
  return key==='כרמל ב'||key==='מפקד כרמל ב'
}
const overlap=(a:Span,b:Span)=>a.start<b.end&&b.start<a.end
function union(spans:readonly Span[],window:Span):Span[]{
  const clipped=spans.flatMap(s=>overlap(s,window)?[{start:Math.max(s.start,window.start),end:Math.min(s.end,window.end)}]:[])
    .sort((a,b)=>a.start-b.start||a.end-b.end)
  const merged:Span[]=[]
  for(const s of clipped){
    const last=merged.at(-1)
    if(last&&last.end>=s.start)last.end=Math.max(last.end,s.end)
    else merged.push({...s})
  }
  return merged
}
const hours=(spans:readonly Span[])=>spans.reduce((total,s)=>total+(s.end-s.start)/HOUR,0)
const fmt=(n:number)=>Number(n.toFixed(2)).toString()
function totals(tasks:readonly AnalysisTask[],window:Span){
  const occupied=union(tasks,window),active=union(tasks.filter(t=>!t.restCompatible),window)
  const assigned=hours(occupied),activeHours=hours(active),duration=(window.end-window.start)/HOUR
  const unassigned=Math.max(0,duration-assigned),restCompatible=Math.max(0,assigned-activeHours)
  let cursor=window.start,longest=0
  for(const s of occupied){longest=Math.max(longest,s.start-cursor);cursor=s.end}
  longest=Math.max(longest,window.end-cursor)
  const restPeriods:Span[]=[]
  cursor=window.start
  for(const s of active){if(s.start>cursor)restPeriods.push({start:cursor,end:s.start});cursor=s.end}
  if(cursor<window.end)restPeriods.push({start:cursor,end:window.end})
  return {assigned,unassigned,restCompatible,planningRest:unassigned+restCompatible,longest:longest/HOUR,work:activeHours,effectiveRest:duration-activeHours,restPeriods}
}

function personFlags(tasks:AnalysisTask[],firstDay:string,lastDay:string):{flags:AnalysisFlag[];minGapHours:number|null}{
  const flags:AnalysisFlag[]=[]
  // Full saved intervals are used for rest gaps; only pairs whose assignments
  // intersect the selected period are considered. No assumed rest at edges.
  let occupiedEnd:number|null=null,prevOccupied:AnalysisTask|null=null
  for(const t of tasks){
    if(occupiedEnd!==null){
      t.freeBeforeHours=Math.max(0,(t.start-occupiedEnd)/HOUR)
      if(t.start<occupiedEnd&&prevOccupied)flags.push({kind:'overlap',message:'חפיפה בין '+prevOccupied.name+' לבין '+t.name+' ('+exportDateTime(t.start)+')'})
    }
    if(occupiedEnd===null||t.end>occupiedEnd){occupiedEnd=t.end;prevOccupied=t}
  }
  // A split record of the same continuous occurrence is not an additional shift.
  // Preserve the original task list while coalescing only identical adjacent segments.
  const active:AnalysisTask[]=[]
  for(const task of tasks.filter(t=>!t.restCompatible)){
    const last=active.at(-1)
    if(last&&last.occurrence===task.occurrence&&last.end===task.start&&
      last.policy?.beforeHours===task.policy?.beforeHours&&last.policy?.afterHours===task.policy?.afterHours&&last.policy?.advisory===task.policy?.advisory){
      last.end=task.end
    }else active.push({...task})
  }
  let prev:AnalysisTask|undefined,minGapHours:number|null=null
  for(const next of active){
    if(prev&&prev.end<=next.start){
      const gap=(next.start-prev.end)/HOUR
      minGapHours=minGapHours===null?gap:Math.min(minGapHours,gap)
      const before=next.policy?.beforeHours,after=prev.policy?.afterHours
      const constraints=allowsDirectOfficerToMorning(prev.name,prev.end,next.name,next.start)?[]:[{need:after,advisory:prev.policy?.advisory},{need:before,advisory:next.policy?.advisory}].filter(c=>c.need!==undefined)
      const required=Math.max(0,...constraints.map(c=>c.need!))
      const pattern=fmt((prev.end-prev.start)/HOUR)+'–'+fmt(gap)+'–'+fmt((next.end-next.start)/HOUR)
      const context=prev.name+' ← '+next.name+' · '+exportDateTime(next.start)
      const unmet=constraints.filter(c=>c.need!>gap+1e-6)
      if(unmet.length)flags.push({kind:unmet.some(c=>!c.advisory)?'rest-deficit':'advisory',message:'פער תכנוני '+fmt(gap)+' ש׳, דרישה מתועדת '+fmt(required)+' ש׳ · '+context+' · עבודה–פער–עבודה: '+pattern})
      else if(gap<=Math.min((prev.end-prev.start)/HOUR,(next.end-next.start)/HOUR)+1e-6||required>0&&Math.abs(gap-required)<1e-6){
        const label=required>0&&Math.abs(gap-required)<1e-6?'פער בגבול דרישת המנוחה':'רצף צפוף לבדיקה'
        flags.push({kind:'short-gap',message:label+' · עבודה–פער–עבודה: '+pattern+' ש׳ · '+context})
      }
    }
    if(!prev||next.end>prev.end)prev=next
  }
  const repeat=new Map<string,Map<string,AnalysisTask>>()
  for(const t of tasks){
    const day=operationalDay(t.occurrenceStart)
    if(day<firstDay||day>lastDay)continue
    const key=t.category+'|'+exportDateTime(t.occurrenceStart).slice(11)
    const days=repeat.get(key)??new Map<string,AnalysisTask>()
    if(!days.has(day))days.set(day,t)
    repeat.set(key,days)
  }
  for(const days of repeat.values()){
    for(const [day,a] of days){
      const b=days.get(shiftDay(day,1))
      if(b&&a.occurrence!==b.occurrence)flags.push({kind:'repeat',message:'משימה חוזרת באותה שעת התחלה בימים רצופים · '+a.name+' ('+exportDateTime(a.occurrenceStart)+') · '+b.name+' ('+exportDateTime(b.occurrenceStart)+')'})
    }
  }
  return {flags,minGapHours}
}

// The existing two-day entry point remains stable for other callers.
export function analyzeTwoDays(slots:readonly ScheduleSlot[],roster:readonly Pick<DirectoryUser,'name'|'rank'>[],occurrences:readonly MissionOccurrenceRecord[],selectedDay:string):TwoDayAnalysis{
  return analyzeSchedules(slots,roster,occurrences,selectedDay,'two')
}

export function analyzeSchedules(slots:readonly ScheduleSlot[],roster:readonly Pick<DirectoryUser,'name'|'rank'>[],occurrences:readonly MissionOccurrenceRecord[],selectedDay:string,scope:AnalysisScope):TwoDayAnalysis{
  if(!planningDayWindow(selectedDay))throw new Error('תאריך הניתוח אינו תקין')
  let firstDay=scope==='two'?shiftDay(selectedDay,-1):selectedDay,lastDay=selectedDay
  if(scope==='all'){
    let earliest=Infinity,latest=-Infinity
    for(const slot of slots){
      if(slot.cancelled||!(slot.memberName||slot.memberId))continue
      const span=savedSlotSpan(slot)
      if(span){earliest=Math.min(earliest,span.start);latest=Math.max(latest,span.end)}
    }
    if(Number.isFinite(earliest)&&Number.isFinite(latest)){
      firstDay=operationalDay(earliest)
      // The end is exclusive; include a partial carryover into the next day.
      lastDay=operationalDay(latest-1)
    }
  }
  const dates:string[]=[]
  for(let day=firstDay;day<=lastDay;day=shiftDay(day,1))dates.push(day)
  const dailyWindows=dates.map(day=>planningDayWindow(day)!)
  const window={start:dailyWindows[0].start,end:dailyWindows.at(-1)!.end}
  const durationHours=(window.end-window.start)/HOUR
  const people=new Map(roster.map(p=>[p.name,{rank:p.rank,tasks:[] as AnalysisTask[],invalid:0}]))
  const occurrenceMap=new Map(occurrences.map(o=>[o.id,o]))
  const rangeStart=shiftDay(firstDay,-1),rangeEnd=shiftDay(lastDay,1)
  for(const slot of slots){
    const name=slot.memberName||slot.memberId
    if(slot.cancelled||!name)continue
    const span=savedSlotSpan(slot)
    if(span&&!overlap(span,window))continue
    if(!span){
      const day=storedDay(slot)
      if(scope!=='all'&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&(day<rangeStart||day>rangeEnd))continue
    }
    const person=people.get(name)??{rank:null,tasks:[],invalid:0}
    people.set(name,person)
    if(!span){person.invalid++;continue}
    const occurrence=slot.occurrenceKey??(slot.jobId?slot.jobId+'|'+storedDay(slot):(slot.jobName||'')+'|'+span.start)
    const snapshot=occurrenceMap.get(occurrence)
    const snapshotStart=Date.parse(snapshot?.plannedStartAt??'')
    const policy=validPolicy(slot.restPolicy)
    person.tasks.push({...span,key:slot.id??occurrence+'|'+span.start+'|'+span.end+'|'+person.tasks.length,
      name:slot.jobName||'משימה ללא שם',occurrence,category:slot.fairnessJobId||normalizeTaskName(slot.jobName??''),
      occurrenceStart:Number.isFinite(snapshotStart)?snapshotStart:span.start,
      withinHours:(Math.min(span.end,window.end)-Math.max(span.start,window.start))/HOUR,
      policy,restCompatible:countsAsEffectiveRest(slot.jobName??''),
      confirmed:Boolean(slot.actualStartAt&&slot.actualEndAt),freeBeforeHours:null})
  }
  const rows:PersonAnalysis[]=[...people.entries()].map(([name,person])=>{
    const tasks=person.tasks.sort((a,b)=>a.start-b.start||a.end-b.end||a.name.localeCompare(b.name,'he'))
    const period=totals(tasks,window),{flags,minGapHours}=personFlags(tasks,firstDay,lastDay)
    const unknownPolicies=tasks.filter(t=>!t.policy).length
    if(person.invalid)flags.push({kind:'unknown',message:person.invalid+' שיבוצים ללא טווח שעות תקין לא נכללו בחישוב'})
    if(unknownPolicies)flags.push({kind:'unknown',message:unknownPolicies+' שיבוצים ללא מדיניות מנוחה שמורה; לא ניתן לבדוק את מלוא דרישות המנוחה'})
    const days=dailyWindows.map((span,i)=>{
      const t=totals(tasks,span)
      return {day:dates[i],hours:t.assigned,unassignedHours:t.unassigned,restCompatibleHours:t.restCompatible,
        tasks:new Set(tasks.filter(task=>overlap(task,span)).map(task=>task.occurrence)).size}
    })
    const grouped=new Map<string,AnalysisTask[]>()
    for(const task of tasks){
      const key=normalizeTaskName(task.name)
      const group=grouped.get(key)??[]
      group.push(task);grouped.set(key,group)
    }
    const byTask=[...grouped.values()].map(group=>({
      name:group[0].name,count:new Set(group.map(t=>t.occurrence)).size,
      hours:hours(union(group,window)),restCompatible:group[0].restCompatible
    })).sort((a,b)=>b.hours-a.hours||a.name.localeCompare(b.name,'he'))
    return {name,rank:person.rank,assignedHours:period.assigned,unassignedHours:period.unassigned,
      restCompatibleHours:period.restCompatible,planningRestHours:period.planningRest,
      occurrenceCount:new Set(tasks.map(t=>t.occurrence)).size,minGapHours,longestUnassignedHours:period.longest,
      tasks,days,flags,invalidRows:person.invalid,unknownPolicies,workHours:period.work,effectiveRestHours:period.effectiveRest,restPeriods:period.restPeriods,byTask}
  })
  rows.sort((a,b)=>b.flags.length-a.flags.length||b.assignedHours-a.assignedHours||a.name.localeCompare(b.name,'he'))
  const assigned=rows.filter(row=>row.tasks.length),mean=(f:(p:PersonAnalysis)=>number)=>assigned.reduce((total,p)=>total+f(p),0)/assigned.length
  return {scope,firstDay,secondDay:lastDay,lastDay,dates,...window,durationHours,people:rows,assignedPeople:assigned.length,
    directoryWithoutWork:rows.filter(p=>!p.tasks.length&&!p.invalidRows).length,
    dayCounts:dates.map((_,i)=>rows.reduce((total,p)=>total+p.days[i].tasks,0)),
    invalidRows:rows.reduce((n,p)=>n+p.invalidRows,0),unknownPolicies:rows.reduce((n,p)=>n+p.unknownPolicies,0),
    averages:assigned.length?{assigned:mean(p=>p.assignedHours),unassigned:mean(p=>p.unassignedHours),restCompatible:mean(p=>p.restCompatibleHours),planningRest:mean(p=>p.planningRestHours),work:mean(p=>p.workHours),effectiveRest:mean(p=>p.effectiveRestHours),tasks:mean(p=>p.occurrenceCount)}:null}
}
