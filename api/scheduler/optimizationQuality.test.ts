import {test} from 'node:test';
import assert from 'node:assert/strict';
import {balancedRestPenalty,countPenalty,excessCountGap,priorityCategory,priorityPressure,qualityWeights,mandatoryDutyRest} from './optimizationQuality.ts';
import {boundedSearch} from './boundedSearch.ts';
import {Member} from './member.ts';
import {Scheduler} from './scheduler.ts';
import type {SchedulerInput} from './types.ts';

test('historical one-third target permits 7 versus 10 but penalizes 3 versus 10, and small integer counts',()=>{
  assert.equal(excessCountGap([7,10]),0);
  assert.ok(excessCountGap([3,10])>0);
  assert.equal(excessCountGap([0,1]),0);
  assert.ok(countPenalty([3,10])>countPenalty([6,7]));
  assert.ok(balancedRestPenalty([1,9])>balancedRestPenalty([3,3]));
});
test('priority categories separate night from day, leadership from other roles',()=>{
  assert.equal(priorityCategory('סיור - בוקר','05:00'),undefined);
  assert.equal(priorityCategory('סיור - לילה','21:00'),'night-patrol:member');
  assert.equal(priorityCategory('מפקדת סיור','21:00'),'night-patrol:lead');
  assert.equal(priorityCategory('ש.ג','01:00'),'night-watch:member');
  assert.equal(priorityCategory('תפוז','21:00'),'night-watch:member');
  assert.equal(priorityCategory("כרמל א'",'17:00'),'long-standby:member');
  assert.equal(priorityCategory('כרמל ב׳','21:00'),undefined);
});
const day='2026-03-10';
const user=(name:string)=>({name,rank:'חייל' as const,qualifications:[],statusTimestamp:new Date(day+'T05:00:00'),status:'miluim' as const,statusHours:0,statusTomorrow:'miluim' as const,statusTomorrowHours:0,statusDayAfterTomorrow:'home' as const,statusDayAfterTomorrowHours:0});
test('priority counts deduplicate split occurrences and reverse when tentative moves are undone; standby is not effective work',()=>{
  const m=new Member(user('Example'),1),h=3600000;
  const settings={missionName:'סיור - לילה',startHour:'21:00',occurrenceKey:'night1'};
  m.credit('patrol',{start:0,end:4*h},true,settings);
  m.credit('patrol',{start:4*h,end:8*h},true,settings);
  m.credit('standby',{start:8*h,end:16*h},false,{missionName:'כרמל ב׳',startHour:'05:00',occurrenceKey:'b'});
  assert.equal(m.priorityCountOf('night-patrol:member'),1);
  assert.equal(m.workHours(),8);
  m.release('patrol',{start:0,end:4*h});
  assert.equal(m.priorityCountOf('night-patrol:member'),1);
  m.release('patrol',{start:4*h,end:8*h});
  assert.equal(m.priorityCountOf('night-patrol:member'),0);
  assert.equal(m.workHours(),0);
});
test('local search can exchange fully occupied seats and leaves state clean',()=>{
  const active=new Map<string,string>();
  const result=boundedSearch({
    items:['a','b'],incumbent:new Map([['a','first'],['b','second']]),
    candidates:()=>['first','second'].filter(c=>![...active.values()].includes(c)),
    place:(item,c)=>{assert.ok(![...active.values()].includes(c));active.set(item,c);},
    release:item=>{active.delete(item);},
    score:()=>active.get('a')==='second'?0:1,
    budgetMs:1000,localBudgetMs:500,nodeLimit:100,
  });
  assert.deepEqual([...result.placements],[['a','second'],['b','first']]);
  assert.equal(active.size,0);
});
test('scheduler prefers a less-used peer for a full night opening with equal planning rest',()=>{
  const job={id:'night',name:'סיור - לילה',fairnessJobId:'patrol',days:[day],minMembers:1,startHour:'21:00',endHour:'05:00',minRank:'חייל',maxRank:'חייל',qualifications:[],requireBreak:true,restBeforeHours:8,restAfterHours:8,preferLastPatrol:false};
  const input:SchedulerInput={now:new Date(day+'T05:00:00').getTime(),ranks:[{name:'חייל',rankId:1}],users:[user('A'),user('B')],jobs:[job],doneAssignments:[]};
  for(const [memberId,count] of [['A',10],['B',3]] as const)for(let i=0;i<count;i++){
    const historyDay='2026-02-'+String(i+1).padStart(2,'0');
    input.doneAssignments.push({memberId,jobId:'night',day:historyDay,slot:0,done:true,timeline:{
      occurrenceKey:'night|'+historyDay,missionName:job.name,fairnessJobId:job.fairnessJobId,startHour:'21:00',endHour:'05:00',startAt:new Date(historyDay+'T21:00'),endAt:new Date('2026-02-'+String(i+2).padStart(2,'0')+'T05:00'),requireBreak:true,restBeforeHours:8,restAfterHours:8,
    }});
  }
  const result=Scheduler.plan(input);
  assert.equal(result.assignments.length,1);
  assert.equal(result.assignments[0].memberId,'B');
  const only=Scheduler.plan({...input,users:[user('A')]});
  assert.equal(only.assignments.length,1);
  assert.equal(only.assignments[0].memberId,'A');
});

