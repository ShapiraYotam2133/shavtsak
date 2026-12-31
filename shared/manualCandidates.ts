import {attendanceMinutes,attendanceSpan} from './attendance.ts';
import {RANKS,type DirectoryUser,type RankRecord} from './systemTypes.tsx';

export type CandidateRange={start:number;end:number};
type Requirements={minRank:string;maxRank:string;qualifications:readonly string[]};
export type Presence='present'|'absent'|'unknown';
const dayKey=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

export function rankLevelsForCandidates(rows:readonly Pick<RankRecord,'name'|'rankId'>[]):Map<string,number>{
 const levels=new Map<string,number>(RANKS.map((name,i)=>[name,i+1]));
 for(const row of rows)if(row.name.trim())levels.set(row.name.trim(),row.rankId);
 return levels;
}

export function matchesMission(person:Pick<DirectoryUser,'rank'|'qualifications'>,mission:Requirements,levels:ReadonlyMap<string,number>):boolean {
 const rank=person.rank==null?undefined:levels.get(person.rank);
 const min=levels.get(mission.minRank),max=levels.get(mission.maxRank);
 return rank!==undefined&&min!==undefined&&max!==undefined&&rank>=min&&rank<=max&&mission.qualifications.every(q=>person.qualifications.includes(q));
}

export function candidatePresence(person:DirectoryUser,range:CandidateRange):Presence {
 if(![range.start,range.end].every(Number.isFinite)||range.end<=range.start)return 'unknown';
 const days=new Map<string,{status:DirectoryUser['status'];hours:number}>();
 const stamp=person.statusTimestamp?new Date(person.statusTimestamp):null;
 if(stamp&&Number.isFinite(+stamp)){
  const report=[{status:person.status,hours:person.statusHours},{status:person.statusTomorrow,hours:person.statusTomorrowHours},{status:person.statusDayAfter,hours:person.statusDayAfterHours}];
  for(let i=0;i<report.length;i++){
   const d=new Date(stamp.getFullYear(),stamp.getMonth(),stamp.getDate()+i);
   days.set(dayKey(d),report[i]);
  }
 }
 let cursor=range.start,unknown=false;
 while(cursor<range.end){
  const date=new Date(cursor),day=dayKey(date);
  const next=new Date(date.getFullYear(),date.getMonth(),date.getDate()+1).getTime();
  const end=Math.min(next,range.end);
  const record=days.get(day);
  if(!record){
   if(person.days?.[day]==='home')return 'absent';
   unknown=true;
  }else if(record.status==='home')return 'absent';
  else if(!['miluim','go','return'].includes(record.status)||record.status!=='miluim'&&attendanceMinutes(record.hours)===null)unknown=true;
  else{
   const span=attendanceSpan(day,record.status,record.hours);
   if(!span||span.start>cursor||span.end<end)return 'absent';
  }
  cursor=end;
 }
 return unknown?'unknown':'present';
}

export function canListCandidate(person:DirectoryUser,mission:Requirements,levels:ReadonlyMap<string,number>,range:CandidateRange,now:number,allowUnrecordedHistory=false):boolean {
 if(![range.start,range.end].every(Number.isFinite)||range.end<=range.start||!matchesMission(person,mission,levels))return false;
 const presence=candidatePresence(person,range);
 return presence==='present'||presence==='unknown'&&allowUnrecordedHistory&&range.end<=now;
}
