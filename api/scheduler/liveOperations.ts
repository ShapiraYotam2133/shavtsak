import mongoose, { type ClientSession } from 'mongoose';
import { Assignments, type AssignmentDocument } from '../db/assignments.ts';
import { MissionOccurrences } from '../db/missionOccurrences.ts';
import { Missions } from '../db/missions.ts';
import { Users } from '../db/users.ts';
import { MilitaryRanks } from '../db/militaryRanks.ts';
import { rankLevels, dateToDayKey } from '../globals.ts';
import { activePlanWindow, withinPlanWindow, plannedAssignmentFlags, validHistoricalOccurrenceRange, isPreparedRosterWarning, allowImportedOverlap } from '../../shared/plannedImportRules.ts';
import { confirmationAction, historicalDateAllowed, workState } from '../../shared/historyImportRules.ts';
import { normalizeImportText } from '../../shared/importMatching.ts';
import { RANKS, scheduledDays } from '../../shared/systemTypes.tsx';
import { AssignmentEditError } from './assigmentManager.ts';
import { createOccurrence, occurrenceKey, resolveStoredJob, storedJobForOccurrence, type MissionOccurrence } from './missionOccurrence.ts';
import { makeAssignmentTimeline, timelineRange, type AssignmentTimeline } from './assignmentTimeline.ts';
import { localClock, segmentTimeline, overlap, restRules, describeAssignmentOverlap } from './livePlanning.ts';
import { Opening } from './opening.ts';
import { Member } from './member.ts';
import { Eligibility } from './eligibility.ts';
import type { StoredJob, StoredUser, TimeRange } from './types.ts';

type Row = AssignmentDocument & { _id: mongoose.Types.ObjectId };
type Context = { rows:Row[]; jobs:StoredJob[]; occurrences:MissionOccurrence[]; users:StoredUser[]; ranks:Map<string,number> };
type LiveInput =
  | { action:'add'; missionId:string; day:string; memberId:string; effectiveAt:string; overrideReason?:string }
  | { action:'guest'; missionId:string; day:string; memberId:string; startAt:string; endAt:string; confirmed:boolean }
  | { action:'finish'|'cancel'; id:string; effectiveAt:string }
  | { action:'replace'; id:string; memberId:string; effectiveAt:string; overrideReason?:string }
  | { action:'lock'; id:string; locked:boolean }
  | { action:'occurrence'; missionId:string; day:string; endAt:string; minMembers:number; maxMembers:number };
