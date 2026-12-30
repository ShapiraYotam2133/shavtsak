/// <reference types="node" />
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clockPair,lineCenters } from './scheduleImage.ts'

test('table rulings are grouped by adjacent pixels',()=>{
  assert.deepEqual(lineCenters([0,.9,.91,0,0,.95,0],.75),[2,5])
})
test('clock pair reads overnight and rejects invalid hours',()=>{
  assert.deepEqual(clockPair('21:00 – 01:00'),[1260,60])
  assert.deepEqual(clockPair('9:00 - 13:00'),[540,780])
  assert.equal(clockPair('09:99–13:00'),undefined)
  assert.equal(clockPair('25:00–01:00'),undefined)
  assert.equal(clockPair('09:00'),undefined)
})
