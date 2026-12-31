import { Router, type Response } from 'express';
import mongoose from 'mongoose';
import { expandDailyShifts } from '../../shared/shiftSeries.ts';
import { lockNewMissionMembers, stopMissionSeries } from '../scheduler/liveOperations.ts';
import { AssignmentEditError } from '../scheduler/assigmentManager.ts';
import { Assignments } from '../db/assignments.ts';
import { MissionOccurrences, freezeMissionAssignments } from '../db/missionOccurrences.ts';
import { Jobs } from '../db/jobs.ts';
import { memberCounts, Mission, Missions, type MissionLean } from '../db/missions.ts';
import { MilitaryRanks } from '../db/militaryRanks.ts';
import { sendError, dateToDayKey } from '../globals.ts';
import { clockRange } from '../scheduler/assignmentTimeline.ts';
import { normalizeTaskName } from '../../shared/importMatching.ts';
import { OPEN_ENDED_DATE, scheduledDays, type MissionRecord } from '../../shared/systemTypes.tsx';

// Missions router
const router = Router();

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
//                                               UTILITY FUNCTIONS
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -

// Map a mission to a record
const toRecord = (
  mission: {
    _id: unknown, name: string, jobId: string, oneOff?:boolean, startDate: string, endDate: string, stoppedAt?:Date,
    weekdays: MissionRecord['weekdays'], requiredMembers?: number, minMembers?: number, maxMembers?: number, startHour: string,
    endHour: string, minRank: MissionRecord['minRank'], maxRank: MissionRecord['maxRank'],
    qualifications?: string[], requireBreak: boolean, restBeforeHours?:number, restAfterHours?:number, restAdvisory?:boolean, preferLastPatrol?: boolean
  }): MissionRecord => {
  const counts = memberCounts(mission) ?? { minMembers: 1, maxMembers: 1 };
  return {
    id: String(mission._id),
    name: mission.name,
    jobId: mission.jobId,
    oneOff: mission.oneOff===true,
    startDate: mission.startDate,
    endDate: mission.endDate,
    stoppedAt:mission.stoppedAt?.toISOString(),
    weekdays: mission.weekdays,
    minMembers: counts.minMembers,
    maxMembers: counts.maxMembers,
    startHour: mission.startHour,
    endHour: mission.endHour,
    minRank: mission.minRank,
    maxRank: mission.maxRank,
    qualifications: mission.qualifications ?? [],
    requireBreak: mission.requireBreak,
    restBeforeHours:mission.restBeforeHours,restAfterHours:mission.restAfterHours,restAdvisory:mission.restAdvisory,
    preferLastPatrol: mission.preferLastPatrol === true,
  };
}

// A fairness job must exist, and the minimum rank must sit at or below the maximum
const rejectMission = async (res: Response, mission: Mission): Promise<boolean> => {
  if (!mission.jobId.match(/^[a-fA-F0-9]{24}$/)) {
    sendError(res, 400, 'job_missing', 'התפקיד לא נמצא');
    return true;
  }
  const job = await Jobs.findById(mission.jobId).select({ _id: 1 }).lean();
  if (!job) {
    sendError(res, 400, 'job_missing', 'התפקיד לא נמצא');
    return true;
  }

  const ranks = await MilitaryRanks.find().select({ name: 1, rank_id: 1 }).lean();
  const level = new Map(ranks.map((rank) => [rank.name, rank.rank_id]));
  const min = level.get(mission.minRank);
  const max = level.get(mission.maxRank);
  if (min === undefined || max === undefined) {
    sendError(res, 400, 'rank_missing', 'הדרגה אינה קיימת');
    return true;
  }
  if (min > max) {
    sendError(res, 400, 'bad_rank', 'הדרגה המזערית גבוהה מהמרבית');
    return true;
  }
  return false;
}

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
//                                                MISSION ROUTES
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -

// Return every mission
router.get('/', async (_req, res) => {
  try {
    const missions = await Missions.find().lean();

    // Map missions and sort by name
    const mappedMissions = missions
      .map((mission) => toRecord(mission))
      .sort((l, r) => l.name.localeCompare(r.name, 'he'));

    res.json(mappedMissions);
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'missions_failed', 'טעינת המשימות נכשלה');
  }
});

// Create a fairness category explicitly; no category is inferred from an uploaded file.
router.post('/categories', async (req,res) => {
  const name=typeof req.body?.name==='string'?req.body.name.trim():'';
  if(!name||name.length>100)return sendError(res,400,'invalid','יש להזין שם תפקיד תקין');
  try{
    const job=await Jobs.findOneAndUpdate({name},{$setOnInsert:{name,weight:1}},{upsert:true,returnDocument:'after'});
    res.json({id:String(job!._id),name:job!.name});
  }catch(error){sendError(res,500,'category_failed','יצירת התפקיד נכשלה');}
});