test('effective rest prioritizes longer recovery since active work without treating standby as work',()=>{
  const a=new Member(user('A'),1),b=new Member(user('B'),1),h=3600000;
  a.credit('ordinary',{start:0,end:4*h},false,{missionName:'מטבח',startHour:'00:00'});
  a.credit('standby',{start:4*h,end:12*h},false,{missionName:'כרמל ב׳',startHour:'05:00'});
  b.credit('ordinary',{start:8*h,end:12*h},false,{missionName:'מטבח',startHour:'08:00'});
  const now={start:12*h,end:16*h};
  assert.equal(a.nearestShift(now,true).previous?.end,4*h);
  assert.equal(b.nearestShift(now,true).previous?.end,12*h);
  assert.ok(a.restDistance(now)<b.restDistance(now));
  // The policy-specific hard constraint calculation remains separate.
  assert.equal(b.nearestShift(now).previous?.end,12*h);
});

test('adaptive weights prioritize a 4 versus 2 gap but leave recovery as a positive objective',()=>{
 const fair=qualityWeights(priorityPressure([4,4]));
 const skew=qualityWeights(priorityPressure([4,2]));
 assert.equal(fair.rest,.5);
 assert.ok(skew.count>skew.rest);
 assert.ok(skew.rest>0);
 assert.ok(Math.abs(skew.rest+skew.hours+skew.count-1)<1e-9);
});
test('named duties have mandatory minima and only named effective rest can occupy a recovery window',()=>{
 const rules={restBeforeHours:0,restAfterHours:0,restAdvisory:true},h=3600000;
 assert.deepEqual(mandatoryDutyRest('סיור',rules),{restBeforeHours:8,restAfterHours:8,restAdvisory:false});
 assert.deepEqual(mandatoryDutyRest('ש.ג',rules),{restBeforeHours:4,restAfterHours:4,restAdvisory:false});
 assert.equal(mandatoryDutyRest('כרמל א׳',rules).restAfterHours,4);
 const m=new Member(user('A'),1);
 m.credit('patrol',{start:0,end:8*h},false,{missionName:'סיור',startHour:'05:00'});
 assert.ok(m.restConflicts({start:8*h,end:12*h},rules,'מטבח').length);
 assert.equal(m.restConflicts({start:8*h,end:12*h},rules,'כרמל ב׳').length,0);
 m.credit('standby',{start:8*h,end:16*h},false,{missionName:'כרמל ב׳',startHour:'13:00'});
 assert.equal(m.restConflicts({start:16*h,end:24*h},mandatoryDutyRest('סיור',rules),'סיור').length,0);
 assert.ok(m.restConflicts({start:15*h,end:23*h},mandatoryDutyRest('סיור',rules),'סיור').length);
});

test('the adaptive objective can choose the less-used person with minimum rest, but never with insufficient rest',()=>{
 const job={id:'night',name:'סיור - לילה',fairnessJobId:'night',days:[day],minMembers:1,startHour:'21:00',endHour:'05:00',minRank:'חייל',maxRank:'חייל',qualifications:[],requireBreak:true,restBeforeHours:8,restAfterHours:8,preferLastPatrol:false};
 const input:SchedulerInput={now:new Date(day+'T05:00:00').getTime(),ranks:[{name:'חייל',rankId:1}],users:[user('A'),user('B')],jobs:[job],doneAssignments:[]};
 for(const [memberId,count] of [['A',4],['B',2]] as const)for(let i=0;i<count;i++){
  const d='2026-02-'+String(i+1).padStart(2,'0');
  input.doneAssignments.push({memberId,jobId:'night',day:d,slot:0,done:true,timeline:{occurrenceKey:'night|'+d,missionName:job.name,fairnessJobId:'night',startHour:'21:00',endHour:'05:00',startAt:new Date(d+'T21:00'),endAt:new Date('2026-02-'+String(i+2).padStart(2,'0')+'T05:00'),requireBreak:true,restBeforeHours:8,restAfterHours:8}});
 }
 for(const [memberId,startHour,endHour] of [['A','01:00','05:00'],['B','09:00','13:00']] as const){
  input.doneAssignments.push({memberId,jobId:'earlier',day,slot:0,done:true,timeline:{occurrenceKey:'earlier|'+day,missionName:'מטבח',fairnessJobId:'earlier',startHour,endHour,startAt:new Date(day+'T'+startHour),endAt:new Date(day+'T'+endHour),requireBreak:false,restBeforeHours:0,restAfterHours:0}});
 }
 const adaptive=Scheduler.plan(input);
 assert.equal(adaptive.assignments[0]?.memberId,'B');
 assert.ok(adaptive.report.optimizationWeights.count>adaptive.report.optimizationWeights.rest);
 const previous=input.doneAssignments.at(-1)!.timeline!;
 previous.endAt=new Date(day+'T14:00');previous.endHour='14:00';
 assert.equal(Scheduler.plan(input).assignments[0]?.memberId,'A');
});
