import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCellText,explicitCellClock,cellClockRange} from '../../shared/importCellText.ts';
import {personCandidates,normalizeTaskName,orderedTaskName,catalogHeading,catalogSections} from '../../shared/importMatching.ts';
import {tableLineCenters,axisRuleScores,estimateDeskew,findClockRun} from '../../shared/importTableGeometry.ts';
import {retimeImportDraft,importCellKey} from '../../shared/importDraftTiming.ts';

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

test('manual time changes move one draft row and invalidate both affected cell keys',()=>{
  const rows=[
    {task:'כללי',start:'2026-01-01T08:00',end:'2026-01-01T12:00',memberId:'example-1',missionId:'task-1',sourceText:'מקור'},
    {task:'כללי',start:'2026-01-01T08:00',end:'2026-01-01T12:00',memberId:'example-2',missionId:'task-2',sourceText:'הערה'},
  ];
  const updated=retimeImportDraft(rows,0,{start:'2026-01-01T09:30',end:'2026-01-01T16:00'})!;
  assert.equal(updated.previousKey,importCellKey(rows[0]));
  assert.equal(updated.nextKey,importCellKey(updated.rows[0]));
  assert.notEqual(updated.nextKey,updated.previousKey);
  assert.equal(updated.rows[0].memberId,rows[0].memberId);
  assert.equal(updated.rows[0].missionId,rows[0].missionId);
  assert.equal(updated.rows[0].sourceText,rows[0].sourceText);
  assert.equal(updated.rows[1],rows[1]);
  assert.equal(rows[0].start,'2026-01-01T08:00');
  assert.equal(retimeImportDraft(rows,0,{start:'2026-01-01T16:00',end:'2026-01-01T09:30'}),null);
});

test('local contrast detects table rules across varied background shades and title bands',()=>{
  for(const bg of [255,245,230,210,195]){
    for(const title of [false,true]){
      const width=320,height=180,gray=new Uint8Array(width*height).fill(bg);
      if(title)for(let y=0;y<25;y++)gray.fill(bg-35,y*width,(y+1)*width);
      const vertical=[20,95,180,300],horizontal=[28,65,105,155];
      for(const x of vertical)for(let y=28;y<=155;y++)gray[y*width+x]=bg-65;
      for(const y of horizontal)for(let x=20;x<=300;x++)gray[y*width+x]=bg-65;
      const image={width,height,gray};
      assert.deepEqual(tableLineCenters(axisRuleScores(image,'x'),.40),vertical);
      assert.deepEqual(tableLineCenters(axisRuleScores(image,'y',24,91),.46),horizontal);
    }
  }
});
test('deskew estimates a small rotation in a synthetic ruled image',()=>{
  const width=420,height=240,gray=new Uint8Array(width*height).fill(240);
  for(const base of [36,80,120,170,206])for(let x=5;x<width-5;x++){
    const y=base+Math.round(Math.tan(2*Math.PI/180)*x);
    gray[y*width+x]=30;
  }
  assert.ok(Math.abs(estimateDeskew({width,height,gray})-2)<=.5);
});
test('clock run can recover an interior unreadable interval, but only with review',()=>{
  const rows=[{pair:[360,720] as [number,number],y:10,bottom:20},{pair:undefined,y:20,bottom:30},{pair:[1080,0] as [number,number],y:30,bottom:40},{pair:[0,360] as [number,number],y:40,bottom:50}];
  const run=findClockRun(rows);
  assert.equal(run.length,4);
  assert.deepEqual(run[1],{start:720,end:1080,y:20,bottom:30,inferred:true});
  assert.equal(run.at(-1)!.end-run[0].start,1440);
  assert.deepEqual(findClockRun(rows.slice(0,3)),[]);
});
test('catalog headings preserve per-cell labels and unknown notes for manual review',()=>{
  const names=['דוגמה א','דוגמה ב','עבודה כללית'];
  assert.equal(catalogHeading('דוגמה א - תיאור',names),'דוגמה א');
  assert.deepEqual(catalogSections('עבודה כללית: 10:30\nמשתמש לדוגמה\nדוגמה ב\nאדם נוסף','הערות',names),[
    {task:'עבודה כללית',text:'משתמש לדוגמה',heading:'עבודה כללית: 10:30'},
    {task:'דוגמה ב',text:'אדם נוסף',heading:'דוגמה ב'}
  ]);
  assert.deepEqual(catalogSections('טקסט לא מוכר','הערות',names),[{task:'הערות',text:'טקסט לא מוכר'}]);
});

 
import {parseHistoryImportTable} from '../../shared/historyImportTable.ts';
test('split Excel dates and clock cells preserve midnight and support native Excel serials',()=>{
  const header=['תאריך','שעת התחלה','שעת סיום','משימה','שם'];
  const rows=parseHistoryImportTable([header,['2026-01-01','22:30','02:15','דוגמה','אדם לדוגמה'],[46023,0,0.5,'דוגמה','אדם נוסף'],['01/01/2026','10:00','10:00','דוגמה','אדם לדוגמה']]);
  assert.equal(rows[0].start,'2026-01-01T22:30');
  assert.equal(rows[0].end,'2026-01-02T02:15');
  assert.equal(rows[1].start,'2026-01-01T00:00');
  assert.equal(rows[1].end,'2026-01-01T12:00');
  assert.equal(rows[2].end,'2026-01-02T10:00');
  assert.throws(()=>parseHistoryImportTable([header,['2026-02-31','10:00','12:00','דוגמה','אדם']]),/שורה 2/);
  assert.throws(()=>parseHistoryImportTable([header,['2026-01-01','','12:00','דוגמה','אדם']]),/שורה 2/);
  const legacy=parseHistoryImportTable([['משימה','שם','התחלה','סיום'],['דוגמה','אדם','2026-01-01 08:00','2026-01-01 09:00']]);
  assert.equal(legacy[0].start,'2026-01-01T08:00');
});