async function missionInput(body:unknown, previous?:MissionLean,session?:mongoose.ClientSession):Promise<Mission>{
  if(!body||typeof body!=='object')throw new TypeError('invalid mission');
  const input:Record<string,unknown>={...(body as Record<string,unknown>),...(previous?.oneOff?{oneOff:true}:{})};
  const name=typeof input.name==='string'?input.name.trim():'';
  const startDate=input.startDate||dateToDayKey(new Date());
  const endDate=input.endDate||OPEN_ENDED_DATE;
  // Validate the non-catalog fields before creating an automatic category.
  const draft=new Mission({...input,name,startDate,endDate,jobId:'000000000000000000000000'});
  const supplied=typeof input.jobId==='string'&&input.jobId.trim()?input.jobId.trim():undefined;
  let jobId=supplied??(previous?.name===draft.name?previous.jobId:undefined);
  if(!jobId){
    const category=await Jobs.findOneAndUpdate({name:draft.name},{$setOnInsert:{name:draft.name,weight:1}},{upsert:true,returnDocument:'after',session});
    if(!category)throw new Error('category failed');
    jobId=String(category._id);
  }
  return new Mission({...input,name,startDate,endDate,jobId});
}

// Create a full daily series atomically; every shift retains the same category and constraints.
router.post('/series', async (req,res) => {
  let session: mongoose.ClientSession | undefined;
  try {
    const prototype=await missionInput(req.body);
    if(prototype.oneOff)return sendError(res,400,'invalid','לא ניתן לשכפל משימה חד-פעמית כסדרה');
    if(await rejectMission(res,prototype))return;
    const windows=expandDailyShifts(prototype.startHour,prototype.endHour);
    if(!windows.length)return sendError(res,400,'invalid_series','משך המשמרת חייב לחלק יממה שלמה (1–12 שעות)');
    if(prototype.weekdays.length!==7)return sendError(res,400,'invalid_series','סדרת משמרות דורשת בחירת כל ימי השבוע');
    const documents=windows.map(window=>new Mission({...prototype.toDocument(),...window}).toDocument());
    session=await mongoose.startSession();
    const created=await session.withTransaction(async()=>{
      for(const document of documents){
        const duplicate=await Missions.exists({stoppedAt:{$exists:false},name:document.name,jobId:document.jobId,startHour:document.startHour,endHour:document.endHour,minRank:document.minRank,maxRank:document.maxRank,startDate:{$lte:document.endDate},endDate:{$gte:document.startDate},weekdays:{$in:document.weekdays}}).session(session!);
        if(duplicate)throw new Error('duplicate_series');
      }
      return Missions.insertMany(documents,{session});
    });
    res.status(201).json(created.map(toRecord));
  }catch(error){
    if(error instanceof Error&&error.message==='duplicate_series')return sendError(res,409,'duplicate_series','כבר קיימת משמרת תואמת בטווח התאריכים; לא נשמרו משמרות');
    sendError(res,400,'series_failed','יצירת סדרת המשמרות נכשלה; לא נשמר שינוי');
  }finally{await session?.endSession();}
});

// A new one-off definition must not bypass an existing occurrence, even one that was cancelled.
async function oneOffConflict(mission:Mission,session?:mongoose.ClientSession):Promise<boolean>{
  const span=clockRange(mission.startDate,mission.startHour,mission.endHour);
  if(!span)throw new TypeError('Invalid one-off interval');
  const nearby=[-1,0,1].map(offset=>{const day=new Date(mission.startDate+'T12:00');day.setDate(day.getDate()+offset);return dateToDayKey(day);});
  const key=normalizeTaskName(mission.name);
  const intersects=(range:{start:number,end:number}|null)=>Boolean(range&&range.start<span.end&&span.start<range.end);
  const occurrences=await MissionOccurrences.find({day:{$in:nearby}}).session(session??null).lean();
  const snapshots=new Set(occurrences.map(o=>o.missionId+'|'+o.day));
  if(occurrences.some(o=>normalizeTaskName(o.name)===key&&intersects({start:new Date(o.plannedStartAt).getTime(),end:new Date(o.plannedEndAt).getTime()})))return true;
  const templates=await Missions.find().session(session??null).lean();
  return templates.some(m=>normalizeTaskName(m.name)===key&&nearby.some(day=>
    !snapshots.has(String(m._id)+'|'+day)&&scheduledDays(m,day,day).includes(day)&&intersects(clockRange(day,m.startHour,m.endHour))));
}

