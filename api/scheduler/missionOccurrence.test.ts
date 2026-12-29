import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOccurrence, effectiveSchedulerJobs, resolveStoredJob, occurrenceSchedulerJob, schedulerJobForDay } from './missionOccurrence.ts';
const template = { _id:'m', name:'Example', jobId:'j', days:['2026-01-10','2026-01-11'],
  startHour:'09:00', endHour:'13:00', minMembers:1, maxMembers:2, minRank:'a', maxRank:'b',
  qualifications:['q'], requireBreak:true, preferLastPatrol:false };
test('one occurrence is independent of recurrence edits', () => {
  const occurrence = createOccurrence(template, '2026-01-10');
  const edited = {...template, startHour:'10:00', minMembers:2, qualifications:['other']};
  const first = resolveStoredJob([edited],[occurrence],'m','2026-01-10');
  const second = resolveStoredJob([edited],[occurrence],'m','2026-01-11');
  assert.equal(first?.startHour,'09:00');
  assert.equal(first?.minMembers,1);
  assert.deepEqual(first?.qualifications,['q']);
  assert.equal(second?.startHour,'10:00');
});
test('scheduler receives exactly one plan per date', () => {
  const occurrence = createOccurrence(template, '2026-01-10');
  const edited = {...occurrenceSchedulerJob(occurrence), days:template.days, startHour:'10:00'};
  const jobs = effectiveSchedulerJobs([edited],[occurrence]);
  assert.equal(jobs.flatMap(j => j.days).length,2);
  assert.equal(schedulerJobForDay(jobs,'m','2026-01-10')?.startHour,'09:00');
  assert.equal(schedulerJobForDay(jobs,'m','2026-01-11')?.startHour,'10:00');
});
test('occurrence remains available after template date removed', () => {
  const occurrence = createOccurrence(template,'2026-01-10');
  const edited = {...occurrenceSchedulerJob(occurrence),days:['2026-01-11']};
  assert.equal(schedulerJobForDay(effectiveSchedulerJobs([edited],[occurrence]),'m','2026-01-10')?.startHour,'09:00');
});
test('deterministic identity and independent qualifications', () => {
  const first = createOccurrence(template,'2026-01-10');
  const second = createOccurrence(template,'2026-01-10');
  first.qualifications.push('new');
  assert.equal(first._id,second._id);
  assert.deepEqual(second.qualifications,['q']);
  assert.notEqual(first._id,createOccurrence(template,'2026-01-11')._id);
});
test('invalid ranges and staffing are rejected', () => {
  assert.throws(()=>createOccurrence({...template,minMembers:3,maxMembers:2},'2026-01-10'));
  assert.throws(()=>createOccurrence(template,'2026-02-30'));
});
