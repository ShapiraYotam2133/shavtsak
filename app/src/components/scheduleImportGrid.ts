import type { MissionRecord } from '@shared/systemTypes.tsx'
import { scheduledDays } from '@shared/systemTypes.tsx'
import { normalizeImportText } from '@shared/importMatching.ts'

export type GridInput = { task:string; start:string; end:string }
export type ImportCell = { key:string; task:string; start:string; end:string; indices:number[] }
export type GridColumn = { label:string; cells:ImportCell[] }

export const normalized = normalizeImportText
export const validInterval = (start:string,end:string) =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(end) &&
  Number.isFinite(Date.parse(start)) && Number.isFinite(Date.parse(end)) && end>start

export function localDateTime(d:Date):string {
  const two=(value:number)=>String(value).padStart(2,'0')
  return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())+'T'+two(d.getHours())+':'+two(d.getMinutes())
}

export function shiftImportDay(day:string,offset:number):string {
  const d=new Date(day+'T12:00')
  d.setDate(d.getDate()+offset)
  return localDateTime(d).slice(0,10)
}

export function missionInterval(mission:MissionRecord,day:string):{start:string;end:string}|null {
  if(!scheduledDays(mission,day,day).includes(day))return null
  if(mission.plannedStartAt&&mission.plannedEndAt){
    const start=localDateTime(new Date(mission.plannedStartAt)),end=localDateTime(new Date(mission.plannedEndAt))
    return validInterval(start,end)?{start,end}:null
  }
  const start=day+'T'+mission.startHour
  const last=new Date(day+'T'+mission.endHour)
  if(mission.endHour<=mission.startHour)last.setDate(last.getDate()+1)
  const end=localDateTime(last)
  return validInterval(start,end)?{start,end}:null
}

export function missionMatches(missions:MissionRecord[],task:string,start:string,end:string){
  if(!validInterval(start,end))return []
  const date=start.slice(0,10), previous=new Date(date+'T12:00')
  previous.setDate(previous.getDate()-1)
  const days=[date,localDateTime(previous).slice(0,10)]
  const matches:{mission:MissionRecord;day:string;exact:boolean}[]=[]
  for(const mission of missions){
    if(normalized(mission.name)!==normalized(task))continue
    for(const day of days){
      const range=missionInterval(mission,day)
      if(range&&range.start<=start&&range.end>=end)matches.push({mission,day,exact:range.start===start&&range.end===end})
    }
  }
  const exact=matches.filter(m=>m.exact)
  return exact.length?exact:matches
}

export function makeImportGrid(rows:GridInput[]){
  const grouped=new Map<string,ImportCell>()
  const invalid:number[]=[]
  rows.forEach((row,index)=>{
    if(!validInterval(row.start,row.end)){invalid.push(index);return}
    const key=JSON.stringify([row.task,row.start,row.end])
    let cell=grouped.get(key)
    if(!cell){cell={key,task:row.task,start:row.start,end:row.end,indices:[]};grouped.set(key,cell)}
    cell.indices.push(index)
  })
  const cells=[...grouped.values()].sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end))
  const labels=[...new Set([...grouped.values()].map(c=>c.task))]
  const columns:GridColumn[]=[]
  for(const label of labels){
    const lanes:GridColumn[]=[]
    for(const cell of cells.filter(c=>c.task===label)){
      let lane=lanes.find(l=>(l.cells.at(-1)?.end??'')<=cell.start)
      if(!lane){lane={label:label||'ללא משימה',cells:[]};lanes.push(lane)}
      lane.cells.push(cell)
    }
    columns.push(...lanes)
  }
  const times=[...new Set(cells.flatMap(c=>[c.start,c.end]))].sort()
  return {columns,times,invalid,cells}
}


