import {test} from 'node:test'
import assert from 'node:assert/strict'
import {analyzeTwoDays,analyzeSchedules} from '../../shared/twoDayAnalysis.ts'
import type {ScheduleSlot} from '../../shared/systemTypes.tsx'

const selected='2026-01-02'
const policy=(beforeHours:number,afterHours:number,advisory=false)=>({beforeHours,afterHours,advisory})
function slot(person:string,task:string,start:string,end:string,extra:Partial<ScheduleSlot>={}):ScheduleSlot{
  return {memberId:person,memberName:person,jobName:task,day:start.slice(0,10),startHour:start.slice(11,16),endHour:end.slice(11,16),
    plannedStartAt:new Date(start).toISOString(),plannedEndAt:new Date(end).toISOString(),done:false,restPolicy:policy(4,4),...extra}
}
test('two selected operational days clip carryover, ignore cancelled/outside rows, and avoid assuming attendance for people without assignments',()=>{
  const data=analyzeTwoDays([
    slot('A','Carry','2025-12-31T23:00','2026-01-01T09:00'),
    slot('A','Next','2026-01-02T21:00','2026-01-03T09:00'),
    slot('A','Cancelled','2026-01-01T13:00','2026-01-01T17:00',{cancelled:true}),
    slot('B','Prior','2026-01-01T01:00','2026-01-01T05:00'),
    slot('B','After','2026-01-03T05:00','2026-01-03T09:00')
  ],[{name:'A',rank:'R'},{name:'B',rank:null}],[],selected)
  assert.equal(data.durationHours,48)
  assert.equal(data.firstDay,'2026-01-01')
  assert.equal(data.assignedPeople,1)
  assert.equal(data.directoryWithoutWork,1)
  const a=data.people.find(p=>p.name==='A')!
  assert.equal(a.assignedHours,12)
  assert.equal(a.unassignedHours,36)
  assert.deepEqual(a.days.map(d=>d.hours),[4,8])
  assert.deepEqual(a.tasks.map(t=>t.withinHours),[4,8])
  assert.equal(data.averages?.assigned,12)
  assert.equal(data.averages?.unassigned,36)
})
test('work time counts union of intervals; Carmel B and its commander count as effective rest',()=>{
  const data=analyzeTwoDays([
    slot('A','Active A','2026-01-01T05:00','2026-01-01T09:00',{restPolicy:policy(4,4)}),
    slot('A','כרמל ב׳','2026-01-01T09:00','2026-01-01T13:00',{restPolicy:policy(0,0)}),
    slot('A','Active B','2026-01-01T13:00','2026-01-01T17:00',{restPolicy:policy(4,4)}),
    slot('A','מפקדת כרמל ב׳','2026-01-01T15:00','2026-01-01T19:00',{restPolicy:policy(0,0)})
  ],[],[],selected)
  const a=data.people[0]
  assert.equal(a.assignedHours,14)
  assert.equal(a.unassignedHours,34)
  assert.equal(a.restCompatibleHours,6)
  assert.equal(a.planningRestHours,40)
  assert.equal(a.workHours,8)
  assert.equal(a.effectiveRestHours,40)
  assert.equal(a.occurrenceCount,4)
  assert.equal(a.byTask.filter(t=>t.restCompatible).length,2)
  assert.deepEqual(a.restPeriods.map(r=>(r.end-r.start)/3600000),[4,36])
  assert.equal(data.averages?.work,8)
  assert.equal(data.averages?.effectiveRest,40)
  assert.equal(a.minGapHours,4)
  assert.ok(a.flags.some(f=>f.kind==='short-gap'&&f.message.includes('4–4–4')))
  assert.ok(a.flags.some(f=>f.kind==='overlap'))
  assert.equal(a.flags.some(f=>f.kind==='rest-deficit'),false)
  assert.equal(a.tasks[2].freeBeforeHours,0)
})
test('same shift on consecutive days and a gap below the saved minimum are visible; advisory remains distinct',()=>{
  const a=analyzeTwoDays([
    slot('A','Night duty','2026-01-01T21:00','2026-01-02T05:00',{fairnessJobId:'night',occurrenceKey:'n1',restPolicy:policy(8,8)}),
    slot('A','Night duty','2026-01-02T21:00','2026-01-03T05:00',{fairnessJobId:'night',occurrenceKey:'n2',restPolicy:policy(8,8)}),
    slot('B','Task A','2026-01-01T05:00','2026-01-01T09:00',{restPolicy:policy(4,4)}),
    slot('B','Task B','2026-01-01T11:00','2026-01-01T15:00',{restPolicy:policy(4,4)}),
    slot('C','Task A','2026-01-01T05:00','2026-01-01T09:00',{restPolicy:policy(4,4,true)}),
    slot('C','Task B','2026-01-01T11:00','2026-01-01T15:00',{restPolicy:policy(4,4,true)})
  ],[],[],selected)
  assert.ok(a.people.find(p=>p.name==='A')?.flags.some(f=>f.kind==='repeat'))
  assert.ok(a.people.find(p=>p.name==='B')?.flags.some(f=>f.kind==='rest-deficit'))
  assert.ok(a.people.find(p=>p.name==='C')?.flags.some(f=>f.kind==='advisory'))
  assert.equal(a.people.find(p=>p.name==='C')?.flags.some(f=>f.kind==='rest-deficit'),false)
})
test('a single long occurrence does not become a repeated assignment, and split adjacent segments are not false rest violations',()=>{
  const a=analyzeTwoDays([
    slot('A','Long','2026-01-01T05:00','2026-01-01T09:00',{occurrenceKey:'one'}),
    slot('A','Long','2026-01-01T09:00','2026-01-01T13:00',{occurrenceKey:'one'}),
    slot('B','Long','2026-01-01T13:00','2026-01-02T13:00',{occurrenceKey:'long'})
  ],[],[],selected)
  const p=a.people.find(p=>p.name==='A')!
  assert.equal(p.occurrenceCount,1)
  assert.equal(p.tasks.length,2)
  assert.equal(p.assignedHours,8)
  assert.equal(p.flags.length,0)
  assert.equal(a.people.find(p=>p.name==='B')?.flags.some(f=>f.kind==='repeat'),false)
})
test('missing policy and invalid times are explicitly unknown, not rest-compatible or dropped silently',()=>{
  const a=analyzeTwoDays([
    slot('A','Unknown','2026-01-01T05:00','2026-01-01T09:00',{restPolicy:undefined}),
    slot('A','Invalid','2026-01-01T09:00','2026-01-01T13:00',{plannedStartAt:'invalid'})
  ],[],[],selected)
  assert.equal(a.invalidRows,1)
  assert.equal(a.unknownPolicies,1)
  assert.equal(a.people[0].restCompatibleHours,0)
  assert.equal(a.people[0].planningRestHours,44)
  assert.equal(a.people[0].flags.filter(f=>f.kind==='unknown').length,2)
})

