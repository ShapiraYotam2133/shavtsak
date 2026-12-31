import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canListCandidate,candidatePresence,matchesMission,rankLevelsForCandidates} from '../../shared/manualCandidates.ts';
import type {DirectoryUser} from '../../shared/systemTypes.tsx';
const time=(s:string)=>new Date(s).getTime();
const range=(start:string,end:string)=>({start:time(start),end:time(end)});
const today='2026-12-31',next='2027-01-01';
const roster:DirectoryUser={name:'Example',authenticationId:'',rank:'מ״מ',rankColor:null,qualifications:['q'],days:{},
 status:'return',statusHours:13,statusTomorrow:'go',statusTomorrowHours:9,statusDayAfter:'home',statusDayAfterHours:0,statusTimestamp:new Date(today+'T07:00').toISOString()};
const ranks=rankLevelsForCandidates([{name:'מ״מ',rankId:4},{name:'רס״פ',rankId:4}]);
const mission={minRank:'מ״מ',maxRank:'מ״מ',qualifications:['q']};
test('candidate rank comparisons follow actual rank catalog and all required qualifications',()=>{
 assert.equal(matchesMission(roster,mission,ranks),true);
 assert.equal(matchesMission({...roster,rank:'רס״פ'},mission,ranks),true);
 assert.equal(matchesMission({...roster,rank:'חייל'},mission,ranks),false);
 assert.equal(matchesMission({...roster,qualifications:[]},mission,ranks),false);
});
test('presence must cover the entire actual half-open segment, including midnight',()=>{
 assert.equal(candidatePresence(roster,range(today+'T13:00',next+'T09:00')),'present');
 assert.equal(candidatePresence(roster,range(today+'T12:59',today+'T17:00')),'absent');
 assert.equal(candidatePresence(roster,range(today+'T13:00',next+'T09:01')),'absent');
 assert.equal(candidatePresence(roster,range(today+'T08:00',today+'T13:00')),'absent');
});
test('unrecorded past can be explicitly included, but known absence and future missing reports cannot',()=>{
 const past=range('2026-12-30T05:00','2026-12-30T13:00'),now=time(today+'T15:00');
 assert.equal(candidatePresence(roster,past),'unknown');
 assert.equal(canListCandidate(roster,mission,ranks,past,now),false);
 assert.equal(canListCandidate(roster,mission,ranks,past,now,true),true);
 assert.equal(canListCandidate({...roster,days:{'2026-12-30':'home'}},mission,ranks,past,now,true),false);
 assert.equal(canListCandidate(roster,mission,ranks,range('2027-01-03T13:00','2027-01-03T17:00'),now,true),false);
 assert.equal(canListCandidate({...roster,qualifications:[]},mission,ranks,past,now,true),false);
});
