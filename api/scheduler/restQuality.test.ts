import {test} from 'node:test';
import assert from 'node:assert/strict';
import {relativeRestPenalty,summarizeRest} from './restQuality.ts';
test('relative rest rewards larger gaps and scales with duration',()=>{
 assert.ok(relativeRestPenalty(4,8,8)<relativeRestPenalty(4,4,4));
 assert.equal(relativeRestPenalty(4,8,8),relativeRestPenalty(8,16,16));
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
 assert.equal(relativeRestPenalty(8,8,8),1/3);
});