test('ordinary zero-rest duties count as work; named Carmel B counts as rest even without a saved policy',()=>{
  const data=analyzeTwoDays([
    slot('A','מטבח','2026-01-01T05:00','2026-01-01T09:00',{restPolicy:policy(0,0)}),
    slot('A','כרמל ב\'','2026-01-01T09:00','2026-01-01T13:00',{restPolicy:undefined,occurrenceKey:'b1'}),
    slot('A','כרמל ב׳','2026-01-01T13:00','2026-01-01T17:00',{restPolicy:undefined,occurrenceKey:'b1'}),
    slot('A','כרמל א׳','2026-01-01T17:00','2026-01-02T01:00',{restPolicy:policy(0,0)})
  ],[],[],selected)
  const a=data.people[0]
  assert.equal(a.workHours,12)
  assert.equal(a.effectiveRestHours,36)
  assert.equal(a.workHours+a.effectiveRestHours,data.durationHours)
  assert.equal(a.occurrenceCount,3)
  assert.deepEqual(a.byTask.find(t=>t.restCompatible),{name:"כרמל ב'",count:1,hours:8,restCompatible:true})
  assert.deepEqual(a.restPeriods.map(r=>(r.end-r.start)/3600000),[8,28])
  assert.equal(a.days[0].hours-a.days[0].restCompatibleHours,12)
})


test('officer to morning patrol is allowed but remains a dense sequence for review',()=>{
 const rows=[slot('A','קצין מוצב','2026-01-01T05:00','2026-01-02T05:00',{restPolicy:policy(8,8)}),
 slot('A','מפקד סיור','2026-01-02T05:00','2026-01-02T13:00',{restPolicy:policy(8,8)})];
 const a=analyzeTwoDays(rows,[],[],selected).people[0];
 assert.equal(a.flags.some(f=>f.kind==='rest-deficit'),false);
 assert.equal(a.flags.some(f=>f.kind==='short-gap'),true);
});


test('one day uses the selected operational window and excludes earlier assignments',()=>{
 const rows=[slot('A','Earlier','2025-12-30T05:00','2025-12-30T09:00'),slot('A','Current','2026-01-02T21:00','2026-01-03T05:00'),slot('A','Next','2026-01-03T05:00','2026-01-03T09:00')];
 const report=analyzeSchedules(rows,[],[],selected,'one');
 assert.equal(report.durationHours,24);
 assert.deepEqual(report.dates,[selected]);
 assert.equal(report.people[0].workHours,8);
 assert.equal(report.people[0].occurrenceCount,1);
});
test('all history covers the earliest through latest actual span, including carryover but not cancelled rows',()=>{
 const rows=[slot('A','Early','2025-12-30T01:00','2025-12-30T05:00'),
 slot('A','כרמל ב׳','2026-01-02T05:00','2026-01-02T13:00'),slot('A','Late','2026-01-02T21:00','2026-01-03T09:00'),
 slot('A','Cancelled','2026-02-01T05:00','2026-02-01T09:00',{cancelled:true}),
 slot('B','Invalid','2026-01-10T05:00','2026-01-10T09:00',{plannedStartAt:'invalid'})];
 const report=analyzeSchedules(rows,[],[],selected,'all');
 assert.equal(report.firstDay,'2025-12-29');
 assert.equal(report.lastDay,'2026-01-03');
 assert.equal(report.durationHours,144);
 assert.equal(report.invalidRows,1);
 const a=report.people.find(p=>p.name==='A')!;
 assert.equal(a.workHours,16);
 assert.equal(a.effectiveRestHours,128);
 assert.equal(a.occurrenceCount,3);
 assert.deepEqual(report.dayCounts,[1,0,0,0,2,1]);
 assert.equal(a.byTask.find(t=>t.restCompatible)?.count,1);
});
test('full history reports repeated duties across each consecutive pair but not across missing days',()=>{
 const rows=['2025-12-29','2025-12-30','2026-01-01','2026-01-02'].map(d=>slot('A','Task',d+'T05:00',d+'T09:00'));
 const person=analyzeSchedules(rows,[],[],selected,'all').people[0];
 assert.equal(person.flags.filter(f=>f.kind==='repeat').length,2);
});
test('empty all-history selection has no recorded people and keeps a safe fallback period',()=>{
 const report=analyzeSchedules([],[],[],selected,'all');
 assert.equal(report.assignedPeople,0);
 assert.equal(report.averages,null);
 assert.deepEqual(report.dates,[selected]);
});
