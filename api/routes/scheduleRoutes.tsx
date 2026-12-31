import { liveEdit, importCompletedAssignments } from '../scheduler/liveOperations.ts';
import type { MissionOccurrence } from '../scheduler/missionOccurrence.ts';
import { Router, type Request, type Response } from 'express';
import { Assignments, type AssignmentDocument } from '../db/assignments.ts';
import { Jobs } from '../db/jobs.ts';
import { MissionOccurrences, ensureOccurrence } from '../db/missionOccurrences.ts';
import { effectiveSchedulerJobs, occurrenceKey, schedulerJobForDay } from '../scheduler/missionOccurrence.ts';
import { memberCounts, Missions, type MissionLean } from '../db/missions.ts';
import { MILLISECONDS_IN_AN_HOUR, sendError } from '../globals.ts';
import { AssignmentEditError, AssignmentManager } from '../scheduler/assigmentManager.ts';
import { AVAILABLE_DISTANCE } from '../scheduler/constants.tsx';
import { Member } from '../scheduler/member.ts';
import { MilitaryRanks } from '../db/militaryRanks.ts';
import { Scheduler } from '../scheduler/scheduler.ts';
import { restRules } from '../scheduler/livePlanning.ts';
import { timelineRange, clockRange } from '../scheduler/assignmentTimeline.ts';
import type { SchedulerAssignment, SchedulerJob, SchedulerUser } from '../scheduler/types.ts';
import { RANKS, scheduledDays, type ScheduleData, type ScheduleSlot } from '../../shared/systemTypes.tsx';
import { Users, type UserDocument } from '../db/users.ts';
import { dayKeyToDate, dateToDayKey, shiftDay } from '../globals.ts';
import { planningDayWindow } from '../../shared/planningWindow.ts';

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
//                                               UTILITY FUNCTIONS
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -

// ------------------------------------------------------------
function storedDay(assignment: { day?: string, timestamp: Date }): string {
  if (assignment.day && dayKeyToDate(assignment.day)) return assignment.day;
  const timestamp = assignment.timestamp instanceof Date ? assignment.timestamp : new Date(assignment.timestamp);
  return dateToDayKey(timestamp);
}
// ------------------------------------------------------------

