import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historicalDateAllowed, workState, confirmationAction, importMissionsOnDay } from '../../shared/historyImportRules.ts';
import {Mission} from '../db/missions.ts';
import {oneOffMissionTiming} from '../../shared/oneOffMission.ts';
const job={startDate:'2026-12-28',endDate:'2027-02-28',weekdays:[0,1,2,3,4,5,6],startHour:'08:00'};
const today='2026-12-30';
test('historical template reuse is explicit and leaves the original definition unchanged',()=>{
  assert.equal(historicalDateAllowed(job,'2026-12-14',today,false),false);
  assert.equal(historicalDateAllowed(job,'2026-12-14',today,true),true);
  assert.equal(job.startDate,'2026-12-28');
  assert.equal(historicalDateAllowed(job,'2026-12-30',today,false),true);
  assert.equal(historicalDateAllowed(job,'2026-12-31',today,true),false);
  assert.equal(historicalDateAllowed({...job,weekdays:[2]},'2026-12-14',today,true),false);
  assert.equal(historicalDateAllowed({...job,stoppedAt:'2026-12-29T00:00:00'},today,today,true),false);
  assert.equal(historicalDateAllowed({...job,cancelled:true},'2026-12-14',today,true),false);
});
test('future work cannot be confirmed and an ongoing shift does not count as complete',()=>{
  assert.equal(workState(1,3,5),'completed');
  assert.equal(workState(1,5,5),'completed');
  assert.equal(workState(1,9,5),'in_progress');
  assert.equal(workState(6,9,5),null);
  assert.equal(workState(9,6,5),null);
  assert.equal(workState(NaN,6,5),null);
});
test('duplicate imports and later completion of an active record are distinct',()=>{
  const start=1000,end=2000,active={actualStartAt:new Date(start)};
  assert.equal(confirmationAction({},start,end,'in_progress'),'confirm');
  assert.equal(confirmationAction(active,start,end,'in_progress'),'duplicate');
  assert.equal(confirmationAction(active,start,end,'completed'),'confirm');
  assert.equal(confirmationAction({...active,actualEndAt:new Date(end)},start,end,'completed'),'duplicate');
  assert.equal(confirmationAction({...active,actualEndAt:new Date(end)},start,end+10,'completed'),'conflict');
  assert.equal(confirmationAction(active,start+10,end,'completed'),'conflict');
});

test('a stored occurrence supersedes recurring templates including cancelled occurrences',()=>{
  const template={...job,id:'id',name:'Example',jobId:'category',weekdays:[0,1,2,3,4,5,6] as import('../../shared/systemTypes.tsx').Weekday[],minMembers:1,maxMembers:1,endHour:'12:00',minRank:'a',maxRank:'a',qualifications:[],requireBreak:false,preferLastPatrol:false};
  const day='2026-12-14';
  const snapshot={...template,id:'id|'+day,missionId:'id',day,fairnessJobId:'category',plannedStartAt:day+'T08:00:00+02:00',plannedEndAt:day+'T11:00:00+02:00'};
  const rows=importMissionsOnDay([template],[snapshot],day,today,true);
  assert.equal(rows.length,1);
  assert.equal(rows[0].plannedEndAt,snapshot.plannedEndAt);
  assert.equal(importMissionsOnDay([template],[{...snapshot,cancelled:true}],day,today,true).length,0);
});

test('planned catalog permits next calendar day but not historical template reuse',()=>{
  const template={...job,id:'id',name:'Example',jobId:'category',weekdays:[0,1,2,3,4,5,6] as import('../../shared/systemTypes.tsx').Weekday[],minMembers:1,maxMembers:1,endHour:'12:00',minRank:'a',maxRank:'a',qualifications:[],requireBreak:false,preferLastPatrol:false};
  assert.equal(importMissionsOnDay([template],[],'2026-12-31',today,false,true).length,1);
  assert.equal(importMissionsOnDay([template],[],'2026-12-31',today,false,false).length,0);
  assert.equal(importMissionsOnDay([template],[],'2026-12-14',today,true,true).length,0);
});


test('one-off definition stays on its own day, even with earlier template reuse enabled',()=>{
  const oneOff={...job,oneOff:true,endDate:job.startDate,weekdays:[1]};
  assert.equal(historicalDateAllowed(oneOff,'2026-12-28',today,true),true);
  assert.equal(historicalDateAllowed(oneOff,'2026-12-21',today,true),false);
  assert.equal(historicalDateAllowed(oneOff,'2026-12-29',today,true),false);
});
test('one-off definition retains exact minute clocks and overnight dates',()=>{
  assert.deepEqual(oneOffMissionTiming('2025-12-31T21:17','2026-01-01T01:42'),{
    startDate:'2025-12-31',endDate:'2025-12-31',weekdays:[3],startHour:'21:17',endHour:'01:42'
  });
  assert.ok(oneOffMissionTiming('2025-12-31T21:17','2026-01-01T21:17'));
  assert.equal(oneOffMissionTiming('2025-12-31T21:17','2026-01-01T23:00'),null);
  assert.equal(oneOffMissionTiming('2025-12-31T21:17','2025-12-31T21:17'),null);
  assert.equal(oneOffMissionTiming('2025-02-29T10:00','2025-03-01T11:00'),null);
});

test('one-off mission model persists the flag and permits precise historical minutes only for one day',()=>{
  const input={name:'Example',jobId:'category',startDate:'2025-12-31',endDate:'2025-12-31',weekdays:[3],
    startHour:'21:17',endHour:'01:42',minMembers:2,maxMembers:2,minRank:'a',maxRank:'a',qualifications:[],requireBreak:false};
  const mission=new Mission({...input,oneOff:true});
  assert.equal(mission.toDocument().oneOff,true);
  assert.equal(mission.toJSON().oneOff,true);
  assert.equal(mission.toDocument().minMembers,2);
  assert.throws(()=>new Mission(input));
  assert.throws(()=>new Mission({...input,oneOff:true,endDate:'2026-01-01'}));
  assert.throws(()=>new Mission({...input,oneOff:true,weekdays:[4]}));
});
