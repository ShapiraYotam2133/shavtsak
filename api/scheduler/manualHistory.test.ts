import {test} from 'node:test';
import assert from 'node:assert/strict';
import {manualMissionBounds,manualHistoryState,defaultManualAction,manualSplitRows} from '../../shared/manualHistory.ts';

test('a completed slot opens history while an active or future slot stays live',()=>{
  const bounds={start:10,end:20};
  assert.equal(defaultManualAction('add',bounds,20),'history');
  assert.equal(defaultManualAction('add',bounds,15),'add');
  assert.equal(defaultManualAction('add',bounds,5),'add');
  assert.equal(defaultManualAction('finish',bounds,25),'finish');
});
test('actual dated occurrence wins over template; equal and overnight clocks cross midnight',()=>{
  const m={startHour:'13:00',endHour:'13:00'};
  const range=manualMissionBounds(m,'2025-01-01');
  assert.equal(range.start,new Date('2025-01-01T13:00').getTime());
  assert.equal(range.end,new Date('2025-01-02T13:00').getTime());
  const overnight=manualMissionBounds({startHour:'21:00',endHour:'05:00'},'2025-01-01');
  assert.equal(overnight.end,new Date('2025-01-02T05:00').getTime());
  assert.deepEqual(manualMissionBounds(m,'2025-01-01',{plannedStartAt:'2025-01-01T08:00:00Z',plannedEndAt:'2025-01-01T10:00:00Z'}),{start:Date.parse('2025-01-01T08:00:00Z'),end:Date.parse('2025-01-01T10:00:00Z')});
});
test('history records only begun work contained within the occurrence',()=>{
  const bounds={start:10,end:20};
  assert.equal(manualHistoryState(bounds,10,20,21),'completed');
  assert.equal(manualHistoryState(bounds,12,18,15),'in_progress');
  assert.equal(manualHistoryState(bounds,12,15,15),'completed');
  assert.equal(manualHistoryState(bounds,15,18,14),null);
  assert.equal(manualHistoryState(bounds,9,20,21),null);
  assert.equal(manualHistoryState(bounds,10,21,22),null);
  assert.equal(manualHistoryState(bounds,10,10,22),null);
  assert.equal(manualHistoryState(bounds,NaN,20,22),null);
});

test('manual handover covers the entire occurrence and distinguishes past, in-progress and planned halves',()=>{
 const bounds={start:1000,end:10000},cut=6000;
 const rows=manualSplitRows(bounds,cut,'A','B','task','2026-01-01',5000)!;
 assert.equal(rows.length,2);
 assert.equal(rows[0].startAt,new Date(bounds.start).toISOString());
 assert.equal(rows[0].endAt,rows[1].startAt);
 assert.equal(rows[1].endAt,new Date(bounds.end).toISOString());
 assert.equal(rows[0].inProgress,true);
 assert.equal(rows[1].inProgress,false);
 assert.equal(manualSplitRows(bounds,cut,'A','B','task','2026-01-01',11000)?.every(r=>!r.inProgress),true);
 assert.equal(manualSplitRows(bounds,cut,'A','A','task','2026-01-01',5000),null);
 assert.equal(manualSplitRows(bounds,1000,'A','B','task','2026-01-01',5000),null);
});