// Read the schedule
const readSchedule = async (): Promise<ScheduleData> => {
  // Get the users, missions and assignments
  const [users, missions, assignments, occurrences] = await Promise.all([
    Users.find().lean(),
    Missions.find().lean(),
    Assignments.find().lean(),
    MissionOccurrences.find().lean(),
  ]);

  // Create names and mission id maps. Assignments store the person's name in memberId.
  const nameMap = new Map(users.map((user) => [user.name, user.name]));
  const missionMap = new Map(missions.map((mission) => [String(mission._id), mission]));

  const occurrenceMap=new Map(occurrences.map(o=>[String(o._id),o]));

  // Create the slots
  const slots: ScheduleSlot[] = assignments.map((assignment) => {
    const mission = missionMap.get(assignment.jobId);
    const span = timelineRange(assignment.timeline) ?? (mission ? clockRange(storedDay(assignment),assignment.startHour || mission.startHour,assignment.endHour || mission.endHour) : null);
    const key=assignment.timeline?.occurrenceKey ?? occurrenceKey(assignment.jobId,storedDay(assignment));
    const snapshot=assignment.timeline??occurrenceMap.get(key);
    // Report the saved policy, never a later change to a recurring template.
    let restPolicy:ScheduleSlot['restPolicy'];
    if(snapshot)try{
      const rules=restRules(snapshot);
      restPolicy={beforeHours:rules.restBeforeHours,afterHours:rules.restAfterHours,advisory:rules.restAdvisory};
    }catch{ /* Missing or invalid policy remains unknown in analysis. */ }

    return {
      id: String(assignment._id),
      jobName: assignment.timeline?.missionName ?? mission?.name ?? '',
      day: storedDay(assignment),
      startHour: assignment.timeline?.startHour ?? (assignment.startHour || mission?.startHour || ''),
      endHour: assignment.timeline?.endHour ?? (assignment.endHour || mission?.endHour || ''),
      occurrenceKey: key,
      restPolicy,
      fairnessJobId: assignment.timeline?.fairnessJobId ?? mission?.jobId,
      cancelled: assignment.cancelled, locked: assignment.locked, overrideReason: assignment.overrideReason,
      actualStartAt: assignment.actualStartAt?.toISOString(), actualEndAt: assignment.actualEndAt?.toISOString(),
      originalStartAt:assignment.originalTimeline?.startAt.toISOString(),originalEndAt:assignment.originalTimeline?.endAt.toISOString(),
      plannedStartAt: span ? new Date(span.start).toISOString() : undefined,
      plannedEndAt: span ? new Date(span.end).toISOString() : undefined,
      jobId: assignment.jobId,
      memberId: assignment.memberId,
      memberName: nameMap.get(assignment.memberId) ?? assignment.memberId ?? null,
      done: assignment.done,
    };
  });

  // Sort the slots by day and start hour
  slots.sort((left, right) => String(left.day).localeCompare(String(right.day)) || left.startHour.localeCompare(right.startHour) || left.jobName.localeCompare(right.jobName, 'he'));

  return {
    slots,
    occurrences: occurrences.map(({ _id, plannedStartAt, plannedEndAt, ...occurrence }) => ({
      ...occurrence, id: _id, plannedStartAt: plannedStartAt.toISOString(), plannedEndAt: plannedEndAt.toISOString(),
    })),
    openings: [],
    impact: { jobCount: slots.length, mean: 0, weight: 0, gap: 0 },
  };
}

// Convert a user to a scheduler user
const toSchedulerUser = (user: UserDocument): SchedulerUser => {
  return {
    name: user.name,
    rank: user.rank,
    qualifications: user.qualifications ?? [],
    statusTimestamp: user.status_timestamp,
    status: user.status === 'miluim' || user.status === 'go' || user.status === 'return' ? user.status : 'home',
    statusHours: user.status_hours ?? 0,
    statusTomorrow: user.status_tomorrow === 'miluim' || user.status_tomorrow === 'go' || user.status_tomorrow === 'return' ? user.status_tomorrow : 'home',
    statusTomorrowHours: user.status_tomorrow_hours,
    statusDayAfterTomorrow: user.status_day_after_tomorrow === 'miluim' || user.status_day_after_tomorrow === 'go' || user.status_day_after_tomorrow === 'return' ? user.status_day_after_tomorrow : 'home',
    statusDayAfterTomorrowHours: user.status_day_after_tomorrow_hours,
  };
}

// Convert a mission to a scheduler job
const toSchedulerJob = (mission: MissionLean, through?: string): SchedulerJob => {
  return {
    id: String(mission._id),
    name: mission.name,
    fairnessJobId: mission.jobId,
    days: mission.stoppedAt ? [] : scheduledDays(mission, undefined, through),
    minMembers: memberCounts(mission)?.minMembers ?? 1,
    startHour: mission.startHour,
    endHour: mission.endHour,
    minRank: mission.minRank,
    maxRank: mission.maxRank,
    qualifications: mission.qualifications ?? [],
    requireBreak: mission.requireBreak !== false,
    restBeforeHours:mission.restBeforeHours, restAfterHours:mission.restAfterHours, restAdvisory:mission.restAdvisory,
    preferLastPatrol: mission.preferLastPatrol === true,
  };
}

