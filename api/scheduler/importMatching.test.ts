import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizePersonAliases,personCandidates,orderedTaskName,normalizeImportText,normalizeTaskName,commandBase,importedTaskName} from '../../shared/importMatching.ts';

test('unique first names resolve to full names; ambiguous first names never guess',()=>{
  const people=[{name:'אדם לדוגמה'},{name:'נועה ראשונה'},{name:'נועה שנייה'},{name:'נועה'}];
  assert.deepEqual(personCandidates(people,' אדם ').map(p=>p.name),['אדם לדוגמה']);
  assert.equal(personCandidates(people,'נועה').length,3);
  assert.deepEqual(personCandidates(people,'נועה  ראשונה').map(p=>p.name),['נועה ראשונה']);
  assert.equal(personCandidates(people,'אד').length,0);
  assert.equal(personCandidates(people,'').length,0);
});
test('ordered OCR lines map first to existing paired role and remaining lines to base task',()=>{
  const names=['קבוצה א׳','מפקד קבוצה א׳','משימה נפרדת','קבוצה א׳ נוספת'];
  assert.equal(orderedTaskName('קבוצה א\u0027',0,names),'מפקד קבוצה א');
  assert.equal(orderedTaskName('קבוצה א\u0027',1,names),'קבוצה א');
  assert.equal(orderedTaskName('קבוצה א הערה',2,names),'קבוצה א');
  assert.equal(orderedTaskName('משימה נפרדת',0,names),'משימה נפרדת');
  assert.equal(orderedTaskName('קבוצה א׳ נוספת',0,names),'קבוצה א׳ נוספת');
  assert.equal(orderedTaskName('קבוצה א׳',undefined,names),'קבוצה א׳');
  assert.equal(orderedTaskName('קבוצה א',0,['קבוצה א']),'קבוצה א');
  assert.equal(orderedTaskName('קבוצה א ארוכה הערה',0,['קבוצה א','מפקד קבוצה א','קבוצה א ארוכה','מפקד קבוצה א ארוכה']),'קבוצה א ארוכה הערה');
  assert.equal(normalizeImportText('  קבוצה  א׳ '),'קבוצה א');
});

test('command aliases remain separate from ordinary task names',()=>{
  const base='קבוצה א';
  for(const variant of ['מפקדת קבוצה א׳','מפקד: קבוצה א','קבוצה א - מפקד','קבוצה א (מפקדת)']){
    assert.equal(normalizeTaskName(variant),'מפקד קבוצה א');
    assert.equal(commandBase(variant),base);
    assert.notEqual(normalizeTaskName(variant),normalizeTaskName(base));
  }
  assert.equal(commandBase(base),undefined);
  assert.equal(importedTaskName(base,0,'lead',[base]),'מפקד קבוצה א');
  assert.equal(importedTaskName('מפקדת קבוצה א',undefined,undefined,[base]),'מפקדת קבוצה א');
  assert.equal(importedTaskName(base,undefined,undefined,[base]),base);
  assert.equal(importedTaskName(base,0,undefined,[base,'מפקדת קבוצה א']),'מפקד קבוצה א');
});


test('saved aliases resolve exact alternate spellings and preserve ambiguous matches',()=>{
  const people=[{name:'מיכל לדוגמה',aliases:['מיקי','מיכלי','שם חלופי']},{name:'דנה מיקי'},{name:'אדם שני',aliases:['כינוי אחר']}];
  assert.deepEqual(personCandidates(people,'מיכלי').map(p=>p.name),['מיכל לדוגמה']);
  assert.deepEqual(personCandidates(people,'שם  חלופי').map(p=>p.name),['מיכל לדוגמה']);
  assert.equal(personCandidates(people,'מיקי').length,2);
  assert.equal(personCandidates(people,'מיכ').length,0);
  assert.deepEqual(normalizePersonAliases(['  מיקי  ','מיקי','', 'אחר']),['מיקי','אחר']);
  assert.throws(()=>normalizePersonAliases('מיקי'));
});