const error=(code:string,message:string)=>new AssignmentEditError(409,code,message);
const instant=(value:string)=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(value)) throw error('bad_time','יש לבחור תאריך ושעה תקינים');
  const ms=Date.parse(value); if(!Number.isFinite(ms)) throw error('bad_time','יש לבחור תאריך ושעה תקינים');return ms;
};
function rowDay(row:Row):string { return row.day || dateToDayKey(new Date(row.timestamp)); }
function rowTimeline(row:Row,ctx:Context):AssignmentTimeline {
  if(row.timeline) return row.timeline;
  const day=rowDay(row),job=resolveStoredJob(ctx.jobs,ctx.occurrences,row.jobId,day);
  if(!job) throw error('history_protected','לא ניתן לשחזר את פרטי השיבוץ הישן');
  return makeAssignmentTimeline({missionId:row.jobId,day,missionName:job.name,fairnessJobId:job.jobId??row.jobId,
    startHour:row.startHour||job.startHour,endHour:row.endHour||job.endHour,requireBreak:job.requireBreak!==false,...restRules(job)});
}
async function load(session:ClientSession):Promise<Context>{
  // Transactions on MongoDB run sequential operations, not parallel operations on one session.
  const jobs=await Missions.find().session(session).lean<StoredJob[]>();
  const occurrences=await MissionOccurrences.find().session(session).lean();
  const rows=await Assignments.find().session(session).lean<Row[]>();
  const users=await Users.find().session(session).lean<StoredUser[]>();
  const ranks=await MilitaryRanks.find().session(session).lean();
  return {jobs,occurrences,rows,users,ranks:rankLevels(ranks.map(r=>({name:r.name,rankId:r.rank_id})))};
}
function memberFor(ctx:Context,name:string,exclude?:string){
  const user=ctx.users.find(u=>u.name===name),rank=RANKS.find(r=>r===user?.rank),rankId=rank?ctx.ranks.get(rank):undefined;
  if(!user||!rank||rankId===undefined) throw error('not_eligible','לא נמצא משתמש עם דרגה תקינה');
  const member=new Member({name,rank,qualifications:user.qualifications??[],statusTimestamp:user.status_timestamp??null,
    status:user.status??'home',statusHours:user.status_hours??0,statusTomorrow:user.status_tomorrow??'home',
    statusTomorrowHours:user.status_tomorrow_hours??0,statusDayAfterTomorrow:user.status_day_after_tomorrow??'home',
    statusDayAfterTomorrowHours:user.status_day_after_tomorrow_hours??0},rankId);
  for(const row of ctx.rows){
    if(row.cancelled||row.memberId!==name||String(row._id)===exclude)continue;
    const timeline=rowTimeline(row,ctx);member.credit(timeline.fairnessJobId,timelineRange(timeline),timeline.requireBreak,timeline);
  }
  return member;
}
function validate(ctx:Context,job:StoredJob,day:string,memberId:string,span:TimeRange,overrideReason?:string,exclude?:string){
  const member=memberFor(ctx,memberId,exclude);
  const opening=new Opening(String(job._id),job.name,day,0,localClock(span.start),localClock(span.end),
    job.minRank,job.maxRank,job.qualifications??[],job.requireBreak!==false,job.jobId??String(job._id),false,span,job);
  const collisions=ctx.rows.filter(r=>!r.cancelled&&r.memberId===memberId&&String(r._id)!==exclude)
    .flatMap(r=>{const detail=describeAssignmentOverlap(rowTimeline(r,ctx),span);return detail?[detail]:[];});
  if(collisions.length)throw error('overlap','חפיפה עם שיבוץ קיים: '+collisions.join('; '));
  if(!new Eligibility(ctx.ranks).isAllowed(member,opening,true))
    throw error('not_eligible','השיבוץ מתנגש בשיבוץ אחר, בזמינות או בתנאי הכשירות');
  const conflicts=member.restConflicts(span,opening.rest,opening.jobName);
  const message=conflicts.map(c=>`${c.side==='before'?'לפני':'אחרי'}: חסרות ${c.missingHours.toFixed(2)} שעות מנוחה ביחס לשיבוץ ${localClock(c.start)}–${localClock(c.end)} (${new Date(c.start).toLocaleDateString('he-IL')})`).join('; ');
  if(conflicts.some(c=>!c.advisory))throw error('rest_required',message+' — דרישת מנוחה מחייבת');
  const earlyDeparture=member.earlyDepartureConflict(span);
  if(earlyDeparture && !overrideReason?.trim())throw error('rest_advisory','מגבלת מנוחה לפני יציאה מוקדמת — ניתן לאשר החרגה מנומקת בלבד');
  if(conflicts.length && !overrideReason?.trim())throw error('rest_advisory',message+' — ניתן לאשר החרגה מנומקת בלבד');
  return conflicts.length || earlyDeparture ? overrideReason?.trim() : undefined;
}
function existing(ctx:Context,id:string):Row{
  const row=ctx.rows.find(r=>String(r._id)===id);if(!row||row.cancelled)throw error('assignment_missing','השיבוץ אינו קיים או בוטל');return row;
}
async function occurrenceFor(ctx:Context,missionId:string,day:string,session:ClientSession){
  const id=occurrenceKey(missionId,day),found=ctx.occurrences.find(o=>o._id===id);
  if(found?.cancelled)throw error('mission_stopped','מופע המשימה בוטל');
  if(found)return found;
  const job=ctx.jobs.find(j=>String(j._id)===missionId);
  if(!job||!scheduledDays(job,day,day).includes(day))throw error('mission_day','לא נמצאה משימה ליום זה');
  const occurrence=createOccurrence(job,day);
  const [saved]=await MissionOccurrences.create([occurrence],{session});
  return saved.toObject();
}
function occurrenceSpan(o:MissionOccurrence):TimeRange {
  return {start:new Date(o.plannedStartAt).getTime(),end:new Date(o.plannedEndAt).getTime()};
}
function baseTimeline(o:MissionOccurrence):AssignmentTimeline {
  return {occurrenceKey:o._id,missionName:o.name,fairnessJobId:o.fairnessJobId,startHour:o.startHour,endHour:o.endHour,
    startAt:o.plannedStartAt,endAt:o.plannedEndAt,requireBreak:o.requireBreak,...restRules(o)};
}
function occupiedCapacity(ctx:Context,o:MissionOccurrence,span:TimeRange,exclude?:string){
  const ranges=ctx.rows.filter(row=>!row.cancelled&&row.jobId===o.missionId&&rowDay(row)===o.day&&String(row._id)!==exclude)
    .flatMap(row=>{const r=timelineRange(rowTimeline(row,ctx));return r&&overlap(r,span)?[r]:[];});
  const points=[span.start,...ranges.map(r=>Math.max(r.start,span.start)).filter(t=>t<span.end)];
  return Math.max(...points.map(t=>ranges.filter(r=>r.start<=t&&t<r.end).length));
}
function checkCapacity(ctx:Context,o:MissionOccurrence,span:TimeRange,exclude?:string){
  const peak=occupiedCapacity(ctx,o,span,exclude);
  if(peak>=o.maxMembers)throw error('mission_full',`אין מקום פנוי במשימה ${o.name}: ${peak} שיבוצים חופפים מתוך ${o.maxMembers} מקומות. יש לבדוק את המשימה או את השיבוצים הקיימים.`);
}
async function createRow(ctx:Context,o:MissionOccurrence,memberId:string,span:TimeRange,session:ClientSession,reason?:string,exclude?:string){
  checkCapacity(ctx,o,span,exclude);
  const overrideReason=validate(ctx,storedJobForOccurrence(o),o.day,memberId,span,reason);
  const timeline=segmentTimeline(baseTimeline(o),span.start,span.end);
  await Assignments.create([{memberId,jobId:o.missionId,day:o.day,timeline,segmentKey:timeline.startAt.toISOString(),
    done:false,locked:true,timestamp:new Date(),overrideReason}],{session});
}
// Called within the mission-create transaction so a failed anchor cannot leave a partial plan.
export async function lockNewMissionMembers(missionId:string,day:string,input:unknown,session:ClientSession){
  const ctx=await load(session),o=await occurrenceFor(ctx,missionId,day,session),span=occurrenceSpan(o);
  if(span.start<Date.now()||!Array.isArray(input)||input.length>o.minMembers||
    input.some(n=>typeof n!=='string'||!n.trim())||new Set(input).size!==input.length)
    throw error('invalid','יש לבחור משתתפים שונים למופע עתידי במסגרת הכמות הנדרשת');
  for(const name of input){
    await createRow(ctx,o,name,span,session);
    ctx.rows=await Assignments.find().session(session).lean<Row[]>();
  }
}
async function endRow(row:Row,timeline:AssignmentTimeline,at:number,now:number,session:ClientSession){
  const span=timelineRange(timeline)!;
  if(at<=span.start) {
    if(span.start<=now)throw error('bad_time','לא ניתן לבטל עבודה שכבר התחילה');
    await Assignments.updateOne({_id:row._id},{$set:{timeline,originalTimeline:row.originalTimeline??timeline,cancelled:true,locked:true}},{session});
    return;
  }
  if(at>span.end)throw error('bad_time','שעת הסיום מחוץ לטווח השיבוץ');
  const shortened=segmentTimeline(timeline,span.start,at);
  const actual=at<=now?{actualStartAt:new Date(span.start),actualEndAt:new Date(at)}:{};
  await Assignments.updateOne({_id:row._id},{$set:{timeline:shortened,originalTimeline:row.originalTimeline??timeline,done:at<=now,locked:true,...actual}},{session});
}
export async function liveEdit(input:LiveInput){
  const session=await mongoose.startSession();
  try {
    await session.withTransaction(async()=>{
      const now=Date.now(),ctx=await load(session);
      if(input.action==='lock'){
        if(typeof input.locked!=='boolean')throw error('invalid','בחירה לא תקינה');
        const row=existing(ctx,input.id);
        await Assignments.updateOne({_id:row._id},{$set:{locked:input.locked}},{session});
        return;
      }
      if(input.action==='guest'){
        if(input.confirmed!==true||typeof input.memberId!=='string')throw error('invalid','יש לאשר ידנית את התאמת האדם החד-פעמי');
        const name=input.memberId.trim().replace(/\s+/g,' '),key=normalizeImportText(name);
        if(!key||name.length>100||ctx.users.some(u=>[u.name,...(u.aliases??[])].some(n=>normalizeImportText(n)===key)))
          throw error('invalid','יש להזין שם מלא שאינו משויך למשתמש קיים; למשתמש קיים יש לבחור שיבוץ רגיל');
        const o=await occurrenceFor(ctx,input.missionId,input.day,session),bounds=occurrenceSpan(o);
        const span={start:instant(input.startAt),end:instant(input.endAt)};
        if(span.start<bounds.start||span.end>bounds.end||span.start>=span.end||span.end<=now)
          throw error('bad_time','יש לבחור טווח תקין בתוך מופע שטרם הסתיים');
        for(const r of ctx.rows.filter(r=>!r.cancelled&&normalizeImportText(r.memberId)===key)){
          const range=timelineRange(rowTimeline(r,ctx));
          if(r.jobId===o.missionId&&rowDay(r)===o.day&&range?.start===span.start&&range?.end===span.end)return;
          if(range&&overlap(range,span))throw error('overlap','האדם החד-פעמי כבר משובץ בטווח הזה');
        }
        const peak=occupiedCapacity(ctx,o,span);
        // A helper may be in addition to the normal staffing. Do not increase the required count.
        if(peak>=o.maxMembers){
          if(peak>=400)throw error('mission_full','לא ניתן להוסיף משתתף נוסף');
          await MissionOccurrences.updateOne({_id:o._id},{$set:{maxMembers:peak+1}},{session});
        }
        const timeline=segmentTimeline(baseTimeline(o),span.start,span.end);
        await Assignments.create([{memberId:name,jobId:o.missionId,day:o.day,timeline,segmentKey:timeline.startAt.toISOString(),
          done:false,locked:true,timestamp:new Date(),overrideReason:'משתתף חד-פעמי — התאמה ונוכחות אושרו ידנית'}],{session});
        return;
      }
      if(input.action==='add'){
        const o=await occurrenceFor(ctx,input.missionId,input.day,session);
        const planned=occurrenceSpan(o),at=Math.max(instant(input.effectiveAt),planned.start);
        if(planned.end<=now)throw error('bad_time','המופע כבר הסתיים. לתיעוד עבודה שבוצעה יש לבחור תיעוד שיבוץ שבוצע בעבר.');
        if(at<now-60000||at>=planned.end)throw error('bad_time','יש לבחור תחילת שיבוץ בהווה או בעתיד בתוך המשימה');
        await createRow(ctx,o,input.memberId,{start:at,end:planned.end},session,input.overrideReason);
        return;
      }
      if(input.action==='occurrence'){
        if(ctx.jobs.find(j=>String(j._id)===input.missionId)?.stoppedAt)throw error('mission_stopped','משימה שהופסקה אינה ניתנת להארכה');
        const o=await occurrenceFor(ctx,input.missionId,input.day,session),prior=occurrenceSpan(o),end=instant(input.endAt);
        if(end<=prior.start||!Number.isInteger(input.minMembers)||!Number.isInteger(input.maxMembers)||input.minMembers<1||input.maxMembers<input.minMembers)
          throw error('bad_time','זמן הסיום או מספר המשתתפים אינם תקינים');
        if(prior.end<=now && end>prior.end)throw error('history_protected','לא ניתן להאריך בדיעבד מופע שכבר הסתיים');
        const targets=ctx.rows.filter(r=>!r.cancelled&&r.jobId===o.missionId&&rowDay(r)===o.day);
        const proposed:TimeRange[]=[];
        for(const row of targets){
          const timeline=rowTimeline(row,ctx),span=timelineRange(timeline)!;
          if(end<prior.end&&span.end>end){
            if(row.actualEndAt)throw error('history_protected','לא ניתן לקצר עבודה שכבר תועדה');
            if(span.start<=now&&end<=span.start)throw error('history_protected','שעת הסיום מוחקת עבודה שכבר התחילה');
            await endRow(row,timeline,end,now,session);
            if(span.start<end)proposed.push({start:span.start,end});
          }else if(end>prior.end&&span.end===prior.end&&span.end>now){
            const extension={start:span.start,end};
            validate(ctx,storedJobForOccurrence(o),o.day,row.memberId,{start:Math.max(now,span.start),end},undefined,String(row._id));
            await Assignments.updateOne({_id:row._id},{$set:{timeline:segmentTimeline(timeline,span.start,end),originalTimeline:row.originalTimeline??timeline,locked:true}},{session});
            proposed.push(extension);
          }else proposed.push(span);
        }
        const starts=proposed.map(r=>Math.max(now,r.start)).filter(t=>t<end);
        if(starts.some(t=>proposed.filter(r=>r.start<=t&&t<r.end).length>input.maxMembers))throw error('mission_full','יש לסיים או להסיר שיבוצים לפני הקטנת הכמות');
        await MissionOccurrences.updateOne({_id:o._id},{$set:{endHour:localClock(end),plannedEndAt:new Date(end),minMembers:input.minMembers,maxMembers:input.maxMembers},
          $push:{revisions:{at:new Date(),previousStartAt:o.plannedStartAt,previousEndAt:o.plannedEndAt,minMembers:o.minMembers,maxMembers:o.maxMembers}}},{session});
        return;
      }
      const row=existing(ctx,input.id),timeline=rowTimeline(row,ctx),span=timelineRange(timeline)!;
      const at=instant(input.effectiveAt);
      if(input.action==='cancel'){
        if(span.start<=now)throw error('history_protected','השיבוץ כבר התחיל; יש להשתמש בסיום בפועל');
        await endRow(row,timeline,span.start,now,session);return;
      }
      if(input.action==='finish'){
        if(at>now)throw error('bad_time','סיום בפועל אינו יכול להיות בעתיד');
        if(at<=span.start)throw error('bad_time','שעת הסיום חייבת להיות אחרי ההתחלה');
        if(row.actualEndAt)throw error('history_protected','סיום כבר תועד');
        await endRow(row,timeline,at,now,session);return;
      }
      if(input.action==='replace'){
        if(row.actualEndAt||at<now-60000||at<span.start||at>=span.end||input.memberId===row.memberId)
          throw error('bad_time','יש לבחור זמן החלפה תקין ואדם אחר');
        const o=await occurrenceFor(ctx,row.jobId,rowDay(row),session);
        await createRow(ctx,o,input.memberId,{start:at,end:span.end},session,input.overrideReason,String(row._id));
        await endRow(row,timeline,at,now,session);
        return;
      }
      throw error('invalid','פעולה לא מוכרת');
    });
  } catch(e) {
    if(e instanceof Error && /Transaction numbers are only allowed|replica set|does not support transactions/i.test(e.message))
      throw error('transaction_required','פעולה בטוחה דורשת MongoDB replica set; לא נשמר שינוי');
    throw e;
  } finally { await session.endSession(); }
}