// Get the already done assignments
const getDoneAssignments = (assignments: AssignmentDocument[]): SchedulerAssignment[] => {
  const groups = new Map<string, { jobId: string, day: string, rows: AssignmentDocument[] }>();

  // Group the assignments by jobId and day
  for (const assignment of assignments) {
    const day = storedDay(assignment);
    const key = `${assignment.jobId}\0${day}`;
    const group = groups.get(key) ?? { jobId: assignment.jobId, day, rows: [] };

    // Add the assignment to the group
    group.rows.push(assignment);
    groups.set(key, group);
  }

  // Create the done assignments
  const seats: SchedulerAssignment[] = [];
  for (const group of groups.values()) {
    const rows = [...group.rows].sort((left, right) => String(left.memberId).localeCompare(String(right.memberId)));

    // Create the done assignments
    rows.forEach((assignment, slot) => {
      seats.push({
        memberId: assignment.memberId,
        jobId: group.jobId,
        day: group.day,
        slot,
        done: assignment.done,
        startHour: assignment.startHour,
        endHour: assignment.endHour,
        timeline: assignment.timeline,
        cancelled: assignment.cancelled,
      });
    });
  }

  return seats;
}

// Send an assignment edit failure, or the route fallback
const sendAssignmentError = (res: Response, error: unknown, fallback: string): void => {
  if (error instanceof AssignmentEditError) {
    sendError(res, error.status, error.code, error.message);
    return;
  }
  sendError(res, 409, 'assignment_failed', fallback);
}

// Schedule router
const router = Router();

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
//                                               SCHEDULE ROUTES
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -

// Get the schedule
router.get('/', async (_req: Request, res: Response) => {
  try {
    res.json(await readSchedule());
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'schedule_failed', 'טעינת השיבוץ נכשלה');
  }
});

// Create a schedule
router.post('/', async (req: Request, res: Response) => {
  const day = typeof req.query.day === 'string' ? req.query.day : shiftDay(dateToDayKey(new Date()), 1);
  const planningWindow = planningDayWindow(day);
  if (!planningWindow) return sendError(res, 400, 'invalid_day', 'תאריך שיבוץ לא תקין');
  // Get the users, missions, ranks and assignments
  const [users, missions, ranks, assignments, occurrences] = await Promise.all([
    Users.find().lean(),
    Missions.find().lean(),
    MilitaryRanks.find().lean(),
    Assignments.find().lean(),
    MissionOccurrences.find().lean(),
  ]);

  try {
    // Create the jobs
    const jobs = effectiveSchedulerJobs(missions.map((mission) => toSchedulerJob(mission, shiftDay(day,1))), occurrences);
    const doneAssignments = getDoneAssignments(assignments);

    // Use the scheduler to create the schedule
    const {assignments:created, report:metrics} = Scheduler.plan({
      users: users.map((user) => toSchedulerUser(user)),
      jobs,
      ranks: ranks.map((rank) => ({ name: rank.name, rankId: rank.rank_id })),
      doneAssignments,
      planningWindow,
    });
    const report = {...metrics, planningDay:day};

    if(report.restByCategory.length){
      const categories=await Jobs.find().select({name:1}).lean();
      const labels=new Map(categories.map(category=>[String(category._id),category.name]));
      for(const metric of report.restByCategory)metric.label=labels.get(metric.categoryId)??metric.label;
    }
    if (req.query.preview === '1') return res.json({assignmentCount:created.length, day, report});

    // If no assignments were created, return an error
    if (created.length === 0) return res.json({ assignmentCount: 0, day, report });

    // Create the assignments
    const templates = new Map(missions.map(mission => [String(mission._id), mission]));
    const storedOccurrences = new Map<string,MissionOccurrence>(occurrences.map(occurrence => [occurrence._id, occurrence]));
    for (const assignment of created) {
      const key = occurrenceKey(assignment.jobId, assignment.day);
      if (storedOccurrences.has(key)) continue;
      const template = templates.get(assignment.jobId);
      if (!template) throw new Error('Missing mission for occurrence');
      const occurrence = await ensureOccurrence(template, assignment.day);
      const expected = schedulerJobForDay(jobs, assignment.jobId, assignment.day);
      if (!expected || occurrence.startHour !== expected.startHour || occurrence.endHour !== expected.endHour ||
          occurrence.minMembers !== expected.minMembers || occurrence.fairnessJobId !== expected.fairnessJobId ||
          occurrence.minRank !== expected.minRank || occurrence.maxRank !== expected.maxRank ||
          occurrence.requireBreak !== expected.requireBreak || occurrence.preferLastPatrol !== expected.preferLastPatrol ||
          JSON.stringify(occurrence.qualifications) !== JSON.stringify(expected.qualifications)) {
        throw new Error('Occurrence changed during scheduling; retry');
      }
      storedOccurrences.set(key, occurrence);
    }
    await Assignments.insertMany(created.map((assignment) => {
      // Get the mission and the end time
      const occurrence = storedOccurrences.get(occurrenceKey(assignment.jobId, assignment.day));
      if (!occurrence) throw new Error('Missing occurrence for generated assignment');
      const timeline = assignment.timeline;
      const now = new Date();
      return {
        memberId: assignment.memberId,
        jobId: assignment.jobId,
        day: assignment.day,
        done: now.getTime() >= timeline.endAt.getTime(),
        timestamp: now,
        timeline, segmentKey:timeline.startAt.toISOString(), locked:false,
      };
    }));

    // Get the first day of the schedule
    // Return the requested planning day, even when an occurrence spans midnight.

    res.status(201).json({ assignmentCount: created.length, day, report });
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'schedule_failed', 'יצירת השיבוץ נכשלה');
  }
});

