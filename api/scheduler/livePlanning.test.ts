import {test} from 'node:test';
import assert from 'node:assert/strict';
import {missingSpans,restRules,restDeficits,segmentTimeline,countsAsRest,describeAssignmentOverlap} from './livePlanning.ts';
import {makeAssignmentTimeline} from './assignmentTimeline.ts';
import {Scheduler} from './scheduler.ts';
import {Member} from './member.ts';
import type {SchedulerInput} from './types.ts';
const h=3600000;
test('overlap diagnostic reports both dated endpoints and the exact intersection of a saved segment',()=>{
  const template=makeAssignmentTimeline({missionId:'m',day:'2025-12-31',missionName:'Task A',fairnessJobId:'j',startHour:'18:00',endHour:'06:00',requireBreak:false});
  const ms=(s:string)=>new Date(s).getTime();
  const saved=segmentTimeline(template,ms('2025-12-31T22:00:00'),ms('2026-01-01T04:00:00'));
  assert.equal(describeAssignmentOverlap(saved,{start:ms('2026-01-01T01:00:00'),end:ms('2026-01-01T05:00:00')}),
    'Task A (2025-12-31 22:00 עד 2026-01-01 04:00) — טווח החפיפה: 2026-01-01 01:00 עד 2026-01-01 04:00');
  assert.equal(describeAssignmentOverlap(saved,{start:ms('2026-01-01T04:00:00'),end:ms('2026-01-01T08:00:00')}),null);
  assert.equal(describeAssignmentOverlap(saved,{start:ms('2025-12-31T18:00:00'),end:ms('2025-12-31T22:00:00')}),null);
});
test('only the uncovered part is opened after a handover',()=>{
  assert.deepEqual(missingSpans({start:9,end:18},[{start:9,end:13},{start:16,end:18}],1),[{start:13,end:16}]);
});
test('partial staffing increases concurrent seats only where needed',()=>{
  assert.deepEqual(missingSpans({start:9,end:15},[{start:9,end:12}],2),[{start:9,end:15},{start:12,end:15}]);
});
test('rest on both sides respects both neighboring policies',()=>{
  const conflicts=restDeficits({start:10*h,end:12*h},restRules({restBeforeHours:3,restAfterHours:4,restAdvisory:true}),{
    previous:{end:8*h,restAfterHours:4,restAdvisory:false},
    next:{start:14*h,restBeforeHours:1,restAdvisory:true}
  });
  assert.deepEqual(conflicts.map(c=>[c.side,c.missingHours,c.advisory]),[['before',1,true],['before',2,false],['after',2,true]]);
});
const day='2026-01-10';
const user={name:'A',rank:'חייל' as const,qualifications:[],statusTimestamp:new Date(day+'T00:00:00'),status:'miluim' as const,statusHours:0,statusTomorrow:'miluim' as const,statusTomorrowHours:0,statusDayAfterTomorrow:'miluim' as const,statusDayAfterTomorrowHours:0};
const base=makeAssignmentTimeline({missionId:'m',day,missionName:'Task',fairnessJobId:'j',startHour:'09:00',endHour:'15:00',requireBreak:false});
test('historical segment stays unchanged, scheduler only fills future uncovered span',()=>{
  const cut=new Date(day+'T12:00:00').getTime();
  const old=segmentTimeline(base,base.startAt.getTime(),cut);
  const input:SchedulerInput={now:cut,users:[user,{...user,name:'B'}],ranks:[{name:'חייל',rankId:1}],jobs:[{id:'m',name:'Task',fairnessJobId:'j',days:[day],minMembers:1,startHour:'09:00',endHour:'15:00',minRank:'חייל',maxRank:'חייל',qualifications:[],requireBreak:false,preferLastPatrol:false}],doneAssignments:[{memberId:'A',jobId:'m',day,slot:0,done:true,timeline:old}]};
  const output=Scheduler.create(input);
  assert.equal(output.length,1);assert.equal(output[0].timeline.startAt.getTime(),cut);assert.equal(output[0].timeline.endHour,'15:00');
  assert.equal(output[0].memberId,'B');assert.equal(old.endHour,'12:00');
  const next=Scheduler.create({...input,doneAssignments:[...input.doneAssignments,output[0]]});
  assert.equal(next.length,0);
});
test('two segments of one occurrence count once, hours sum, release is reversible',()=>{
  const member=new Member({...user,rank:'חייל'},1);
  const start=base.startAt.getTime(),mid=start+2*h,end=mid+h;
  member.credit('j',{start,end:mid},false,base);
  member.credit('j',{start:mid,end},false,base);
  assert.equal(member.countOf('j'),1);assert.equal(member.hoursOf('j'),3);
  member.release('j',{start:mid,end});assert.equal(member.countOf('j'),1);assert.equal(member.hoursOf('j'),2);
});

