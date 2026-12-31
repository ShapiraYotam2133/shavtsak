import type { ScheduleSlot } from './systemTypes.tsx'
import { planningDayWindow, PLANNING_START_HOUR } from './planningWindow.ts'
import { commandBase, normalizeTaskName } from './importMatching.ts'

type Span = { start: number; end: number }
export type ExportAssignment = Span & { task: string; person: string; group: string; label: string; leader: boolean }
export type ExportBand = { label: string; cells: string[] }
export type ExportMerge = { column: number; first: number; last: number }
export type DailyScheduleExport = { day: string; columns: string[]; bands: ExportBand[]; merges: ExportMerge[]; assignments: ExportAssignment[] }

const pad = (value: number) => String(value).padStart(2, '0')
const localDay = (d: Date) => d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())
const clock = (ms: number) => { const d=new Date(ms);return pad(d.getHours())+':'+pad(d.getMinutes()) }
export const exportDateTime = (ms: number) => localDay(new Date(ms))+' '+clock(ms)

function storedDay(slot: ScheduleSlot): string {
  return typeof slot.day==='string'?slot.day.slice(0,10):localDay(slot.day)
}
function shift(day: string, offset: number): string {
  const d=new Date(day+'T12:00');d.setDate(d.getDate()+offset);return localDay(d)
}
function clockOnDay(day: string, value: string): number|null {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))return null
  const d=new Date(day+'T'+value)
  return Number.isFinite(+d)&&localDay(d)===day&&clock(+d)===value?+d:null
}
// Prefer dated persisted segments: the occurrence day may differ from the date a handover starts.
function slotSpan(slot:ScheduleSlot):Span|null {
  if(slot.plannedStartAt!==undefined||slot.plannedEndAt!==undefined){
    const start=Date.parse(slot.plannedStartAt??''),end=Date.parse(slot.plannedEndAt??'')
    return Number.isFinite(start)&&Number.isFinite(end)&&start<end?{start,end}:null
  }
  const day=storedDay(slot)
  const start=clockOnDay(day,slot.startHour)
  const end=clockOnDay(slot.endHour<=slot.startHour?shift(day,1):day,slot.endHour)
  return start!==null&&end!==null&&start<end?{start,end}:null
}

// Old labels may contain a period suffix. Group them for display, but never use
// the suffix to decide when the assignment occurred or whether it is exported.
const normalizedPeriod=/\s*[-–—]\s*(?:בוקר|צהריים|אחהצ|אחר הצהריים|ערב|לילה|לפנות בוקר)$/u
const displayPeriod=/\s*[-–—]\s*(?:בוקר|צהריים|אחה[״"׳']?צ|אחר הצהריים|ערב|לילה|לפנות בוקר)$/u
function taskGroup(task:string){
  const normalized=normalizeTaskName(task).replace(normalizedPeriod,'').trim()
  const base=commandBase(normalized)
  return {group:base??normalized,label:base??task.replace(displayPeriod,'').trim(),leader:base!==undefined}
}
// Keep the familiar column order when those labels exist. Unknown labels are never dropped.
const preferred=['ש"ג','תפוז','סיור','כרמל א','כרמל ב','מטבח','תורן רס"פ','נהג סוואנה'].map(normalizeTaskName)
function order(key:string){const n=preferred.indexOf(key);return n<0?preferred.length:n}
function intervalLabel(start:number,end:number,day:string):string {
  const sameDay=localDay(new Date(start))===day&&localDay(new Date(end))===day
  return sameDay?clock(start)+' – '+clock(end):exportDateTime(start)+' – '+exportDateTime(end)
}
function cellText(assigned:readonly ExportAssignment[],day:string):string{
  const spans=new Map<string,ExportAssignment[]>()
  for(const row of assigned){
    const key=row.start+'|'+row.end
    const list=spans.get(key)??[];list.push(row);spans.set(key,list)
  }
  return [...spans.values()].map(rows=>{
    const leaders=rows.filter(r=>r.leader).map(r=>r.person)
    const others=rows.filter(r=>!r.leader).map(r=>r.person)
    return [intervalLabel(rows[0].start,rows[0].end,day),...(leaders.length?['מפקד: '+leaders.join(', ')]:[]),...others].join('\n')
  }).join('\n\n')
}

export function dailyScheduleExport(slots:readonly ScheduleSlot[],day:string):DailyScheduleExport {
  const window=planningDayWindow(day)
  if(!window)throw new Error('תאריך הייצוא אינו תקין')
  const next=shift(day,1),previous=shift(day,-1)
  const assignments:ExportAssignment[]=[]
  for(const slot of slots){
    const person=slot.memberName||slot.memberId
    if(slot.cancelled||!person)continue
    const span=slotSpan(slot)
    if(!span){
      const recorded=storedDay(slot)
      if(!/^\d{4}-\d{2}-\d{2}$/.test(recorded)||recorded>=previous&&recorded<=next)
        throw new Error('לא ניתן לייצא: נמצאו שיבוצים ללא טווח שעות תקין בסביבת התאריך הנבחר')
      continue
    }
    if(span.start>=window.end||span.end<=window.start)continue
    const task=slot.jobName?.trim()||'משימה ללא שם'
    assignments.push({...span,task,person,...taskGroup(task)})
  }
  assignments.sort((a,b)=>a.start-b.start||a.end-b.end||a.task.localeCompare(b.task,'he')||a.person.localeCompare(b.person,'he'))
  const groups=new Map<string,{label:string;rows:ExportAssignment[]}>()
  for(const a of assignments){
    const group=groups.get(a.group)??{label:a.label,rows:[]}
    if(!a.leader&&!group.rows.some(r=>!r.leader))group.label=a.label
    group.rows.push(a);groups.set(a.group,group)
  }
  const ordered=[...groups.entries()].sort(([a],[b])=>order(a)-order(b)||a.localeCompare(b,'he'))
  // Four-hour base bands are augmented by actual boundaries, including handovers.
  // Calendar-clock arithmetic preserves the selected operational day around DST.
  const start=new Date(window.start)
  const boundaries=new Set<number>([window.start,window.end])
  for(let offset=4;offset<24;offset+=4){
    const tick=new Date(start.getFullYear(),start.getMonth(),start.getDate(),PLANNING_START_HOUR+offset).getTime()
    if(tick>window.start&&tick<window.end)boundaries.add(tick)
  }
  for(const a of assignments){
    if(a.start>window.start&&a.start<window.end)boundaries.add(a.start)
    if(a.end>window.start&&a.end<window.end)boundaries.add(a.end)
  }
  const points=[...boundaries].sort((a,b)=>a-b)
  const bands:ExportBand[]=points.slice(0,-1).map((from,i)=>{
    const to=points[i+1]
    return {label:clock(from)+'–'+clock(to),cells:ordered.map(([,g])=>cellText(g.rows.filter(a=>a.start<to&&a.end>from),day))}
  })
  const merges:ExportMerge[]=[]
  for(let column=0;column<ordered.length;column++){
    for(let first=0;first<bands.length;){
      const value=bands[first].cells[column]
      let last=first
      // Only merge nonempty cells of the same assignment text; empty rows remain visible.
      if(value)while(last+1<bands.length&&bands[last+1].cells[column]===value)last++
      if(last>first){
        merges.push({column:column+1,first,last})
        for(let row=first+1;row<=last;row++)bands[row].cells[column]=''
      }
      first=last+1
    }
  }
  return {day,columns:ordered.map(([,g])=>g.label),bands,merges,assignments}
}