// Import verified historical work or an explicitly designated prepared roster.
export async function importCompletedAssignments(input: unknown, apply: boolean, allowEarlier = false, planDay?:string, advisoryReason?:string, manualSplit=false, acceptOverlap=false) {
  if(!Array.isArray(input)||input.length<1||input.length>400)throw error('invalid','יש לבחור 1–400 שיבוצים');
  if(manualSplit){
    if(input.length!==2||!input[0]||!input[1]||input[0].memberId===input[1].memberId||
      input[0].missionId!==input[1].missionId||input[0].day!==input[1].day||
      instant(input[0].endAt)!==instant(input[1].startAt))throw error('invalid','יש לבחור שני אנשים שונים וחילוף רציף באותו מופע');
  }
  const session=await mongoose.startSession();
  try {
    return await session.withTransaction(async()=>{
      const ctx=await load(session),now=Date.now(),today=dateToDayKey(new Date(now));
      const overlapApproved=allowImportedOverlap(acceptOverlap,manualSplit);
      const preparedMode=planDay!==undefined,planWindow=preparedMode?activePlanWindow(planDay!,now):null;
      if(preparedMode&&!planWindow)throw error('bad_time','יש לבחור יום תכנון שטרם הסתיים');
      const results: import('../../shared/scheduleImport.ts').ImportRowResult[]=[];
      const pending: MissionOccurrence[]=[],creates:Row[]=[],confirms:Row[]=[],locks:Row[]=[];
      const plannedChecks:{index:number;row:Row;occurrence:MissionOccurrence;span:TimeRange}[]=[];
      for(const [index,item] of input.entries()){
        try{
          if(!item||typeof item!=='object'||typeof item.memberId!=='string'||typeof item.missionId!=='string'||typeof item.day!=='string')throw error('invalid','יש להשלים משתמש, משימה ויום');
          const start=instant(item.startAt),end=instant(item.endAt);
          const state=workState(start,end,now);
          const isPlan=preparedMode||(manualSplit&&start>now);
          if(isPlan){
            if(!manualSplit&&!withinPlanWindow(planWindow,start,end))throw error('bad_time','השיבוץ אינו שייך ליום התכנון שנבחר');
            if(item.inProgress===true)throw error('invalid','ייבוא תכנון אינו מאשר עבודה בפועל');
          }else{
            if(!state)throw error('bad_time','יש להזין עבודה שכבר התחילה ושעות תקינות');
            if(state==='in_progress'&&item.inProgress!==true)throw error('bad_time','יש לאשר במפורש שיבוץ שעדיין מתבצע');
            if(state==='completed'&&item.inProgress===true)throw error('bad_time','שעת הסיום כבר עברה; יש לבדוק מחדש');
          }
          const completed=!isPlan&&state==='completed';
          if(!ctx.users.some(u=>u.name===item.memberId))throw error('user_missing','המשתמש אינו קיים');
          let historicalRange:TimeRange|undefined;
          if(item.historicalOccurrence!==undefined){
            if(isPlan||!item.historicalOccurrence||typeof item.historicalOccurrence!=='object')throw error('invalid','שעות מופע היסטורי מותרות רק בתיעוד עבר');
            historicalRange={start:instant(item.historicalOccurrence.startAt),end:instant(item.historicalOccurrence.endAt)};
            if(!validHistoricalOccurrenceRange(item.day,historicalRange.start,historicalRange.end,now)||start<historicalRange.start||end>historicalRange.end)throw error('bad_time','שעות המופע ההיסטורי אינן תקינות או אינן מכסות את השיבוץ');
          }
          const key=occurrenceKey(item.missionId,item.day);
          let o=ctx.occurrences.find(o=>o._id===key);
          if(o?.cancelled)throw error('mission_stopped','מופע המשימה בוטל');
          if(o&&historicalRange){
            const existingRange=occurrenceSpan(o);
            if(existingRange.start!==historicalRange.start||existingRange.end!==historicalRange.end)throw error('history_protected','למופע זה כבר נשמרו שעות אחרות. לא ניתן לשנות אותן דרך הייבוא.');
          }
          if(!o){
            const job=ctx.jobs.find(j=>String(j._id)===item.missionId);
            if(!job||(isPlan?!scheduledDays(job,item.day,item.day).includes(item.day):!historicalDateAllowed(job,item.day,today,allowEarlier)))throw error('mission_day',isPlan?'לא קיימת הגדרת משימה תקפה ליום התכנון':'לא קיימת משימה בתאריך זה; ניתן לאשר שימוש בתבנית ממועד מוקדם יותר');
            o=createOccurrence(job,item.day);
            if(historicalRange){
              if(ctx.rows.some(row=>row.jobId===item.missionId&&rowDay(row)===item.day))throw error('history_protected','כבר קיימים שיבוצים למופע זה; לא ניתן לשנות את שעותיו דרך הייבוא');
              o={...o,startHour:localClock(historicalRange.start),endHour:localClock(historicalRange.end),plannedStartAt:new Date(historicalRange.start),plannedEndAt:new Date(historicalRange.end)};
            }
          }
          const span={start,end},planned=occurrenceSpan(o);
          if(start<planned.start||end>planned.end)throw error('bad_time','השעות מחוץ לטווח המשימה');
          if(manualSplit&&((index===0&&start!==planned.start)||(index===1&&end!==planned.end)))throw error('bad_time','החלוקה חייבת לכסות את מלוא המופע');
          const existingRows=ctx.rows.filter(r=>!r.cancelled&&r.memberId===item.memberId);
          const exact=existingRows.find(r=>{
            if(r.jobId!==o!.missionId||rowDay(r)!==o!.day)return false;
            const range=timelineRange(rowTimeline(r,ctx));
            return range?.start===start&&range.end===end;
          });
          if(exact){
            if(isPlan){
              if(exact.locked){results.push({index,action:'duplicate',message:'השיבוץ הקיים כבר נעול'});continue;}
              // Only lock the exact existing record; preserve actual attendance and all other fields.
              exact.locked=true;locks.push(exact);
              if(start>now)plannedChecks.push({index,row:exact,occurrence:o,span});
              results.push({index,action:'confirm',message:'שיבוץ קיים יינעל ללא שינוי שעות או תיעוד בפועל'});continue;
            }
            const confirmation=confirmationAction(exact,start,end,state!);
            if(confirmation==='conflict')throw error('history_protected','קיים תיעוד בפועל בשעות שונות');
            if(!ctx.occurrences.some(x=>x._id===key)){ctx.occurrences.push(o);pending.push(o);}
            if(confirmation==='duplicate'){if(manualSplit&&!exact.locked){exact.locked=true;locks.push(exact);}results.push({index,action:'duplicate',message:'כבר מתועד'});continue;}
            exact.timeline=rowTimeline(exact,ctx);exact.actualStartAt=new Date(start);
            if(completed)exact.actualEndAt=new Date(end);
            exact.done=completed;exact.locked=true;
            confirms.push(exact);results.push({index,action:'confirm',message:completed?'אימות שיבוץ שהסתיים':'אימות התחלת עבודה בלבד'});continue;
          }
          if(existingRows.some(r=>r.jobId===o!.missionId&&rowDay(r)===o!.day&&timelineRange(rowTimeline(r,ctx))?.start===start))throw error('history_protected','קיים שיבוץ לאותה משימה עם שעת התחלה זהה וסיום שונה');
          const conflicts=existingRows.flatMap(r=>{
            const detail=describeAssignmentOverlap(rowTimeline(r,ctx),span);
            return detail?[`חפיפה עם ${creates.includes(r)?'שורה נוספת בייבוא':'שיבוץ קיים'}: ${detail}`]:[];
          });
          if(conflicts.length&&!overlapApproved)throw error('overlap',conflicts.join('; '));
          const overlapWarning=conflicts.join('; ');
          checkCapacity(ctx,o,span);
          const timeline=segmentTimeline(baseTimeline(o),start,end);
          const row:Row={_id:new mongoose.Types.ObjectId(),memberId:item.memberId,jobId:o.missionId,day:o.day,timeline,segmentKey:timeline.startAt.toISOString(),timestamp:new Date(),...(isPlan?plannedAssignmentFlags():{done:completed,locked:true,actualStartAt:new Date(start),...(completed?{actualEndAt:new Date(end)}:{})})};
          if(!ctx.occurrences.some(x=>x._id===key)){ctx.occurrences.push(o);pending.push(o);}
          if(overlapWarning)row.overrideReason=['ייבוא חפיפה באישור מפורש',overlapWarning,advisoryReason].filter(Boolean).join(' — ');
          creates.push(row);ctx.rows.push(row);
          if(isPlan&&start>now)plannedChecks.push({index,row,occurrence:o,span});
          results.push({index,action:'create',...(overlapWarning?{warning:overlapWarning}:{}),message:isPlan?'שיבוץ מתוכנן ונעול — ללא אימות עבודה בפועל':completed?'שיבוץ עבר חדש':'שיבוץ בעיצומו — סיום מתוכנן בלבד'});
        }catch(e){results.push({index,action:'error',message:e instanceof AssignmentEditError?e.message:'נתונים לא תקינים'});}
      }
      // Check new future work against the complete staged roster, regardless of input order.
      for(const {index,row,occurrence,span} of plannedChecks){
        try{
          const reason=validate(ctx,storedJobForOccurrence(occurrence),occurrence.day,row.memberId,span,advisoryReason,String(row._id));
          if(reason)row.overrideReason=[row.overrideReason,reason].filter(Boolean).join(' — ');
        }catch(e){
          if(!manualSplit&&e instanceof AssignmentEditError&&(isPreparedRosterWarning(e.code)||(overlapApproved&&e.code==='overlap'))){
            results[index]={...results[index],warning:results[index].warning??e.message};
            // Persist the fact that the external roster was accepted despite this warning.
            row.overrideReason=row.overrideReason??['ייבוא תכנון חיצוני מאושר',e.message,advisoryReason].filter(Boolean).join(' — ');
          }else results[index]={index,action:'error',message:e instanceof AssignmentEditError?e.message:'בדיקת התאמה נכשלה'};
        }
      }
      if(!apply||results.some(r=>r.action==='error'))return {rows:results,saved:false};
      if(pending.length)await MissionOccurrences.insertMany(pending,{session});
      if(creates.length)await Assignments.insertMany(creates,{session});
      for(const row of locks)await Assignments.updateOne({_id:row._id},{$set:{locked:true,...(row.overrideReason?{overrideReason:row.overrideReason}:{})}},{session});
      for(const row of confirms)await Assignments.updateOne({_id:row._id},{$set:{timeline:row.timeline,done:row.done,locked:true,actualStartAt:row.actualStartAt,...(row.actualEndAt?{actualEndAt:row.actualEndAt}:{})}},{session});
      return {rows:results,saved:true};
    });
  } finally {await session.endSession();}
}

