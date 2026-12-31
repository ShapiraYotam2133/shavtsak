import {test} from 'node:test';
import assert from 'node:assert/strict';
import {activePlanWindow,withinPlanWindow,plannedAssignmentFlags,validHistoricalOccurrenceRange,defaultImportMode,inferFuturePlanDay,isPreparedRosterWarning,allowImportedOverlap} from '../../shared/plannedImportRules.ts';
import {Scheduler} from './scheduler.ts';
import {makeAssignmentTimeline} from './assignmentTimeline.ts';
import type {SchedulerInput,SchedulerJob} from './types.ts';

const day='2026-12-31',next='2027-01-01';
const time=(date:string,clock:string)=>new Date(date+'T'+clock+':00').getTime();

test('active operational day accepts next-calendar-date shifts, including year rollover',()=>{
  const bounds=activePlanWindow(day,time(day,'12:00'));
  assert.ok(bounds);
  assert.equal(withinPlanWindow(bounds,time(next,'01:00'),time(next,'05:00')),true);
  assert.equal(withinPlanWindow(bounds,time(day,'17:00'),time(next,'17:00')),true);
  assert.equal(withinPlanWindow(bounds,time(next,'05:00'),time(next,'09:00')),false);
  assert.equal(activePlanWindow(day,time(next,'05:00')),null);
  assert.ok(activePlanWindow(day,time(next,'04:59')));
  assert.equal(withinPlanWindow(bounds,time(day,'10:00'),time(day,'09:00')),false);
});
test('planned rows are locked without any actual attendance fields',()=>{
  assert.deepEqual(plannedAssignmentFlags(),{locked:true,done:false});
});
test('historical occurrence can have different clocks but is completed, dated and no longer than a day',()=>{
  const start=time(day,'17:00'),end=time(next,'17:00');
  assert.equal(validHistoricalOccurrenceRange(day,start,end,end),true);
  assert.equal(validHistoricalOccurrenceRange(day,start,end,end-1),false);
  assert.equal(validHistoricalOccurrenceRange(next,start,end,end),false);
  assert.equal(validHistoricalOccurrenceRange(day,start,end+3600000,end+3600000),false);
});
test('the next day scheduler preserves imported planned coverage and honors its overlap and rest',()=>{
  const user={name:'A',rank:'חייל',qualifications:[],statusTimestamp:new Date(day+'T12:00:00'),status:'miluim' as const,statusHours:0,statusTomorrow:'miluim' as const,statusTomorrowHours:0,statusDayAfterTomorrow:'miluim' as const,statusDayAfterTomorrowHours:0};
  const oldJob:SchedulerJob={id:'existing',name:'Example existing',fairnessJobId:'existing',days:[day],minMembers:1,startHour:'21:00',endHour:'07:00',minRank:'חייל',maxRank:'חייל',qualifications:[],requireBreak:false,restBeforeHours:0,restAfterHours:3,restAdvisory:false,preferLastPatrol:false};
  const nextJob:SchedulerJob={...oldJob,id:'next',name:'Example next',fairnessJobId:'next',days:[next],startHour:'08:00',endHour:'10:00',restAfterHours:0};
  const timeline=makeAssignmentTimeline({missionId:oldJob.id,day,missionName:oldJob.name,fairnessJobId:oldJob.fairnessJobId,startHour:oldJob.startHour,endHour:oldJob.endHour,requireBreak:false,restAfterHours:3,restBeforeHours:0,restAdvisory:false});
  const input:SchedulerInput={now:time(day,'12:00'),planningWindow:activePlanWindow(next,time(day,'12:00'))!,users:[user,{...user,name:'B'}],jobs:[oldJob,nextJob],ranks:[{name:'חייל',rankId:1}],doneAssignments:[{memberId:'A',jobId:oldJob.id,day,slot:0,timeline,...plannedAssignmentFlags()}]};
  const result=Scheduler.plan(input);
  assert.equal(result.assignments.length,1);
  assert.equal(result.assignments[0].jobId,'next');
  assert.equal(result.assignments[0].memberId,'B');
  assert.equal(input.doneAssignments[0].done,false);
});

test('today, overnight and future default to planned import; ended days stay historical',()=>{
  assert.equal(defaultImportMode(day,time(day,'06:00')),'planned');
  assert.equal(defaultImportMode(day,time(next,'04:00')),'planned');
  assert.equal(defaultImportMode(day,time(next,'05:00')),'history');
  assert.equal(defaultImportMode(next,time(day,'06:00')),'planned');
});
test('a loaded roster with future work automatically becomes a single operational-day plan',()=>{
  const roster=[{start:time(day,'05:00'),end:time(day,'09:00')},{start:time(day,'09:00'),end:time(day,'13:00')},{start:time(next,'01:00'),end:time(next,'05:00')}];
  assert.equal(inferFuturePlanDay(day,roster,time(day,'06:00')),day);
  assert.equal(inferFuturePlanDay('2026-12-30',roster,time(day,'06:00')),day);
  assert.equal(inferFuturePlanDay(day,roster,time(next,'06:00')),undefined);
  assert.equal(inferFuturePlanDay(day,[...roster,{start:time(next,'09:00'),end:time(next,'13:00')}],time(day,'06:00')),undefined);
});
test('prepared roster rule conflicts are warnings but structural conflicts stay fatal',()=>{
  for(const code of ['not_eligible','rest_required','rest_advisory'])assert.equal(isPreparedRosterWarning(code),true);
  for(const code of ['overlap','mission_full','mission_day','bad_time','user_missing','history_protected'])assert.equal(isPreparedRosterWarning(code),false);
});

