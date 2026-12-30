import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boundedSearch} from './boundedSearch.ts';
import {Scheduler} from './scheduler.ts';
import type {SchedulerInput} from './types.ts';

test('search can rearrange multiple mutable placements to cover an otherwise empty opening',()=>{
  const allowed:Record<string,string[]>={a:['1','2'],b:['2','3'],c:['1']};
  const active=new Map<string,string>();
  const result=boundedSearch({
    items:['a','b','c'],incumbent:new Map([['a','1'],['b','2']]),
    candidates:item=>allowed[item].filter(c=>![...active.values()].includes(c)),
    place:(item,c)=>{assert.ok(![...active.values()].includes(c));active.set(item,c)},
    release:item=>{active.delete(item)},score:()=>0,budgetMs:1000,nodeLimit:100,
  });
  assert.equal(result.placements.size,3);
  assert.equal(result.complete,true);
  assert.equal(active.size,0);
});

test('budget exhaustion preserves incumbent and does not claim exhaustive search',()=>{
  const active=new Map<string,string>();
  const result=boundedSearch({
    items:['a','b'],incumbent:new Map([['a','1']]),
    candidates:()=>['1'],place:(item,c)=>{active.set(item,c)},release:item=>{active.delete(item)},
    score:()=>0,budgetMs:1000,nodeLimit:0,
  });
  assert.deepEqual([...result.placements],[['a','1']]);
  assert.equal(result.complete,false);
  assert.equal(active.size,0);
});

test('weighted quality breaks ties only after coverage',()=>{
  const active=new Map<string,string>();
  const result=boundedSearch({
    items:['a'],incumbent:new Map([['a','1']]),
    candidates:()=>['1','2'],place:(item,c)=>{active.set(item,c)},release:item=>{active.delete(item)},
    score:()=>active.get('a')==='1'?1:0,budgetMs:1000,nodeLimit:100,
  });
  assert.equal(result.placements.get('a'),'2');
});

const day='2026-03-10';
const input:SchedulerInput={
  now:new Date(day+'T08:00:00').getTime(), ranks:[{name:'חייל',rankId:1}],
  users:[{name:'Example',rank:'חייל',qualifications:[],statusTimestamp:new Date(day+'T08:00:00'),
    status:'miluim',statusHours:0,statusTomorrow:'go',statusTomorrowHours:6,statusDayAfterTomorrow:'home',statusDayAfterTomorrowHours:0}],
  jobs:[{id:'example',name:'Example task',fairnessJobId:'category',days:[day],minMembers:1,
    startHour:'22:00',endHour:'02:00',minRank:'חייל',maxRank:'חייל',qualifications:[],requireBreak:false,preferLastPatrol:false}],
  doneAssignments:[],
};

test('an early departure preference is not automatically overridden, and its reason appears in the summary',()=>{
  const plan=Scheduler.plan(input);
  assert.equal(plan.assignments.length,0);
  assert.equal(plan.report.required,1);
  assert.equal(plan.report.unfilled[0].reason,'rest');
  assert.equal(plan.report.unfilled[0].candidates[0].earlyDeparture,true);
  assert.equal(plan.report.exhaustive,true);
});

test('later departure does not add a restriction beyond attendance and existing rest rules',()=>{
  const plan=Scheduler.plan({...input,users:[{...input.users[0],statusTomorrowHours:13}]});
  assert.equal(plan.assignments.length,1);
  assert.equal(plan.report.unfilled.length,0);
});
