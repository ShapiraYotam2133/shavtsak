import {attendanceSpan} from './attendance.ts';
import {normalizeTaskName} from './importMatching.ts';
import type {DirectoryUser,MissionRecord,RankRecord} from './systemTypes.tsx';

export const commanderRanks=['מפקד','סמל','מ״מ'] as const;
export const dutyGroups=['patrol','standby','guard'] as const;
export type DutyGroup=typeof dutyGroups[number];
export const dutyLabels:Record<DutyGroup,string>={patrol:'סיור',standby:'כיתת כוננות',guard:'שמירה'};
type Person=Pick<DirectoryUser,'name'|'rank'|'qualifications'|'statusTimestamp'|'status'|'statusHours'|'statusTomorrow'|'statusTomorrowHours'|'statusDayAfter'|'statusDayAfterHours'>;
type Mission=Pick<MissionRecord,'name'|'minRank'|'maxRank'|'qualifications'|'stoppedAt'>;
type Rank=Pick<RankRecord,'name'|'rankId'>;
const localDay=(d:Date)=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
export function reportDayKeys(stamp:string|null):string[]{
  const d=new Date(stamp??'');
  if(!Number.isFinite(d.getTime()))return [];
  return [0,1,2].map(offset=>{const date=new Date(d);date.setDate(date.getDate()+offset);return localDay(date)});
}
function groupFor(label:string):DutyGroup|undefined{
  const name=normalizeTaskName(label).replace(/[–—-]/g,' ').replace(/\s+/g,' ').trim();
  if(/(?:^|\s)(?:סיור|סיורים|סייר)(?:\s|$)/u.test(name))return 'patrol';
  if(/(?:^|\s)(?:כיתת כוננות|כוננות|ככ|כרמל)(?:\s|$)/u.test(name))return 'standby';
  if(/(?:^|\s)(?:שמירה|שמירות|שומר|שג|תפוז)(?:\s|$)/u.test(name))return 'guard';
  return undefined;
}
const normalizedRank=(name:string)=>normalizeTaskName(name);
export function attendanceHeadcount(input:{people:readonly Person[];missions:readonly Mission[];ranks:readonly Rank[];qualificationCatalog:readonly string[];reportTimestamp:string;day:string;atTime?:string}){
  const days=reportDayKeys(input.reportTimestamp),offset=days.indexOf(input.day);
  if(offset<0)return null;
  const stamp=Date.parse(input.reportTimestamp),rankIds=new Map(input.ranks.map(r=>[r.name,r.rankId]));
  const soldierRank=rankIds.get('חייל');
  const rules=Object.fromEntries(dutyGroups.map(group=>{
    const missionRules=input.missions.filter(m=>!m.stoppedAt&&groupFor(m.name)===group&&m.qualifications.length>0&&soldierRank!==undefined&&rankIds.has(m.minRank)&&rankIds.has(m.maxRank)&&rankIds.get(m.minRank)!<=soldierRank&&soldierRank<=rankIds.get(m.maxRank)!)
      .map(m=>({name:m.name,required:m.qualifications}));
    const direct=[...new Set([...input.qualificationCatalog,...input.people.flatMap(p=>p.qualifications)])].filter(q=>groupFor(q)===group);
    // A known mission requirement is authoritative. Direct named qualifications are the fallback
    // only when no explicit soldier requirement was defined; empty mission requirements are not evidence of qualification.
    const entries=missionRules.length?missionRules:direct.map(q=>({name:q,required:[q]}));
    return [group,entries];
  })) as Record<DutyGroup,{name:string;required:string[]}[]>;
  const present:Person[]=[],full=new Set<string>(),notInReport:string[]=[];
  const time=input.atTime&&/^([01]\d|2[0-3]):[0-5]\d$/.test(input.atTime)?new Date(input.day+'T'+input.atTime).getTime():null;
  const unique=new Map(input.people.map(p=>[p.name,p]));
  for(const person of unique.values()){
    if(!person.statusTimestamp||Date.parse(person.statusTimestamp)!==stamp){notInReport.push(person.name);continue;}
    const status=[person.status,person.statusTomorrow,person.statusDayAfter][offset];
    const hours=[person.statusHours,person.statusTomorrowHours,person.statusDayAfterHours][offset];
    const span=attendanceSpan(input.day,status,hours);
    if(!span||(time!==null&&(time<span.start||time>=span.end)))continue;
    present.push(person);
    if(status==='miluim')full.add(person.name);
  }
  const commanders=present.filter(p=>commanderRanks.some(rank=>normalizedRank(rank)===normalizedRank(p.rank??'')));
  const soldiers=present.filter(p=>normalizedRank(p.rank??'')==='חייל');
  const groups=Object.fromEntries(dutyGroups.map(group=>[group,soldiers.filter(p=>rules[group].some(rule=>rule.required.every(q=>p.qualifications.includes(q))))])) as Record<DutyGroup,Person[]>;
  const operational=soldiers.filter(p=>dutyGroups.some(group=>groups[group].includes(p)));
  const allQualified=soldiers.filter(p=>dutyGroups.every(group=>groups[group].includes(p)));
  return {
    present:present.length,allDay:full.size,partial:present.length-full.size,commanders:commanders.length,commandersAllDay:commanders.filter(p=>full.has(p.name)).length,
    commanderBreakdown:commanderRanks.map(rank=>({rank,count:commanders.filter(p=>normalizedRank(p.rank??'')===normalizedRank(rank)).length})),
    soldiers: soldiers.length,operationalSoldiers:operational.length,operationalAllDay:operational.filter(p=>full.has(p.name)).length,allQualified:allQualified.length,
    otherSoldiers:soldiers.length-operational.length,unranked:present.filter(p=>!p.rank).length,notInReport:notInReport.length,
    groups:dutyGroups.map(group=>({group,label:dutyLabels[group],count:groups[group].length,rules:rules[group]}))
  };
}
