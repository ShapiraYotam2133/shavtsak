/// <reference types="node" />
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeImportGrid, missionMatches, missionInterval } from './scheduleImportGrid.ts'
import type { MissionRecord } from '@shared/systemTypes.tsx'

const base:MissionRecord={id:'a',name:'דוגמה',jobId:'demo',startDate:'2026-01-01',endDate:'2026-01-10',weekdays:[0,1,2,3,4,5,6],minMembers:1,maxMembers:2,startHour:'08:00',endHour:'12:00',minRank:'',maxRank:'',qualifications:[],requireBreak:false,preferLastPatrol:false}
test('multiple assignees share one cell; differing durations align on a common time axis',()=>{
  const rows=[
    {task:'A',start:'2026-01-02T08:00',end:'2026-01-02T16:00'},
    {task:'A',start:'2026-01-02T08:00',end:'2026-01-02T16:00'},
    {task:'B',start:'2026-01-02T08:00',end:'2026-01-02T12:00'},
    {task:'B',start:'2026-01-02T12:00',end:'2026-01-02T16:00'},
  ]
  const grid=makeImportGrid(rows)
  assert.equal(grid.columns.length,2)
  assert.deepEqual(grid.columns[0].cells[0].indices,[0,1])
  assert.equal(grid.times.length,3)
})
test('overlapping cells in a single category receive separate lanes; invalid intervals remain visible',()=>{
  const grid=makeImportGrid([
    {task:'A',start:'2026-01-02T08:00',end:'2026-01-02T16:00'},
    {task:'A',start:'2026-01-02T10:00',end:'2026-01-02T11:00'},
    {task:'A',start:'',end:''},
  ])
  assert.equal(grid.columns.length,2)
  assert.deepEqual(grid.invalid,[2])
})
test('same-name templates match by exact hours and overnight occurrence day',()=>{
  const evening:MissionRecord={...base,id:'b',startHour:'22:00',endHour:'06:00'}
  assert.equal(missionMatches([base,evening],'דוגמה','2026-01-02T08:00','2026-01-02T12:00')[0].mission.id,'a')
  assert.equal(missionMatches([base,evening],'דוגמה','2026-01-03T01:00','2026-01-03T04:00')[0].day,'2026-01-02')
  assert.equal(missionInterval(evening,'2026-01-02')?.end,'2026-01-03T06:00')
})
test('ambiguous matches stay ambiguous rather than selecting wrong mission',()=>{
  assert.equal(missionMatches([base,{...base,id:'b'}],'דוגמה','2026-01-02T08:00','2026-01-02T12:00').length,2)
})
