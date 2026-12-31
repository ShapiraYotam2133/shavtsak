import {test} from 'node:test'
import assert from 'node:assert/strict'
import {dailyScheduleExport,exportDateTime} from '../../shared/scheduleExport.ts'
import type {ScheduleSlot} from '../../shared/systemTypes.tsx'

const day='2026-01-01'
function slot(name:string,person:string,start:string,end:string,extra:Partial<ScheduleSlot>={}):ScheduleSlot{
  return {jobName:name,memberName:person,memberId:person,day:start.slice(0,10),startHour:start.slice(11,16),endHour:end.slice(11,16),
    plannedStartAt:new Date(start).toISOString(),plannedEndAt:new Date(end).toISOString(),done:false,...extra}
}
const parsed=(value:string)=>new Date(value).getTime()
test('daily export includes carry-over and next-calendar-date assignments, not adjacent or cancelled work',()=>{
  const records=[
    slot('Task A','Person carry','2025-12-31T13:00','2026-01-01T13:00'),
    slot('Task A','Person next','2026-01-01T13:00','2026-01-02T13:00'),
    slot('Task B','Person early','2026-01-02T01:00','2026-01-02T05:00'),
    slot('Task B','Person before','2026-01-01T01:00','2026-01-01T05:00'),
    slot('Task B','Person after','2026-01-02T05:00','2026-01-02T09:00'),
    slot('Task B','Person cancelled','2026-01-01T09:00','2026-01-01T13:00',{cancelled:true}),
    slot('Task B','Person empty','2026-01-01T09:00','2026-01-01T13:00',{memberId:undefined,memberName:null})
  ]
  const result=dailyScheduleExport(records,day)
  assert.deepEqual(result.assignments.map(a=>a.person),['Person carry','Person next','Person early'])
  assert.equal(result.bands[0].label,'05:00–09:00')
  assert.equal(result.bands.at(-1)?.label,'01:00–05:00')
  const cell=result.bands.flatMap(b=>b.cells).join('\n')
  assert.match(cell,/2025-12-31 13:00 – 2026-01-01 13:00/)
  assert.match(cell,/2026-01-02 01:00 – 2026-01-02 05:00/)
  assert.ok(result.merges.length>0)
  assert.doesNotMatch(cell,/Person before|Person after|Person cancelled|Person empty/)
})
test('names without period suffixes and arbitrary tasks all export with full times; explicit commander roles stay identifiable',()=>{
  const result=dailyScheduleExport([
    slot('משימה א','אדם א','2026-01-01T05:00','2026-01-01T09:00'),
    slot('משימה א','אדם ב','2026-01-01T09:00','2026-01-01T13:00'),
    slot('משימה ב - בוקר','אדם ג','2026-01-01T05:00','2026-01-01T13:00'),
    slot('מפקדת משימה ב','אדם ד','2026-01-01T05:00','2026-01-01T13:00'),
    slot('משימה חד פעמית','אדם ה','2026-01-01T10:17','2026-01-01T12:42'),
    slot('משימה א','אדם ו','2026-01-01T13:00','2026-01-01T15:00',{day:'2025-12-31',startHour:'01:00',endHour:'02:00'})
  ],day)
  assert.equal(result.assignments.length,6)
  assert.deepEqual(new Set(result.columns),new Set(['משימה א','משימה ב','משימה חד פעמית']))
  const a=result.columns.indexOf('משימה א'),b=result.columns.indexOf('משימה ב')
  assert.match(result.bands[0].cells[a],/אדם א/)
  assert.doesNotMatch(result.bands[0].cells[a],/אדם ב/)
  assert.match(result.bands.find(x=>x.label.startsWith('09:00'))!.cells[a],/אדם ב/)
  assert.match(result.bands[0].cells[b],/מפקד: אדם ד/)
  assert.ok(result.bands.some(x=>x.label==='10:17–12:42'))
  assert.equal(result.assignments.find(x=>x.person==='אדם ו')?.start,parsed('2026-01-01T13:00'))
  for(const row of result.assignments)assert.ok(result.bands.some(band=>band.cells.some(c=>c.includes(row.person))))
})
test('legacy clocks cross midnight; empty dates are explicit; invalid nearby intervals do not silently disappear',()=>{
  const legacy=slot('Task','Person','2026-01-01T21:00','2026-01-02T01:00',{plannedStartAt:undefined,plannedEndAt:undefined})
  const data=dailyScheduleExport([legacy],day)
  assert.equal(data.assignments.length,1)
  assert.equal(exportDateTime(data.assignments[0].end),'2026-01-02 01:00')
  assert.equal(dailyScheduleExport([legacy],'2026-01-03').assignments.length,0)
  assert.equal(dailyScheduleExport([],'2026-01-03').bands.length,6)
  assert.throws(()=>dailyScheduleExport([{...legacy,startHour:'bad'}],day))
  assert.throws(()=>dailyScheduleExport([],'2026-02-31'))
})
