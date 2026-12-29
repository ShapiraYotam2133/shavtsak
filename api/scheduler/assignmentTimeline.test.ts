import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockRange, makeAssignmentTimeline, timelineRange } from './assignmentTimeline.ts';

const base = { missionId: 'demo', day: '2026-01-10', missionName: 'Demo', fairnessJobId: 'category', startHour: '09:00', endHour: '13:00', requireBreak: true };
test('same-day plan keeps full timestamps and category', () => {
  const snapshot = makeAssignmentTimeline(base);
  assert.equal(snapshot.occurrenceKey, 'demo|2026-01-10');
  assert.equal(snapshot.fairnessJobId, 'category');
  assert.equal(snapshot.endAt.getTime() - snapshot.startAt.getTime(), 4 * 3600000);
  assert.deepEqual(timelineRange(snapshot), clockRange(base.day, base.startHour, base.endHour));
});
test('overnight and equal clock end on next calendar day', () => {
  for (const [startHour, endHour, hours] of [['22:00','06:00',8],['13:00','13:00',24]] as const) {
    const snapshot = makeAssignmentTimeline({ ...base, startHour, endHour });
    assert.equal(snapshot.endAt.getDate(), 11);
    assert.equal(snapshot.endAt.getTime() - snapshot.startAt.getTime(), hours * 3600000);
  }
});
test('invalid date or clock is rejected', () => {
  assert.equal(clockRange('2026-02-30','09:00','13:00'), null);
  assert.equal(clockRange(base.day,'25:00','13:00'), null);
  assert.throws(() => makeAssignmentTimeline({ ...base, startHour:'bad' }));
});
test('snapshot is independent of later mission definition changes', () => {
  const input = { ...base };
  const snapshot = makeAssignmentTimeline(input);
  input.endHour = '15:00';
  input.fairnessJobId = 'other';
  assert.equal(snapshot.endHour, '13:00');
  assert.equal(snapshot.fairnessJobId, 'category');
});
test('DST overnight uses next calendar day', () => {
  const span = clockRange('2026-03-26','22:00','06:00');
  assert.ok(span);
  assert.equal(new Date(span.end).getDate(), 27);
  assert.equal(new Date(span.end).getHours(), 6);
});
test('overnight end is checked against the next day, not the start day', () => {
  const span = clockRange('2026-03-27','22:00','02:30');
  assert.ok(span);
  assert.equal(new Date(span.end).getDate(), 28);
  assert.equal(new Date(span.end).getHours(), 2);
  assert.equal(new Date(span.end).getMinutes(), 30);
});
