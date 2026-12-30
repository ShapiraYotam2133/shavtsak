import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCellText,explicitCellClock,cellClockRange} from '../../shared/importCellText.ts';
import {personCandidates,normalizeTaskName,orderedTaskName} from '../../shared/importMatching.ts';

test('standalone short clock range in a merged cell is not a person and may cross midnight',()=>{
  const {clock,lines}=parseCellText('10-10\nמפקדת - אדם לדוגמה\nמשתמש נוסף\nנהג קו - חיצוני');
  assert.deepEqual(clock,[600,600]);
  assert.deepEqual(cellClockRange(clock!,300,1740),{start:600,end:2040});
  assert.deepEqual(lines.map(r=>[r.person,r.position,r.external]),[['אדם לדוגמה',0,false],['משתמש נוסף',1,false],['חיצוני',2,true]]);
  assert.equal(explicitCellClock('25-25'),null);
  assert.equal(cellClockRange([60,240],300,600),null);
});
test('external labels preserve their source and do not change the order of real rows',()=>{
  const {lines}=parseCellText('מפקד -\nאדם לדוגמה\nנהג קו\nמשתמש נוסף\nנהג - עובד נוסף');
  assert.equal(lines[0].explicitRole,'lead');
  assert.equal(lines[1].external,true);
  assert.equal(lines[1].sourceText,'נהג קו');
  assert.equal(lines[2].position,1);
  assert.equal(lines[3].explicitRole,'driver');
  assert.ok(lines[3].reviewNote);
});
test('mixed sections and annotations never silently become confirmed names',()=>{
  const {lines}=parseCellText('מאתמול:\nאדם לדוגמה\nהיום:\nמשתמש נוסף\n* הערה 8:30');
  assert.ok(lines.every(l=>l.reviewNote));
});
test('unique surname can match; ambiguous first or last names remain ambiguous',()=>{
  const people=[{name:'אדם לדוגמה'},{name:'נועה אחרת'},{name:'אחרת נוסף'}];
  assert.deepEqual(personCandidates(people,'לדוגמה'),[people[0]]);
  assert.equal(personCandidates(people,'אחרת').length,2);
});

test('Hebrew task abbreviations normalize OCR punctuation without changing personal names',()=>{
  const variants=['מ.ב','מ"ב','מ״ב','מ . ב','מ“ב','מב','מ.ב.'];
  for(const value of variants)assert.equal(normalizeTaskName(value),'מב');
  assert.equal(normalizeTaskName('משימה נוספת'),'משימה נוספת');
  assert.notEqual(normalizeTaskName('מ ב'),normalizeTaskName('מב'));
  assert.equal(personCandidates([{name:'מ.ב לדוגמה'}],'מב').length,0);
  assert.equal(orderedTaskName('מ"ב',0,['מ.ב','מפקד מ.ב']),'מפקד מב');
  assert.equal(orderedTaskName('מ"ב',1,['מ.ב','מפקד מ.ב']),'מב');
});