// Create a mission.
router.post('/', async (req, res) => {
  let session:mongoose.ClientSession|undefined;
  try {
    if(req.body?.lockedMembers!==undefined){
      if(req.body?.oneOff!==true||!Array.isArray(req.body.lockedMembers))return sendError(res,400,'invalid','נעילה מראש מותרת במופע חד-פעמי בלבד');
      session=await mongoose.startSession();
      const result=await session.withTransaction(async()=>{
        const mission=await missionInput(req.body,undefined,session);
        const ranks=await MilitaryRanks.find().session(session!).lean();
        const min=ranks.find(r=>r.name===mission.minRank)?.rank_id,max=ranks.find(r=>r.name===mission.maxRank)?.rank_id;
        if(min===undefined||max===undefined||min>max||!await Jobs.exists({_id:mission.jobId}).session(session!))
          throw new AssignmentEditError(400,'invalid','יש לבחור קטגוריה וטווח דרגות תקינים');
        if(await oneOffConflict(mission,session))throw new AssignmentEditError(409,'duplicate_one_off','כבר קיימת משימה או מופע חופף בשם זה');
        const [created]=await Missions.create([mission.toDocument()],{session});
        await lockNewMissionMembers(String(created._id),mission.startDate,req.body.lockedMembers,session!);
        return mission.toJSON(created._id);
      });
      return res.status(201).json(result);
    }
    // Validate the mission
    const mission = await missionInput(req.body);
    if (await rejectMission(res, mission)) return;

    if(mission.oneOff&&await oneOffConflict(mission))return sendError(res,409,'duplicate_one_off','כבר קיימת משימה או מופע חופף בשם זה');
    // Create the mission
    const created = await Missions.create(mission.toDocument());
    res.status(201).json(mission.toJSON(created._id));
  } catch (error) {
    if(error instanceof AssignmentEditError)return sendError(res,error.status,error.code,error.message);
    console.error(error);
    sendError(res, 500, 'mission_failed', 'יצירת המשימה נכשלה');
  }finally{await session?.endSession();}
});

// Update a mission by id.
router.put('/:id', async (req, res) => {
  try {
    const missionId = String(req.params.id || '').trim();
    if (!missionId.match(/^[a-fA-F0-9]{24}$/)) return sendError(res, 404, 'mission_missing', 'המשימה אינה קיימת');

    // Validate the mission
    const previous = await Missions.findById(missionId).lean();
    if (!previous) return sendError(res, 404, 'mission_missing', 'המשימה אינה קיימת');
    if(previous.stoppedAt)return sendError(res,409,'mission_stopped','משימה שהופסקה נשמרת בהיסטוריה; יש ליצור משימה חדשה');
    const mission = await missionInput(req.body,previous);
    if (await rejectMission(res, mission)) return;

    // Preserve legacy assignment clocks and the occurrence definition before changing the recurrence.
    await freezeMissionAssignments(previous);

    // Update the mission
    const updated = await Missions.findByIdAndUpdate(missionId, mission.toDocument(), { new: true, runValidators: true }).lean();

    // Check if the mission was updated
    if (!updated) return sendError(res, 404, 'mission_missing', 'המשימה אינה קיימת');
    res.json(toRecord(updated));
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'mission_failed', 'עדכון המשימה נכשלה');
  }
});

// Stop the selected category/name without deleting its completed history.
router.post('/:id/stop',async(req,res)=>{
  const id=String(req.params.id??'');
  if(!/^[a-fA-F0-9]{24}$/.test(id))return sendError(res,400,'mission_missing','המשימה אינה קיימת');
  try{
    const count=await stopMissionSeries(id);
    res.json({stopped:count});
  }catch(error){
    sendError(res,409,'stop_failed',error instanceof Error&&error.name==='AssignmentEditError'?error.message:'הפסקת המשימה נכשלה; לא נשמר שינוי');
  }
});

// Delete a mission and its assignments
router.delete('/:id', async (req, res) => {
  try {
    const missionId = String(req.params.id || '').trim();
    if (!missionId.match(/^[a-fA-F0-9]{24}$/)) return sendError(res, 404, 'mission_missing', 'המשימה אינה קיימת');

    // Until occurrence cancellation is implemented, prevent cascading deletion of existing work.
    const [hasAssignments, hasOccurrences] = await Promise.all([
      Assignments.exists({ jobId: missionId }), MissionOccurrences.exists({ missionId }),
    ]);
    if (hasAssignments || hasOccurrences) return sendError(res, 409, 'mission_has_history', 'לא ניתן למחוק משימה שיש לה שיבוצים או מופעים שמורים');

    // Delete the mission
    const removed = await Missions.findByIdAndDelete(missionId).lean();
    if (!removed) return sendError(res, 404, 'mission_missing', 'המשימה אינה קיימת');

    // Existing assignment rows are never cascade-deleted by this route.
    res.status(204).end();
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'mission_failed', 'מחיקת המשימה נכשלה');
  }
});

export default router;