test('overlap override is opt-in and never applies to manual split',()=>{
  assert.equal(allowImportedOverlap(false,false),false);
  assert.equal(allowImportedOverlap(true,false),true);
  assert.equal(allowImportedOverlap(true,true),false);
});
test('locked one-time assignment and an external helper both cover seats; a helper is never a candidate',()=>{
  const user={name:'A',rank:'חייל',qualifications:[],statusTimestamp:new Date(day+'T12:00:00'),status:'miluim' as const,statusHours:0,statusTomorrow:'miluim' as const,statusTomorrowHours:0,statusDayAfterTomorrow:'miluim' as const,statusDayAfterTomorrowHours:0};
  const job:SchedulerJob={id:'once',name:'Example appointment',fairnessJobId:'once',days:[next],minMembers:3,startHour:'08:00',endHour:'10:00',minRank:'חייל',maxRank:'חייל',qualifications:[],requireBreak:false,restBeforeHours:0,restAfterHours:0,restAdvisory:false,preferLastPatrol:false};
  const other:SchedulerJob={...job,id:'other',name:'Other work',fairnessJobId:'other',minMembers:1};
  const timeline=makeAssignmentTimeline({missionId:job.id,day:next,missionName:job.name,fairnessJobId:job.fairnessJobId,startHour:job.startHour,endHour:job.endHour,requireBreak:false,restAfterHours:0,restBeforeHours:0,restAdvisory:false});
  const input:SchedulerInput={now:time(day,'12:00'),planningWindow:activePlanWindow(next,time(day,'12:00'))!,users:['A','B','C'].map(name=>({...user,name})),jobs:[job,other],ranks:[{name:'חייל',rankId:1}],doneAssignments:['A','External helper'].map((memberId,slot)=>({memberId,slot,jobId:job.id,day:next,timeline,...plannedAssignmentFlags()}))};
  const result=Scheduler.plan(input).assignments;
  assert.equal(result.length,2);
  assert.equal(result.filter(a=>a.jobId===job.id).length,1);
  assert.deepEqual(result.map(a=>a.memberId).sort(),['B','C']);
});

test('import service previews and persists reviewed overlap, but ordinary import blocks it',async(t)=>{
  const {default:mongoose}=await import('mongoose');
  const {Missions}=await import('../db/missions.ts');
  const {MissionOccurrences}=await import('../db/missionOccurrences.ts');
  const {Assignments}=await import('../db/assignments.ts');
  const {Users}=await import('../db/users.ts');
  const {MilitaryRanks}=await import('../db/militaryRanks.ts');
  const {importCompletedAssignments}=await import('./liveOperations.ts');
  t.mock.method(Date,'now',()=>time(day,'12:00'));
  t.mock.method(mongoose,'startSession',async()=>({withTransaction:async(fn:()=>Promise<unknown>)=>fn(),endSession:async()=>{}}));
  const ids=['000000000000000000000001','000000000000000000000002'];
  const jobs=ids.map((_id,i)=>({_id,name:'Example '+i,jobId:_id,startDate:next,endDate:next,weekdays:[new Date(next+'T12:00').getDay()],minMembers:1,maxMembers:1,startHour:'08:00',endHour:'10:00',minRank:'חייל',maxRank:'חייל',qualifications:[],requireBreak:false,restBeforeHours:0,restAfterHours:0}));
  const query=(rows:unknown[])=>({session:()=>({lean:async()=>structuredClone(rows)})});
  t.mock.method(Missions,'find',()=>query(jobs));
  t.mock.method(MissionOccurrences,'find',()=>query([]));
  t.mock.method(Assignments,'find',()=>query([]));
  t.mock.method(Users,'find',()=>query([{name:'A',rank:'חייל',qualifications:[],status_timestamp:new Date(day+'T12:00'),status:'miluim',status_tomorrow:'miluim',status_day_after_tomorrow:'miluim'}]));
  t.mock.method(MilitaryRanks,'find',()=>query([{name:'חייל',rank_id:1}]));
  t.mock.method(MissionOccurrences,'insertMany',async()=>[]);
  let saved:unknown[]=[];
  t.mock.method(Assignments,'insertMany',async(rows:unknown[])=>{saved=rows;return [];});
  const rows=ids.map(missionId=>({missionId,day:next,memberId:'A',startAt:new Date(next+'T08:00').toISOString(),endAt:new Date(next+'T10:00').toISOString()}));
  const blocked=await importCompletedAssignments(rows,true,false,next,'',false,false);
  assert.equal(blocked.saved,false);
  assert.ok(blocked.rows.some(r=>r.action==='error'));
  assert.equal(saved.length,0);
  const preview=await importCompletedAssignments(rows,false,false,next,'Reviewed overlap',false,true);
  assert.equal(preview.saved,false);
  assert.ok(preview.rows.every(r=>r.action!=='error'&&r.warning?.includes('חפיפה')));
  assert.equal(saved.length,0);
  const applied=await importCompletedAssignments(rows,true,false,next,'Reviewed overlap',false,true);
  assert.equal(applied.saved,true);
  assert.equal(saved.length,2);
  assert.ok(saved.every(r=>{const row=r as {locked:boolean;overrideReason:string;actualStartAt?:Date};return row.locked&&row.overrideReason.includes('Reviewed overlap')&&!row.actualStartAt;}));
});