// Delete the schedule (deletes tomorrow and the two days after it)
router.delete('/', async (_req: Request, res: Response) => {
  // Get the next 3 days
  const days = [1, 2, 3].map((offset) => {
    const now = new Date();
    const date = new Date(now.getTime() + offset * 24 * MILLISECONDS_IN_AN_HOUR);
    return dateToDayKey(date);
  });

  // Get the from and until dates
  const from = dayKeyToDate(days[0]);
  const until = dayKeyToDate(days[days.length - 1]);

  try {
    await Assignments.updateMany({
      locked: {$ne:true}, cancelled: {$ne:true},
      $or: [
        { day: { $in: days } },
        {
          timestamp: { $gte: from, $lt: until },
          $or: [{ day: { $exists: false } }, { day: null }, { day: '' }],
        },
      ],
      'timeline.startAt': {$gt:new Date()},
    }, {$set:{cancelled:true}});

    const schedule = await readSchedule();
    res.status(200).json(schedule);
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'schedule_failed', 'מחיקת השיבוץ נכשלה');
  }
});

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
//                                           ASSIGNMENTS ROUTES
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// Get the available members (present and free around now ± AVAILABLE_DISTANCE)
router.get('/available', async (_req: Request, res: Response) => {
  try {
    const [users, missions, assignments] = await Promise.all([
      Users.find().lean(),
      Missions.find().lean(),
      Assignments.find().lean(),
    ]);

    const nowMs = Date.now();
    const window = { start: nowMs - AVAILABLE_DISTANCE, end: nowMs + AVAILABLE_DISTANCE };
    const missionById = new Map(missions.map((mission) => [String(mission._id), mission]));

    // Members with an assignment overlapping the window
    const busy = new Set<string>();
    for (const assignment of assignments) {
      if (!assignment.memberId || assignment.cancelled) continue;
      const mission = missionById.get(assignment.jobId);
      const span = timelineRange(assignment.timeline) ?? (mission ? clockRange(
        storedDay(assignment), assignment.startHour || mission.startHour, assignment.endHour || mission.endHour,
      ) : null);
      if (span && span.start < window.end && span.end > window.start) busy.add(assignment.memberId);
    }

    // Present right now and not busy in the ±DISTANCE window
    const availableMembers = users
      .flatMap((user) => {
        if (busy.has(user.name)) return [];
        const rank = RANKS.find((name) => name === user.rank);
        if (!rank) return [];
        try {
          const schedulerUser = toSchedulerUser(user);
          if (!new Member({ ...schedulerUser, rank }, 0).covers({ start: nowMs, end: nowMs + 1 })) return [];
        } catch {
          return [];
        }
        return [{ name: user.name, rank }];
      })
      .sort((left, right) => left.name.localeCompare(right.name, 'he'));

    res.json(availableMembers);
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'available_failed', 'שגיאה בטעינת המשתמשים הפנויים');
  }
});
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -


// Get the fairness table
router.get('/fairness', async (_req: Request, res: Response) => {
  try {
    // Get the users, jobs and assignments (fairness counts)
    const [users,jobs,schedule] = await Promise.all([Users.find().select({name:1}).lean(), Jobs.find().select({name:1}).lean(),readSchedule()]);
    const columns=jobs.map(job=>({id:String(job._id),name:job.name})).sort((a,b)=>a.name.localeCompare(b.name,'he'));
    const metrics=new Map<string,{occurrences:Set<string>;hours:number;confirmed:number}>();
    for(const slot of schedule.slots){
      if(slot.cancelled||!slot.memberId||!slot.fairnessJobId)continue;
      const key=slot.memberId+'\0'+slot.fairnessJobId;
      const m=metrics.get(key)??{occurrences:new Set<string>(),hours:0,confirmed:0};
      m.occurrences.add(slot.occurrenceKey??slot.id??'');
      const hours=(a?:string,b?:string)=>a&&b?Math.max(0,(Date.parse(b)-Date.parse(a))/3600000):0;
      m.hours+=hours(slot.plannedStartAt,slot.plannedEndAt);
      m.confirmed+=hours(slot.actualStartAt,slot.actualEndAt);
      metrics.set(key,m);
    }
    const rows=users.map(user=>{
      const values=columns.map(job=>metrics.get(user.name+'\0'+job.id));
      return {name:user.name,counts:values.map(v=>v?.occurrences.size??0),hours:values.map(v=>v?.hours??0),confirmedHours:values.map(v=>v?.confirmed??0)};
    }).sort((a,b)=>a.name.localeCompare(b.name,'he'));
    res.json({ jobs: columns, rows });
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'fairness_failed', 'טעינת טבלת הצדק נכשלה');
  }
});

// Preview and commit use the same validation in independent transactions.
router.post('/import', async (req: Request,res:Response)=>{
  try {
    const apply=req.body?.apply===true;
    const mode=req.body?.mode??'history';
    if(mode!=='history'&&mode!=='planned'&&mode!=='manualSplit')return sendError(res,400,'invalid','סוג ייבוא לא תקין');
    if(mode==='planned'&&typeof req.body?.planDay!=='string')return sendError(res,400,'invalid_day','יש לבחור יום תכנון');
    if(apply&&req.body?.confirmed!==true)return sendError(res,400,'confirmation_required',mode==='planned'?'יש לאשר שמירת התכנון הנעול':'יש לאשר שהעבודה בוצעה בפועל');
    const reason=typeof req.body?.advisoryReason==='string'?req.body.advisoryReason.trim().slice(0,500):undefined;
    res.json(await importCompletedAssignments(req.body?.rows,apply,(mode==='history'||mode==='manualSplit')&&req.body?.allowEarlier===true,mode==='planned'?req.body.planDay:undefined,mode!=='manualSplit'?reason:undefined,mode==='manualSplit',req.body?.acceptOverlap===true));
  }catch(error){sendAssignmentError(res,error,'ייבוא השיבוצים נכשל; לא נשמר שינוי');}
});

// All live edits are atomic and return the updated schedule.
router.post('/live', async (req: Request,res:Response)=>{
  try {
    if(!req.body || !['add','guest','finish','cancel','replace','lock','occurrence'].includes(req.body.action))
      return sendError(res,400,'invalid','פעולה לא מוכרת');
    await liveEdit(req.body);
    res.json(await readSchedule());
  } catch(error){sendAssignmentError(res,error,'העדכון נכשל; לא נשמר שינוי');}
});