const heavy=restRules({restBeforeHours:8,restAfterHours:8,requireBreak:true});
const restDuty=restRules({restBeforeHours:0,restAfterHours:0,requireBreak:false});
test('0/0 duty satisfies its own rest eligibility on both sides without becoming unoccupied',()=>{
  const member=new Member(user,1);
  member.credit('active-before',{start:1*h,end:5*h},true,heavy);
  member.credit('active-after',{start:13*h,end:17*h},true,heavy);
  const range={start:5*h,end:13*h};
  assert.equal(countsAsRest(restDuty),true);
  assert.equal(countsAsRest(restRules({restBeforeHours:0,restAfterHours:4})),false);
  assert.equal(member.restConflicts(range,restDuty).length,0);
  member.credit('rest-duty',range,false,restDuty);
  assert.equal(member.occupies({start:6*h,end:7*h}),true);
  assert.equal(member.hoursOf('rest-duty'),8);
  assert.equal(member.countOf('rest-duty'),1);
  assert.equal(member.restConflicts({start:13*h,end:17*h},heavy).length,0);
  assert.equal(member.nearestShift({start:13*h,end:17*h}).previous?.end,5*h);
});
test('rest-compatible duty counts elapsed time, but does not erase a still unmet requirement',()=>{
  const member=new Member(user,1);
  member.credit('active',{start:1*h,end:5*h},true,heavy);
  member.credit('rest-duty',{start:5*h,end:9*h},false,restDuty);
  assert.equal(member.restConflicts({start:9*h,end:13*h},heavy).some(c=>c.missingHours===4),true);
  assert.equal(member.restConflicts({start:13*h,end:17*h},heavy).length,0);
  assert.equal(member.nearestShift({start:13*h,end:17*h}).previous?.end,5*h);
});
test('scheduler can fill rest-compatible duty immediately after an assigned active shift and count it toward subsequent rest',()=>{
  const time=(clock:string)=>new Date(day+'T'+clock).getTime();
  const previous=makeAssignmentTimeline({missionId:'active',day,missionName:'Example active',fairnessJobId:'active',startHour:'05:00',endHour:'09:00',requireBreak:true,...heavy});
  const input:SchedulerInput={now:time('09:00'),users:[user],ranks:[{name:'חייל',rankId:1}],jobs:[
    {id:'rest',name:'Example rest',fairnessJobId:'rest',days:[day],minMembers:1,startHour:'09:00',endHour:'17:00',minRank:'חייל',maxRank:'חייל',qualifications:[],requireBreak:false,preferLastPatrol:false,...restDuty},
    {id:'next',name:'Example active next',fairnessJobId:'next',days:[day],minMembers:1,startHour:'17:00',endHour:'21:00',minRank:'חייל',maxRank:'חייל',qualifications:[],requireBreak:true,preferLastPatrol:false,...heavy},
  ],doneAssignments:[{memberId:'A',jobId:'active',day,slot:0,done:true,timeline:previous}]};
  const output=Scheduler.plan(input);
  assert.equal(output.report.filled,2);
  assert.equal(output.report.required,2);
  assert.equal(output.assignments.every(a=>a.memberId==='A'),true);
  const next=output.report.restByCategory.find(r=>r.categoryId==='next');
  assert.equal(next?.averageBefore,8);
  assert.equal(next?.beforeMeetingMinimum,1);
});

