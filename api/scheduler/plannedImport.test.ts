import {test} from 'node:test';
import assert from 'node:assert/strict';
import {activePlanWindow,withinPlanWindow,plannedAssignmentFlags,validHistoricalOccurrenceRange,defaultImportMode,inferFuturePlanDay,isPreparedRosterWarning} from '../../shared/plannedImportRules.ts';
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
