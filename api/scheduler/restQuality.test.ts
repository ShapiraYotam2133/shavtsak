import {test} from 'node:test';
import assert from 'node:assert/strict';
import {relativeRestPenalty,restRatio,meanRestRatio,summarizeRest} from './restQuality.ts';
test('relative rest rewards larger gaps and scales with duration',()=>{
 assert.ok(relativeRestPenalty(restRatio(4,8,8))<relativeRestPenalty(restRatio(4,4,4)));
 assert.equal(restRatio(4,8,8),restRatio(8,16,16));
});
test('observed ratio requires both gaps and never counts unknown history',()=>{
 const rows=summarizeRest([
  {categoryId:'example',label:'Example',durationHours:4,beforeHours:8,afterHours:8},
  {categoryId:'example',label:'Example',durationHours:4,beforeHours:null,afterHours:12},
 ]);
 assert.equal(rows[0].ratio,4);
 assert.equal(rows[0].averageBefore,8);
 assert.equal(rows[0].averageAfter,10);
 assert.equal(rows[0].bothSamples,1);
 assert.equal(rows[0].assignments,2);
});

test('the two rest intervals are summed, not averaged, for the target ratio',()=>{
 const rows=summarizeRest([{categoryId:'a',label:'Example',durationHours:8,beforeHours:8,afterHours:8}]);
 assert.equal(rows[0].ratio,2);
 assert.equal(relativeRestPenalty(restRatio(8,8,8)),1/2);
});

test('the rest component maximizes the plan mean ratio without saturating at two',()=>{
 const a=meanRestRatio([1,9]);
 const b=meanRestRatio([3,3]);
 assert.ok(relativeRestPenalty(a)<relativeRestPenalty(b));
 assert.ok(relativeRestPenalty(6)<relativeRestPenalty(4));
 assert.ok(relativeRestPenalty(4)<relativeRestPenalty(2));
});


test('focus requires equal positive rest on both sides of a full-duration assignment',()=>{
 const common={categoryId:'example',label:'Example',beforeHours:6,afterHours:9};
 const rows=summarizeRest([
  {...common,durationHours:4,requiredBeforeHours:4,requiredAfterHours:4},
  {...common,durationHours:4,requiredBeforeHours:0,requiredAfterHours:0},
  {...common,durationHours:2,requiredBeforeHours:4,requiredAfterHours:4},
  {...common,durationHours:8,requiredBeforeHours:8,requiredAfterHours:8},
 ]);
 assert.deepEqual(rows.map(row=>row.focus),[true,false,false,true]);
 assert.equal(rows.length,4);
});

test('minimum-rest compliance measures each known side without treating unknown as passing',()=>{
 const common={categoryId:'a',label:'Example',durationHours:4,requiredBeforeHours:4,requiredAfterHours:4};
 const [row]=summarizeRest([
  {...common,beforeHours:3,afterHours:7},
  {...common,beforeHours:5,afterHours:null},
  {...common,beforeHours:null,afterHours:4},
 ]);
 assert.deepEqual([row.beforeSamples,row.beforeMeetingMinimum,row.minBefore],[2,1,3]);
 assert.deepEqual([row.afterSamples,row.afterMeetingMinimum,row.minAfter],[2,2,4]);
 assert.equal(row.bothSamples,1);
});
