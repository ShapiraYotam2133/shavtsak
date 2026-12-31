import {test} from 'node:test'
import assert from 'node:assert/strict'
import {dailyScheduleExport,dailyTimetable,exportDateTime} from '../../shared/scheduleExport.ts'
import type {ScheduleSlot} from '../../shared/systemTypes.tsx'

const day='2026-01-01'
function slot(name:string,person:string,start:string,end:string,extra:Partial<ScheduleSlot>={}):ScheduleSlot{
  return {jobName:name,memberName:person,memberId:person,day:start.slice(0,10),startHour:start.slice(11,16),endHour:end.slice(11,16),
    plannedStartAt:new Date(start).toISOString(),plannedEndAt:new Date(end).toISOString(),done:false,...extra}
}
const parsed=(value:string)=>new Date(value).getTime()
const labels=['05:00–09:00','09:00–13:00','13:00–17:00','17:00–21:00','21:00–01:00','01:00–05:00']
test('selected day includes overnight assignments; readiness handover and guard cells show only necessary labels',()=>{
  const records=[
    slot('כרמל א׳','Person carry','2025-12-31T13:00','2026-01-01T13:00'),
    slot('כרמל א׳','Person next','2026-01-01T13:00','2026-01-02T13:00'),
    slot('ש"ג','Person early','2026-01-02T01:00','2026-01-02T05:00'),
    slot('ש"ג','Person before','2026-01-01T01:00','2026-01-01T05:00'),
    slot('ש"ג','Person after','2026-01-02T05:00','2026-01-02T09:00'),
    slot('ש"ג','Person cancelled','2026-01-01T09:00','2026-01-01T13:00',{cancelled:true}),
    slot('ש"ג','Person empty','2026-01-01T09:00','2026-01-01T13:00',{memberId:undefined,memberName:null})
  ]
  const result=dailyScheduleExport(records,day)
  assert.deepEqual(result.assignments.map(a=>a.person),['Person carry','Person next','Person early'])
  assert.deepEqual(result.bands.map(b=>b.label),labels)
  assert.equal(result.bands[0].cells[3],'מאתמול\nPerson carry')
  assert.equal(result.bands[2].cells[3],'להיום\nPerson next')
  assert.deepEqual(result.merges,[{column:4,first:0,last:1},{column:4,first:2,last:5}])
  assert.equal(result.bands[5].cells[0],'Person early')
  const cell=dailyTimetable(result).rows.flat().join('\n')
  assert.doesNotMatch(cell,/2025-12-31|2026-01-02|Person before|Person after|Person cancelled|Person empty/)
  assert.equal(exportDateTime(result.assignments[0].start),'2025-12-31 13:00')
  assert.equal(exportDateTime(result.assignments[1].end),'2026-01-02 13:00')
})
test('fixed grid, exact longer shift clocks, no repeated dates, and independently grouped extra occurrences',()=>{
  const result=dailyScheduleExport([
    slot('תפוז','אדם א','2026-01-01T05:00','2026-01-01T09:00'),
    slot('תפוז','אדם ב','2026-01-01T09:00','2026-01-01T13:00'),
    slot('סיור - לילה','אדם ג','2026-01-01T21:00','2026-01-02T05:00'),
    slot('מפקדת סיור','אדם ד','2026-01-01T21:00','2026-01-02T05:00'),
    slot('כרמל ב׳ - לילה','אדם ה','2026-01-01T21:00','2026-01-02T05:00'),
    slot('תורן רס"פ','אדם ו','2026-01-01T07:30','2026-01-01T22:00'),
    slot('משימה חד פעמית','אדם ז','2026-01-01T10:17','2026-01-01T12:42',{occurrenceKey:'extra-1'}),
    slot('משימה חד פעמית','אדם ח','2026-01-01T10:17','2026-01-01T12:42',{occurrenceKey:'extra-1'}),
    slot('משימה חד פעמית','אדם ט','2026-01-01T13:00','2026-01-01T15:00',{occurrenceKey:'extra-2',day:'2025-12-31',startHour:'01:00',endHour:'02:00'})
  ],day)
  assert.equal(result.assignments.length,9)
  assert.deepEqual(result.bands.map(b=>b.label),labels)
  assert.equal(result.bands[0].cells[1],'אדם א')
  assert.equal(result.bands[1].cells[1],'אדם ב')
  assert.match(result.bands[4].cells[2],/^21:00–05:00\nמפקד: אדם ד\nאדם ג$/)
  assert.equal(result.bands[4].cells[4],'21:00–05:00\nאדם ה')
  assert.equal(result.bands[5].cells[2],'')
  assert.equal(result.extraBlocks.length,3)
  assert.equal(result.extraBlocks[0],'תורן רס"פ\n07:30–22:00\nאדם ו')
  assert.match(result.extraBlocks[1],/10:17–12:42\nאדם ז\nאדם ח/)
  assert.match(result.extraBlocks[2],/13:00–15:00\nאדם ט/)
  assert.equal(result.assignments.find(x=>x.person==='אדם ט')?.start,parsed('2026-01-01T13:00'))
  const table=dailyTimetable(result)
  assert.deepEqual(table.columns,['שעה','ש.ג','תפוז','סיור','כרמל א׳','כרמל ב׳','עוד'])
  assert.deepEqual(table.rows.map(r=>r[0]),labels)
  for(const row of result.assignments)assert.ok(table.rows.some(cells=>cells.some(c=>c.includes(row.person))))
  assert.doesNotMatch(table.rows.flat().join('\n'),/2026-01-0/)
})
test('nonstandard core intervals remain identifiable without splitting the six printed bands',()=>{
  const result=dailyScheduleExport([
    slot('ש.ג','Person partial','2026-01-01T06:30','2026-01-01T09:00'),
    slot('כרמל א - חסם 3','Person old','2025-12-31T10:00','2026-01-01T10:00'),
    slot('כרמל א - חסם 3','Person new','2026-01-01T10:00','2026-01-02T10:00')
  ],day)
  assert.deepEqual(result.bands.map(b=>b.label),labels)
  assert.equal(result.bands[0].cells[0],'06:30–09:00\nPerson partial')
  assert.match(result.bands[1].cells[3],/מאתמול\n10:00–10:00\nPerson old/)
  assert.match(result.bands[1].cells[3],/להיום\n10:00–10:00\nPerson new/)
  assert.equal(result.extraBlocks.length,0)
})
test('many extras receive separate cells without extra visible time bands or overlapping merges',()=>{
  const entries=Array.from({length:11},(_,i)=>slot('Extra '+i,'Person '+i,'2026-01-01T07:30','2026-01-01T07:45'))
  const data=dailyScheduleExport(entries,day),table=dailyTimetable(data)
  assert.equal(table.rows.length,11)
  assert.deepEqual(table.rows.flatMap(r=>r[0]?[r[0]]:[]),labels)
  assert.equal(table.rows.filter(r=>r.at(-1)).length,11)
  for(const row of data.assignments)assert.ok(table.rows.some(r=>r.at(-1)?.split('\n').includes(row.person)))
  for(const m of table.merges){
    assert.ok(m.first<m.last&&m.last<table.rows.length)
    assert.equal(table.merges.some(n=>n!==m&&n.column===m.column&&n.first<=m.last&&m.first<=n.last),false)
  }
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
