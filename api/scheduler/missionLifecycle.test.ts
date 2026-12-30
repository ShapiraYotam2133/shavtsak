import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OPEN_ENDED_DATE, scheduledDays } from '../../shared/systemTypes.tsx';
import { createOccurrence, effectiveSchedulerJobs, occurrenceSchedulerJob } from './missionOccurrence.ts';
import type { StoredJob } from './types.ts';

const base:StoredJob={_id:'example',name:'Example',jobId:'example-category',startDate:'2026-01-01',endDate:OPEN_ENDED_DATE,weekdays:[0,1,2,3,4,5,6],startHour:'08:00',endHour:'16:00',minRank:'A',maxRank:'B',minMembers:1,maxMembers:2};

test('open-ended recurrence supports explicitly requested future dates without enumerating the sentinel',()=>{
  assert.deepEqual(scheduledDays(base,'2030-02-10','2030-02-12'),['2030-02-10','2030-02-11','2030-02-12']);
  assert.ok(scheduledDays({...base,startDate:'2000-01-01'}).length<20000);
});
test('stopped definition keeps earlier dates but excludes later starts',()=>{
  const stoppedAt=new Date('2026-01-03T10:30:00');
  const stopped={...base,stoppedAt};
  assert.deepEqual(scheduledDays(stopped,'2026-01-01','2026-01-05'),['2026-01-01','2026-01-02','2026-01-03']);
  const earlierStop={...base,stoppedAt:new Date('2026-01-03T07:30:00')};
  assert.deepEqual(scheduledDays(earlierStop,'2026-01-01','2026-01-05'),['2026-01-01','2026-01-02']);
  const occurrence=createOccurrence(stopped,'2026-01-03');
  assert.equal(occurrence.plannedEndAt.getTime(),stoppedAt.getTime());
  assert.equal(occurrence.endHour,'10:30');
});
test('cancelled occurrence prevents re-opening the same template date',()=>{
  const occurrence={...createOccurrence(base,'2026-01-03'),cancelled:true};
  const template={...occurrenceSchedulerJob(occurrence),days:['2026-01-02','2026-01-03']};
  assert.deepEqual(effectiveSchedulerJobs([template],[occurrence]).flatMap(j=>j.days),['2026-01-02']);
});