// Stop all active definitions sharing the selected name and fairness category. Preserve every historical row.
export async function stopMissionSeries(missionId:string):Promise<number>{
  const session=await mongoose.startSession();
  try{
    return await session.withTransaction(async()=>{
      const ctx=await load(session),now=Date.now(),at=new Date(now);
      const chosen=ctx.jobs.find(j=>String(j._id)===missionId);
      if(!chosen)throw error('mission_missing','המשימה אינה קיימת');
      const targets=ctx.jobs.filter(j=>j.name===chosen.name&&j.jobId===chosen.jobId&&!j.stoppedAt);
      if(!targets.length)return 0;
      const ids=new Set(targets.map(j=>String(j._id)));
      // Capture missing occurrences and legacy timelines before changing any definitions.
      for(const row of ctx.rows.filter(r=>ids.has(r.jobId)&&!r.cancelled)){
        const day=rowDay(row),key=occurrenceKey(row.jobId,day);
        let occurrence=ctx.occurrences.find(o=>o._id===key);
        if(!occurrence){
          occurrence=createOccurrence(targets.find(j=>String(j._id)===row.jobId)!,day);
          await MissionOccurrences.create([occurrence],{session});
          ctx.occurrences.push(occurrence);
        }
        const timeline=rowTimeline(row,ctx),span=timelineRange(timeline);
        if(!span)throw error('history_protected','לא ניתן לשחזר שיבוץ קודם');
        if(row.actualEndAt&&span.end>now)throw error('history_protected','קיים תיעוד בפועל החורג ממועד ההפסקה');
        if(span.start>=now){
          await Assignments.updateOne({_id:row._id},{$set:{timeline,originalTimeline:row.originalTimeline??timeline,cancelled:true,locked:true}},{session});
        }else if(span.end>now){
          // Stopping a definition changes the plan; it does not certify that a person actually worked.
          await Assignments.updateOne({_id:row._id},{$set:{timeline:segmentTimeline(timeline,span.start,now),originalTimeline:row.originalTimeline??timeline,done:true,locked:true}},{session});
        }else if(!row.timeline){
          await Assignments.updateOne({_id:row._id},{$set:{timeline}},{session});
        }
      }
      // Materialize a currently active but unassigned occurrence too, so its planned span ends now.
      const today=dateToDayKey(at),prior=new Date(at);prior.setDate(prior.getDate()-1);
      for(const job of targets)for(const day of scheduledDays(job,dateToDayKey(prior),today)){
        const key=occurrenceKey(String(job._id),day);
        if(ctx.occurrences.some(o=>o._id===key))continue;
        const o=createOccurrence(job,day),span=occurrenceSpan(o);
        if(span.start<now&&span.end>now){
          await MissionOccurrences.create([o],{session});ctx.occurrences.push(o);
        }
      }
      for(const o of ctx.occurrences.filter(o=>ids.has(o.missionId)&&!o.cancelled)){
        const span=occurrenceSpan(o);
        if(span.start>=now){
          await MissionOccurrences.updateOne({_id:o._id},{$set:{cancelled:true}},{session});
        }else if(span.end>now){
          await MissionOccurrences.updateOne({_id:o._id},{$set:{plannedEndAt:at,endHour:localClock(now)},$push:{revisions:{at,previousStartAt:o.plannedStartAt,previousEndAt:o.plannedEndAt,minMembers:o.minMembers,maxMembers:o.maxMembers}}},{session});
        }
      }
      await Missions.updateMany({_id:{$in:[...ids]}},{$set:{stoppedAt:at}},{session});
      return targets.length;
    });
  }finally{await session.endSession();}
}


