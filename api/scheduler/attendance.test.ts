import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attendanceClock, attendanceSpan } from '../../shared/attendance.ts';
import { readStatusRows } from '../routes/userRoutes.tsx';
import { Member } from './member.ts';

const day = '2026-12-30';
const second = '2026-12-31';
const third = '2027-01-01';
const at = (date: string, clock: string) => new Date(date + 'T' + clock + ':00').getTime();
const range = (date: string, start: string, end: string) => ({ start: at(date, start), end: at(date, end) });

const header = ['חייל', 'מספר אישי', 'נוכחות היום (בסיס/בית)', 'נוכחות למחר (בסיס, בית, יוצא הביתה, חוזר לבסיס)', 'שעת יציאה/חזרה', 'נוכחות ליום שאחרי (בסיס, בית, יוצא, חוזר)', 'שעת יציאה/חזרה'];
const today = new Date(at(day, '08:00'));

test('report format reads today as full-day status and the two later time columns separately', () => {
  const [row] = readStatusRows([header, ['Example', '', 'בסיס', 'יוצא הביתה', '14:30', 'חוזר לבסיס', 0.5]], [], today, true);
  assert.deepEqual([row.status, row.status_hours, row.status_tomorrow, row.status_tomorrow_hours, row.status_day_after_tomorrow, row.status_day_after_tomorrow_hours],
    ['miluim', 0, 'go', 14.5, 'return', 12]);
});

test('text and Excel fractional-day times retain minutes including the last minute of a day', () => {
  const [row] = readStatusRows([header, ['Example', '', 'בית', 'חוזר', '23:59', 'יוצא', (6 * 60 + 15) / 1440]], [], today, true);
  assert.equal(attendanceClock(row.status_tomorrow_hours), '23:59');
  assert.equal(attendanceClock(row.status_day_after_tomorrow_hours), '06:15');
});

test('missing or invalid transition time is rejected instead of guessed', () => {
  for (const invalid of ['', '12:60', '24:00', -1]) {
    assert.throws(() => readStatusRows([header, ['Example', '', 'בסיס', 'יוצא', invalid, 'בסיס', '']], [], today, true));
  }
});

test('an optional explicit today time never shifts the next two hours', () => {
  const withToday = [...header.slice(0, 3), 'שעת יציאה/חזרה', ...header.slice(3)];
  const [row] = readStatusRows([withToday, ['Example', '', 'יוצא', '07:15', 'חוזר', '13:30', 'יוצא', '17:00']], [], today, true);
  assert.deepEqual([row.status_hours, row.status_tomorrow_hours, row.status_day_after_tomorrow_hours], [7.25, 13.5, 17]);
});

test('today with an unknown transition time is rejected', () => {
  assert.throws(() => readStatusRows([header, ['Example', '', 'יוצא', 'בסיס', '', 'בית', '']], [], today, true));
});

test('departure, return and midnight use half-open attendance intervals', () => {
  assert.deepEqual(attendanceSpan(day, 'go', 12.5), range(day, '00:00', '12:30'));
  assert.deepEqual(attendanceSpan(day, 'return', 12.5), { start: at(day, '12:30'), end: at(second, '00:00') });
  assert.equal(attendanceSpan(day, 'go', 0), null);
  assert.deepEqual(attendanceSpan(day, 'return', 0), { start: at(day, '00:00'), end: at(second, '00:00') });
});

test('coverage across a calendar year requires every minute in the range to be present', () => {
  const member = new Member({
    name: 'Example', rank: 'חייל', qualifications: [], statusTimestamp: today,
    status:'miluim', statusHours:0, statusTomorrow:'miluim', statusTomorrowHours:0,
    statusDayAfterTomorrow:'go', statusDayAfterTomorrowHours:6.25,
  }, 1);
  assert.deepEqual(member.horizon, [day, second, third]);
  assert.equal(member.covers({ start: at(second, '23:00'), end: at(third, '06:15') }), true);
  assert.equal(member.covers({ start: at(second, '23:00'), end: at(third, '06:16') }), false);
});
