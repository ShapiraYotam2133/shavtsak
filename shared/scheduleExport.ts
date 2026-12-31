import type { ScheduleSlot } from './systemTypes.tsx'
import { planningDayWindow, PLANNING_START_HOUR } from './planningWindow.ts'
import { commandBase, normalizeTaskName } from './importMatching.ts'

type Span = { start: number; end: number }
export type ExportAssignment = Span & { task: string; person: string; group: string; leader: boolean; occurrence: string }
export type ExportBand = { label: string; cells: string[] }
export type ExportMerge = { column: number; first: number; last: number }
export type DailyScheduleExport = { day: string; columns: string[]; bands: ExportBand[]; merges: ExportMerge[]; extraBlocks:string[]; assignments: ExportAssignment[] }

const pad = (value: number) => String(value).padStart(2, '0')
const localDay = (d: Date) => d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())
const clock = (ms: number) => { const d=new Date(ms);return pad(d.getHours())+':'+pad(d.getMinutes()) }
export const exportDateTime = (ms: number) => localDay(new Date(ms))+' '+clock(ms)

export function storedDay(slot: ScheduleSlot): string {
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
export function savedSlotSpan(slot:ScheduleSlot):Span|null {
  if(slot.plannedStartAt!==undefined||slot.plannedEndAt!==undefined){
    const start=Date.parse(slot.plannedStartAt??''),end=Date.parse(slot.plannedEndAt??'')
    return Number.isFinite(start)&&Number.isFinite(end)&&start<end?{start,end}:null
  }
  const day=storedDay(slot)
  const start=clockOnDay(day,slot.startHour)
  const end=clockOnDay(slot.endHour<=slot.startHour?shift(day,1):day,slot.endHour)
  return start!==null&&end!==null&&start<end?{start,end}:null
}

// The principal columns keep the familiar printed order. All other tasks
// (including arbitrary one-offs) are displayed independently in "עוד".
const coreTitles=['ש.ג','תפוז','סיור','כרמל א׳','כרמל ב׳']
const coreKeys=coreTitles.map(normalizeTaskName)
const normalizedPeriod=/\s*[-–—]\s*(?:בוקר|צהריים|אחהצ|אחר הצהריים|ערב|לילה|לפנות בוקר)$/u
function taskGroup(task:string){
  const normalized=normalizeTaskName(task).replace(normalizedPeriod,'').trim()
  const base=commandBase(normalized)
  // Some old readiness headings include a barrier number; ordinary arbitrary
  // labels remain independent.
  const group=(base??normalized).replace(/^(כרמל [אב])\s*[-–—]?\s*חסם\s*\d+$/u,'$1')
  return {group,leader:base!==undefined}
}
const hours=(start:number,end:number)=>clock(start)+'–'+clock(end)
function groupBySpan(rows:readonly ExportAssignment[]):ExportAssignment[][] {
  const spans=new Map<string,ExportAssignment[]>()
  for(const row of rows){
    const key=row.start+'|'+row.end
    const list=spans.get(key)??[];list.push(row);spans.set(key,list)
  }
  return [...spans.values()]
}
function names(rows:readonly ExportAssignment[],showRole=true):string[]{
  if(!showRole)return rows.map(r=>r.person)
  const leaders=rows.filter(r=>r.leader).map(r=>r.person)
  const others=rows.filter(r=>!r.leader).map(r=>r.person)
  return [...(leaders.length?['מפקד: '+leaders.join(', ')]:[]),...others]
}

function coreCell(rows:readonly ExportAssignment[],column:number,from:number,to:number,points:readonly number[]):string{
  return groupBySpan(rows).map(part=>{
    const {start,end}=part[0]
    if(column<2){
      // The side heading already supplies the normal four-hour interval.
      // Show clocks only if a partial shift would otherwise be misleading.
      return [...(start>from||end<to?[hours(start,end)]:[]),...names(part)].join('\n')
    }
    if(column===3){
      const heading=start<points[0]?'מאתמול':'להיום'
      const aligned=(start<=points[0]||points.includes(start))&&(end>=points.at(-1)!||points.includes(end))
      return [heading,...(aligned?[]:[hours(start,end)]),...names(part)].join('\n')
    }
    // Longer core shifts show exact clocks, without a repeated calendar date.
    return [hours(start,end),...names(part)].join('\n')
  }).join('\n\n')
}

function extraBlocks(rows:readonly ExportAssignment[]):string[]{
  const groups=new Map<string,ExportAssignment[]>()
  for(const row of rows){
    const list=groups.get(row.occurrence)??[];list.push(row);groups.set(row.occurrence,list)
  }
  return [...groups.values()].map(group=>[
    group[0].task,
    ...groupBySpan(group).map(part=>[hours(part[0].start,part[0].end),...names(part,false)].join('\n'))
  ].join('\n'))
}

export function dailyScheduleExport(slots:readonly ScheduleSlot[],day:string):DailyScheduleExport {
  const window=planningDayWindow(day)
  if(!window)throw new Error('תאריך הייצוא אינו תקין')
  const next=shift(day,1),previous=shift(day,-1)
  const assignments:ExportAssignment[]=[]
  for(const slot of slots){
    const person=slot.memberName||slot.memberId
    if(slot.cancelled||!person)continue
    const span=savedSlotSpan(slot)
    if(!span){
      const recorded=storedDay(slot)
      if(!/^\d{4}-\d{2}-\d{2}$/.test(recorded)||recorded>=previous&&recorded<=next)
        throw new Error('לא ניתן לייצא: נמצאו שיבוצים ללא טווח שעות תקין בסביבת התאריך הנבחר')
      continue
    }
    if(span.start>=window.end||span.end<=window.start)continue
    const task=slot.jobName?.trim()||'משימה ללא שם'
    const occurrence=slot.occurrenceKey||(slot.jobId?slot.jobId+'|'+storedDay(slot):task+'|'+span.start+'|'+span.end)
    assignments.push({...span,task,person,occurrence,...taskGroup(task)})
  }
  assignments.sort((a,b)=>a.start-b.start||a.end-b.end||a.task.localeCompare(b.task,'he')||a.person.localeCompare(b.person,'he'))
  const extras=extraBlocks(assignments.filter(a=>!coreKeys.includes(a.group)))
  // Exactly six wall-clock bands regardless of the number or duration of
  // additional duties. Calendar-clock arithmetic handles overnight/DST.
  const start=new Date(window.start)
  const points=Array.from({length:7},(_,i)=>new Date(
    start.getFullYear(),start.getMonth(),start.getDate(),PLANNING_START_HOUR+4*i
  ).getTime())
  const bands:ExportBand[]=points.slice(0,-1).map((from,i)=>{
    const to=points[i+1]
    return {label:hours(from,to),cells:coreKeys.map((key,column)=>coreCell(
      assignments.filter(a=>a.group===key&&a.start<to&&a.end>from),column,from,to,points))}
  })
  const merges:ExportMerge[]=[]
  // Each ordinary guard cell remains a separate four-hour cell. Longer
  // intervals merge only where their full displayed content is identical.
  for(let column=2;column<coreKeys.length;column++){
    for(let first=0;first<bands.length;){
      const value=bands[first].cells[column]
      let last=first
      if(value)while(last+1<bands.length&&bands[last+1].cells[column]===value)last++
      if(last>first){
        merges.push({column:column+1,first,last})
        for(let row=first+1;row<=last;row++)bands[row].cells[column]=''
      }
      first=last+1
    }
  }
  return {day,columns:coreTitles,bands,merges,extraBlocks:extras,assignments}
}

// "עוד" has its own stack of cells. If it needs more than six physical rows,
// merge the time and core cells so the printed timetable still shows only six
// four-hour bands. Extra block positions do not imply their scheduled times.
export function dailyTimetable(data:DailyScheduleExport):{columns:string[];rows:string[][];merges:ExportMerge[]} {
  const {bands,extraBlocks,columns}=data
  const count=Math.max(bands.length,extraBlocks.length)
  const cuts=Array.from({length:bands.length+1},(_,i)=>Math.floor(i*count/bands.length))
  const rows=Array.from({length:count},()=>Array<string>(columns.length+2).fill(''))
  const merges:ExportMerge[]=[]
  const add=(column:number,first:number,last:number)=>{if(last>first)merges.push({column,first,last})}
  for(let band=0;band<bands.length;band++){
    const first=cuts[band],last=cuts[band+1]-1
    rows[first][0]=bands[band].label
    add(0,first,last)
    for(let c=1;c<=columns.length;c++){
      const existing=data.merges.find(m=>m.column===c&&m.first<=band&&band<=m.last)
      if(existing&&existing.first!==band)continue
      rows[first][c]=bands[band].cells[c-1]
      add(c,first,existing?cuts[existing.last+1]-1:last)
    }
  }
  const extraColumn=columns.length+1
  if(!extraBlocks.length)add(extraColumn,0,count-1)
  else for(let i=0;i<extraBlocks.length;i++){
    const first=Math.floor(i*count/extraBlocks.length),last=Math.floor((i+1)*count/extraBlocks.length)-1
    rows[first][extraColumn]=extraBlocks[i]
    add(extraColumn,first,last)
  }
  return {columns:['שעה',...columns,'עוד'],rows,merges}
}
