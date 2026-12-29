import {test} from 'node:test';
import assert from 'node:assert/strict';
import {missingSpans,restRules,restDeficits,segmentTimeline} from './livePlanning.ts';
import {makeAssignmentTimeline} from './assignmentTimeline.ts';
import {Scheduler} from './scheduler.ts';
import {Member} from './member.ts';
import type {SchedulerInput} from './types.ts';
const h=3600000;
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
const user={name:'A',rank:'חייל',qualifications:[],statusTimestamp:new Date(day+'T00:00:00'),status:'miluim' as const,statusHours:0,statusTomorrow:'miluim' as const,statusTomorrowHours:0,statusDayAfterTomorrow:'miluim' as const,statusDayAfterTomorrowHours:0};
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
