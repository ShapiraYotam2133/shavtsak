/// <reference types="node" />
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expandDailyShifts } from '@shared/shiftSeries.ts'

test('daily shift series covers the whole cycle once and wraps at midnight',()=>{
  const series=expandDailyShifts('10:00','16:00')
  assert.deepEqual(series.map(w=>w.startHour),['10:00','16:00','22:00','04:00'])
  assert.equal(series.at(-1)?.endHour,'10:00')
})
test('unsupported or invalid durations do not generate shifts',()=>{
  assert.deepEqual(expandDailyShifts('08:00','13:00'),[])
  assert.deepEqual(expandDailyShifts('08:00','08:00'),[])
  assert.deepEqual(expandDailyShifts('30:00','08:00'),[])
  assert.deepEqual(expandDailyShifts('09:00','09:30'),[])
})