// Create a new assignment
router.post('/assignment/:id', async (req: Request, res: Response) => {
  try {
    // Get all parameters from the request
    const missionId = String(req.params.id || '').trim();
    const dayKey = String(req.body.day || '').trim();
    const day = dayKeyToDate(dayKey);
    const memberId = String(req.body.memberId || '').trim();

    // Validate the parameters
    if (!missionId.match(/^[a-fA-F0-9]{24}$/)) return sendError(res, 404, 'mission_missing', 'המשימה לא נמצאה');
    if (!day) return sendError(res, 400, 'bad_day', 'היום אינו תקין');
    if (!memberId) return sendError(res, 400, 'user_missing', 'המשתמש לא נמצא');

    await liveEdit({action:'add',missionId,day:dayKey,memberId,effectiveAt:new Date().toISOString()});

    // Return the schedule
    const schedule = await readSchedule();

    res.status(201).json(schedule);
  } catch (error) {
    sendAssignmentError(res, error, 'הוספת השיבוץ נכשלה');
  }
});

// Update an assignment
router.patch('/assignment/:id', async (req: Request, res: Response) => {
  try {
    const assignmentId = String(req.params.id || '').trim();
    const memberId = String(req.body.memberId || '').trim();
    const startHour = String(req.body.startHour || '').trim();
    const endHour = String(req.body.endHour || '').trim();

    // Validate the parameters
    if (!assignmentId.match(/^[a-fA-F0-9]{24}$/)) return sendError(res, 404, 'assignment_missing', 'השיבוץ לא נמצא');
    if (!memberId && !startHour && !endHour) return sendError(res, 400, 'user_missing', 'המשתמש לא נמצא');

    return sendError(res,409,'live_edit_required','יש לבצע שינוי דרך ניהול בזמן אמת');
  } catch (error) {
    console.error(error);
    sendAssignmentError(res, error, 'שינוי השיבוץ נכשל');
  }
});

// Delete an assignment
router.delete('/assignment/:id', async (req: Request, res: Response) => {
  try {
    const assignmentId = String(req.params.id || '').trim();

    // Validate the parameters
    if (!assignmentId.match(/^[a-fA-F0-9]{24}$/)) return sendError(res, 404, 'assignment_missing', 'השיבוץ לא נמצא');

    // Get the assignment
    // AssignmentManager validates the assignment and protects already-started work.

    // Delete the assignment
    await liveEdit({action:'cancel',id:assignmentId,effectiveAt:new Date().toISOString()});

    // Return the schedule
    const schedule = await readSchedule();
    res.json(schedule);
  } catch (error) {
    console.error(error);
    sendAssignmentError(res, error, 'מחיקת השיבוץ נכשלה');
    return;
  }
});











// Names that add or change would reject for the chosen seat
router.get('/eligibility', async (req: Request, res: Response) => {
  try {
    const assignmentId = String(req.query.assignmentId || '').trim();
    const jobId = String(req.query.jobId || '').trim();
    const day = String(req.query.day || '').trim();
    const roster = String(req.query.roster || '') === '1';

    // Validate the parameters
    if (assignmentId && !assignmentId.match(/^[a-fA-F0-9]{24}$/))
      return sendError(res, 404, 'assignment_missing', 'השיבוץ לא נמצא');
    if (!assignmentId && !jobId.match(/^[a-fA-F0-9]{24}$/))
      return sendError(res, 404, 'mission_missing', 'המשימה לא נמצאה');

    // Get the blocked names
    const blocked = await AssignmentManager.blockedNames({ jobId, day, assignmentId: assignmentId || null, roster });

    res.json({ blocked });
  } catch (error) {
    sendAssignmentError(res, error, 'בדיקת השיבוץ נכשלה');
  }
});

export default router;


