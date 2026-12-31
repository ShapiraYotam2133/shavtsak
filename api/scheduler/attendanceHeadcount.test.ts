import {test} from 'node:test';
import assert from 'node:assert/strict';
import {attendanceHeadcount,reportDayKeys} from '../../shared/attendanceHeadcount.ts';
import type {DirectoryUser} from '../../shared/systemTypes.tsx';
const stamp=new Date('2026-12-31T10:00:00').toISOString();
const example=(name:string,rank:string|null,qualifications:string[],status:DirectoryUser['status']='miluim',hours=0)=>({name,rank,qualifications,statusTimestamp:stamp,status,statusHours:hours,statusTomorrow:status,statusTomorrowHours:hours,statusDayAfter:status,statusDayAfterHours:hours});
const base={reportTimestamp:stamp,day:'2027-01-01',missions:[],ranks:[{name:'חייל',rankId:1}],qualificationCatalog:['סיור','כיתת כוננות','שמירה','מטבח']};
test('daily headcount excludes support-only soldiers; distinct counts and all qualified are separate',()=>{
 const people=[example('A','מפקד',[]),example('B','סמל',[]),example('C','מ"מ',[]),example('D','חייל',['סיור','כיתת כוננות','שמירה']),example('E','חייל',['שמירה']),example('F','חייל',['מטבח']),example('G',null,[]),example('H','חייל',['סיור'],'home')];
 const s=attendanceHeadcount({...base,people})!;
 assert.equal(s.commanders,3);assert.equal(s.operationalSoldiers,2);assert.equal(s.allQualified,1);assert.equal(s.otherSoldiers,1);assert.equal(s.unranked,1);
 assert.deepEqual(s.groups.map(g=>g.count),[1,1,2]);
});
test('report dates and partial attendance are treated as calendar dates, not stale records',()=>{
 assert.deepEqual(reportDayKeys(stamp),['2026-12-31','2027-01-01','2027-01-02']);
 const people=[example('A','חייל',['סיור'],'go',12),example('B','חייל',['שמירה'],'return',13),{...example('C','מפקד',[]),statusTimestamp:new Date('2026-12-30T10:00:00').toISOString()}];
 assert.equal(attendanceHeadcount({...base,people})?.operationalSoldiers,2);
 assert.equal(attendanceHeadcount({...base,people,atTime:'12:00'})?.operationalSoldiers,0);
 assert.equal(attendanceHeadcount({...base,people,atTime:'13:00'})?.operationalSoldiers,1);
 assert.equal(attendanceHeadcount({...base,people})?.notInReport,1);
});
test('actual mission requirements take precedence over similarly named qualifications; support-only stays out',()=>{
 const people=[example('A','חייל',['סיור']),example('B','חייל',['X','Y']),example('C','חייל',['X'])];
 const missions=[{name:'סיור',minRank:'חייל',maxRank:'חייל',qualifications:['X','Y']}];
 const s=attendanceHeadcount({...base,people,missions})!;
 assert.equal(s.groups[0].count,1);assert.equal(s.operationalSoldiers,1);
});
