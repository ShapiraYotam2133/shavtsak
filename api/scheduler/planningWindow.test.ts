import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planningDayWindow, openingWindow} from '../../shared/planningWindow.ts';
import {Scheduler} from './scheduler.ts';
import type {SchedulerInput, SchedulerJob} from './types.ts';

const day='2026-12-31', next='2027-01-01', previous='2026-12-30';
const window=planningDayWindow(day)!;
const time=(date:string,clock:string)=>new Date(date+'T'+clock+':00').getTime();

test('planning day crosses the year boundary at 05:00',()=>{
  assert.deepEqual(window,{start:time(day,'05:00'),end:time(next,'05:00')});
  assert.equal(planningDayWindow('2026-02-30'),null);
  assert.equal(openingWindow({start:time(next,'05:00'),end:time(next,'09:00')},window,time(previous,'12:00')),null);
  assert.deepEqual(openingWindow({start:time(day,'13:00'),end:time(next,'13:00')},window,time(previous,'12:00')),
    {start:time(day,'13:00'),end:time(next,'13:00')});
});

const user={name:'A',rank:'חייל',qualifications:[],statusTimestamp:new Date(previous+'T12:00:00'),status:'miluim' as const,statusHours:0,
  statusTomorrow:'miluim' as const,statusTomorrowHours:0,statusDayAfterTomorrow:'go' as const,statusDayAfterTomorrowHours:6};
const job:SchedulerJob={id:'long',name:'Long task',fairnessJobId:'long',days:[previous,day,next],minMembers:1,startHour:'13:00',endHour:'13:00',
  minRank:'חייל',maxRank:'חייל',qualifications:[],requireBreak:false,restBeforeHours:0,restAfterHours:0,preferLastPatrol:false};
const input:SchedulerInput={now:time(previous,'12:00'),planningWindow:window,users:[user],jobs:[job],ranks:[{name:'חייל',rankId:1}],doneAssignments:[]};

test('full overnight attendance is required even beyond the displayed window',()=>{
  const result=Scheduler.plan({...input,jobs:[{...job,days:[day,next]}]});
  assert.equal(result.report.required,1);
  assert.equal(result.assignments.length,0);
  assert.equal(result.report.unfilled[0].reason,'presence');
  const result2=Scheduler.plan({...input,jobs:[{...job,days:[day,next]}],users:[{...user,statusDayAfterTomorrow:'miluim'}]});
  assert.equal(result2.assignments.length,1);
  assert.equal(result2.assignments[0].timeline.endAt.getTime(),time(next,'13:00'));
});
test('existing coverage is preserved and no new opening starts beyond the daily window',()=>{
  const long={...job,days:[day,next]};
  const existing=Scheduler.plan({...input,jobs:[long],users:[{...user,statusDayAfterTomorrow:'miluim'}]}).assignments;
  const result=Scheduler.plan({...input,jobs:[long],doneAssignments:existing});
  assert.equal(result.report.required,0);
  assert.equal(result.assignments.length,0);
});
test('a next-calendar-date shift before 05:00 is included, but later shifts are excluded',()=>{
  const nextTask={...job,days:[next],startHour:'01:00',endHour:'05:00'};
  const excluded={...job,id:'later',fairnessJobId:'later',days:[next],startHour:'05:00',endHour:'09:00'};
  const result=Scheduler.plan({...input,jobs:[nextTask,excluded],users:[{...user,statusDayAfterTomorrow:'miluim'}]});
  assert.equal(result.report.required,1);
  assert.equal(result.assignments.length,1);
  assert.equal(result.assignments[0].day,next);
});
