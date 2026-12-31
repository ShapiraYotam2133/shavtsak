import { Router } from 'express';
import { Assignments } from '../db/assignments.ts';
import { Jobs } from '../db/jobs.ts';
import { Qualifications } from '../db/qualifications.ts';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { MilitaryRanks } from '../db/militaryRanks.ts';
import { Users, type UserDocuments, type UserDocument } from '../db/users.ts';
import { sendError } from '../globals.ts';
import { normalizePersonAliases } from '../../shared/importMatching.ts';
import { attendanceMinutes } from '../../shared/attendance.ts';
import { type DirectoryUser, type LaterStatus } from '../../shared/systemTypes.tsx';

// Users router
const router = Router();

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
//                                               UTILITY FUNCTIONS
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -

// Map a user to a directory user
const toDirectory = async (user: UserDocuments): Promise<DirectoryUser> => {
  const colors = await rankColors();
  const days = user.days instanceof Map ? Object.fromEntries(user.days) : user.days ?? {};

  return {
    name: user.name,
    aliases: user.aliases ?? [],
    authenticationId: '',
    rank: user.rank ?? null,
    rankColor: user.rank ? colors.get(user.rank) ?? null : null,
    qualifications: user.qualifications ?? [],
    days,
    status: user.status ?? 'home',
    statusHours: user.status_hours ?? 0,
    statusTomorrow: user.status_tomorrow ?? 'home',
    statusTomorrowHours: user.status_tomorrow_hours ?? 0,
    statusDayAfter: user.status_day_after_tomorrow ?? 'home',
    statusDayAfterHours: user.status_day_after_tomorrow_hours ?? 0,
    statusTimestamp: user.status_timestamp ? new Date(user.status_timestamp).toISOString() : null,
  };
};

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
//                                                   USER ROUTES
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -

// Return all users
router.get('/', async (_req, res) => {
  try {
    const users = await Users.find().lean();

    // Generate the current and latest statuses
    let latest: Date | null = null;
    const now = new Date();
    for (const user of users) {
      const raw = user.status_timestamp;
      const stamp = raw == null ? null : new Date(raw);
      if (stamp != null && !Number.isNaN(stamp.getTime()) && (!latest || stamp > latest)) latest = stamp;
    }
    const statusCurrent = latest != null && now < reportDeadline(latest);

    // Map users to sorted directory users
    const directoryUsers = await Promise.all(users
      .map((user) => toDirectory(user as UserDocuments)));
    directoryUsers.sort((left, right) => left.name.localeCompare(right.name, 'he'))

    res.json({ users: directoryUsers, statusCurrent, statusUpdatedAt: latest ? latest.toISOString() : null });
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'users_failed', 'טעינת המשתמשים נכשלה');
  }
});

// Create a user
router.post('/', async (req, res) => {
  try {
    // Read the name
    const name = req.body?.name ?? '';
    if (name === '') return sendError(res, 400, 'name_missing', 'שם חסר');

    // Read the rank
    const rawRank = req.body?.rank;
    const rank = rawRank == null || String(rawRank).trim() === '' ? null : normalizeLabel(String(rawRank));

    // Read qualifications
    const qualifications = req.body?.qualifications ?? [];

    // Create the user
    let aliases: string[];
    try { aliases=normalizePersonAliases(req.body?.aliases??[]); }
    catch { return sendError(res,400,'bad_aliases','יש להזין עד 50 כינויים, כל אחד עד 100 תווים'); }
    const created = await Users.create({ name, rank, qualifications, aliases });

    res.status(201).json(await toDirectory(created as UserDocuments));
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'user_failed', 'יצירת המשתמש נכשלה');
  }
});

// Update a user
router.put('/:name', async (req, res) => {
  try {
    // Read the current name
    const currentName = decodeURIComponent(req.params.name ?? '');
    if (currentName === '') return sendError(res, 404, 'user_missing', 'המשתמש אינו קיים');

    // Read the new name
    const changeName = req.body?.name ?? '';
    if (changeName === '') return sendError(res, 400, 'name_missing', 'שם חסר');

    // Read the rank
    const rawRank = req.body?.rank;
    const rank = rawRank == null || String(rawRank).trim() === '' ? null : normalizeLabel(String(rawRank));

    // Read qualifications
    const qualifications = req.body?.qualifications ?? [];

    let aliases: string[]|undefined;
    try { if(req.body?.aliases!==undefined)aliases=normalizePersonAliases(req.body.aliases); }
    catch { return sendError(res,400,'bad_aliases','יש להזין עד 50 כינויים, כל אחד עד 100 תווים'); }
    // Update the user
    const updatedUser = await Users.findOneAndUpdate(
      { name: currentName },
      { name: changeName, rank, qualifications, ...(aliases===undefined?{}:{aliases}) },
      { returnDocument: 'after', runValidators: true },
    ).lean();

    // Check if the user was found
    if (!updatedUser) return sendError(res, 404, 'user_missing', 'המשתמש אינו קיים');

    // Update the assignments
    if (changeName !== currentName) {
      await Assignments.updateMany({ memberId: currentName }, { $set: { memberId: changeName } });
    }

    res.json(await toDirectory(updatedUser as UserDocuments));
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'user_failed', 'עדכון המשתמש נכשל');
  }
});

// Add a nickname without rewriting a user's rank, qualifications, or attendance.
router.post('/:name/aliases',async(req,res)=>{
  try{
    const name=decodeURIComponent(req.params.name??'');
    let alias:string;
    try{
      const list=normalizePersonAliases([req.body?.alias]);
      if(list.length!==1)throw new Error('empty alias');
      alias=list[0];
    }catch{return sendError(res,400,'bad_aliases','יש להזין כינוי תקין (עד 100 תווים)');}
    const user=await Users.findOne({name}).lean();
    if(!user)return sendError(res,404,'user_missing','המשתמש אינו קיים');
    let aliases:string[];
    try{aliases=normalizePersonAliases([...(user.aliases??[]),alias]);}
    catch{return sendError(res,400,'bad_aliases','ניתן לשמור עד 50 כינויים');}
    // Reject a concurrent change instead of overwriting a different edit.
    const updated=await Users.findOneAndUpdate(
      {name,aliases:user.aliases??{$exists:false}},
      {$set:{aliases}},{returnDocument:'after',runValidators:true}
    ).lean();
    if(!updated)return sendError(res,409,'user_changed','רשימת הכינויים השתנתה. יש לרענן ולנסות שוב.');
    res.json(await toDirectory(updated as UserDocuments));
  }catch(error){console.error(error);sendError(res,500,'user_failed','שמירת הכינוי נכשלה');}
});

// Delete a user and the assignments that point at them.
router.delete('/:name', async (req, res) => {
  try {
    // Read the name
    const name = decodeURIComponent(req.params.name ?? '');
    if (name === '') return sendError(res, 404, 'user_missing', 'המשתמש אינו קיים');

    // Delete the user
    if(await Assignments.exists({memberId:name})) return sendError(res,409,'history_protected','לא ניתן למחוק משתמש שיש לו היסטוריית שיבוצים');
    const removedUser = await Users.findOneAndDelete({ name }).lean();
    if (!removedUser) return sendError(res, 404, 'user_missing', 'המשתמש אינו קיים');

    // Delete the assignments associated with the user


    res.status(204).end();
  } catch (error) {
    console.error(error);
    sendError(res, 500, 'user_failed', 'מחיקת המשתמש נכשלה');
  }
});

// Import דוח 1 that contains statuses for people who already exist
router.post('/statuses', async (req, res) => {
  try {
    const selectedFields = 'name status status_hours status_timestamp status_tomorrow status_tomorrow_hours status_day_after_tomorrow status_day_after_tomorrow_hours'
    const users = await Users.find().select(selectedFields).lean();
    const updates = readStatusRows(req.body?.rows, users, new Date(), req.body?.createMissing === true);
    const known = new Set(users.map(u => u.name));
    const now = new Date();

    // Update the users
    if (updates.length > 0) {
      await Users.bulkWrite(updates.map((item) => ({
        updateOne: {
          filter: { name: item.name },
          upsert: req.body?.createMissing === true,
          update: {
            $set: {
              status: item.status,
              status_hours: item.status_hours,
              status_tomorrow: item.status_tomorrow,
              status_tomorrow_hours: item.status_tomorrow_hours,
              status_day_after_tomorrow: item.status_day_after_tomorrow,
              status_day_after_tomorrow_hours: item.status_day_after_tomorrow_hours,
              status_timestamp: now,
            },
          },
        },
      })));
    }
    res.json({ updated: updates.length, created: updates.filter(u => !known.has(u.name)).length });
  } catch (error) {
    if (error instanceof SheetError) return sendError(res, 400, 'sheet_invalid', error.message);
    sendError(res, 500, 'statuses_failed', 'עדכון הנוכחויות נכשל');
  }
});

// Import users from excel sheet
router.post('/import', async (req, res) => {
  try {
    const [people, ranks, jobs, qualifications] = await Promise.all([
      Users.find().select('name').lean(),
      MilitaryRanks.find().select('name').lean(),
      Jobs.find().select('name').lean(),
      Qualifications.find().select('name').lean(),
    ]);

    const rankByLabel = new Map(ranks.map((rank) => [normalizeLabel(rank.name), rank.name]));
    const jobByLabel = new Map([...jobs, ...qualifications].map((job) => [normalizeLabel(job.name), job.name]));
    const added: string[] = [];
    const knownQualifications = new Set(qualifications.map(q=>normalizeLabel(q.name)));
    if (req.body?.createQualifications === true && Array.isArray(req.body?.rows?.[0])) {
      for (const [i, raw] of req.body.rows[0].entries()) {
        const label = normalizeLabel(cellText(raw));
        if (!label || ['חייל','תפקיד','מספר אישי','שם','הערות'].some(x => label.startsWith(x))) continue;
        if (!knownQualifications.has(label) && req.body.rows.slice(1).some((row: unknown[]) => Array.isArray(row) && markedJob(row[i]))) {
          const name = jobByLabel.get(label) ?? label;
          jobByLabel.set(label,name); added.push(name); knownQualifications.add(label);
        }
      }
    }
    const rows = readImportRows(req.body?.rows, rankByLabel, jobByLabel);
    const known = new Set(people.map((person) => person.name));
    let created = 0;
    let updated = 0;
    const writes: import('mongoose').AnyBulkWriteOperation<UserDocument>[] = [];
    for (const row of rows) {
      if (known.has(row.name)) {
        writes.push({
          updateOne: {
            filter: { name: row.name },
            update: { $set: { rank: row.rank, qualifications: row.qualifications } },
          },
        });
        updated += 1;
        continue;
      }
      writes.push({
        insertOne: {
          document: {
            name: row.name,
            rank: row.rank,
            qualifications: row.qualifications,
            status:'home',status_hours:0,status_timestamp:null,status_tomorrow:'home',status_tomorrow_hours:0,status_day_after_tomorrow:'home',status_day_after_tomorrow_hours:0,
          },
        },
      });
      known.add(row.name);
      created += 1;
    }
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        for (const name of added) await Qualifications.updateOne({name}, {$setOnInsert:{name,english:'imported-'+createHash('sha256').update(name).digest('hex')}},{upsert:true,session});
        if (writes.length > 0) await Users.bulkWrite(writes,{session});
      });
    } finally { await session.endSession(); }
    res.json({ created, updated });
  } catch (error) {
    if (error instanceof SheetError) return sendError(res, 400, 'sheet_invalid', error.message);
    sendError(res, 500, 'import_failed', 'הייבוא נכשל');
  }
});









// Hebrew normalization
const normalizeLabel = (value: string): string => {
  return value.trim().replace(/["'\u05F4\u201C\u201D]/g, '\u05F4');
}

// Get all rank with their colors as map
const rankColors = async (): Promise<Map<string, string | null>> => {
  const ranks = await MilitaryRanks.find().select('name color').lean();
  return new Map(ranks.map((rank) => [rank.name, rank.color || null]));
}













const LATER_STATUS: Record<string, LaterStatus> = {
  'בסיס': 'miluim',
  'בית': 'home',
  'יוצא': 'go',
  'יוצא הביתה': 'go',
  'חוזר': 'return',
  'חוזר לבסיס': 'return',
}

function cellText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

class SheetError extends Error {}

function sheetColumn(header: readonly string[], label: string, from = 0): number {
  const index = header.findIndex((item, column) => column >= from && item.startsWith(label));
  // if (index < 0) sendError(res, 400, 'sheet_invalid', 'הקובץ אינו תקין');
  if (index < 0) throw new SheetError('הקובץ אינו תקין');
  return index;
}

function readPresence<T extends string>(value: unknown, allowed: Record<string, T>, who: string): T {
  const status = allowed[cellText(value)];
  // if (!status) sendError(res, 400, 'status_invalid', `הנוכחות של ${who} אינה תקינה`);
  if (!status) throw new SheetError(`הנוכחות של ${who} אינה תקינה`);
  return status;
}

function readHour(value: unknown, who: string, required: boolean): number {
  const text = cellText(value);
  if (text === '') {
    // if (required) sendError(res, 400, 'hour_missing', `שעת היציאה/חזרה של ${who} חסרה`);
    if (required) throw new SheetError(`שעת היציאה/חזרה של ${who} חסרה`);
    return 0;
  }
  const clock = /^(\d{1,2}):([0-5]\d)(?::00)?$/.exec(text);
  const hour = clock ? Number(clock[1]) + Number(clock[2]) / 60
    : typeof value === 'number' && value > 0 && value < 1 ? value * 24
    : /^\d{1,2}(?:\.\d+)?$/.test(text) ? Number(text) : NaN;
  const minutes = attendanceMinutes(hour);
  if (minutes === null) {
    // sendError(res, 400, 'hour_invalid', `שעת היציאה/חזרה של ${who} אינה תקינה`);
    throw new SheetError(`שעת היציאה/חזרה של ${who} אינה תקינה`);
  }
  return minutes / 60;
}

type StatusUpdate = {
  name: string
  status: LaterStatus
  status_hours: number
  status_tomorrow: LaterStatus
  status_tomorrow_hours: number
  status_day_after_tomorrow: LaterStatus
  status_day_after_tomorrow_hours: number
}

type PreviousStatus = {
  name: string
  status?: string
  status_hours?: number
  status_timestamp?: Date | null
  status_tomorrow?: string
  status_tomorrow_hours?: number
  status_day_after_tomorrow?: string
  status_day_after_tomorrow_hours?: number
}

// Newest דוח 1 stays current until 16:00 on the next calendar day
function reportDeadline(latest: Date): Date {
  return new Date(latest.getFullYear(), latest.getMonth(), latest.getDate() + 1, 16, 0, 0, 0);
}

function calendarOffset(from: Date, to: Date): number {
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime();
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate()).getTime();
  return Math.round((end - start) / 86400000);
}

function plannedHour(status: string | undefined, hour: number | undefined): number | null {
  if (status !== 'go' && status !== 'return') return null;
  if (typeof hour !== 'number' || attendanceMinutes(hour) === null) return null;
  return hour;
}

// Today's column has no hour. The last report stored the leave or return hour for this calendar day.
function hourFromLastReport(person: PreviousStatus, today: Date, status: LaterStatus): number | null {
  if (status !== 'go' && status !== 'return') return 0;
  const stamp = person.status_timestamp;
  if (!stamp) return null;
  const from = stamp instanceof Date ? stamp : new Date(stamp);
  if (Number.isNaN(from.getTime())) return null;
  const offset = calendarOffset(from, today);
  if (offset === 0 && person.status === status) return plannedHour(person.status, person.status_hours);
  if (offset === 1 && person.status_tomorrow === status) return plannedHour(person.status_tomorrow, person.status_tomorrow_hours);
  if (offset === 2 && person.status_day_after_tomorrow === status) return plannedHour(person.status_day_after_tomorrow, person.status_day_after_tomorrow_hours);
  return null;
}

export function readStatusRows(rows: unknown, people: readonly PreviousStatus[], today = new Date(), createMissing = false): StatusUpdate[] {
  if (!Array.isArray(rows) || rows.length === 0 || rows.some((row) => !Array.isArray(row))) {
    // sendError(res, 400, 'sheet_invalid', 'הקובץ אינו תקין');
    throw new SheetError('הקובץ אינו תקין');
  }
  const header = (rows[0] as unknown[]).map(cellText);
  const nameCol = sheetColumn(header, 'חייל');
  const todayCol = sheetColumn(header, 'נוכחות היום');
  const tomorrowCol = sheetColumn(header, 'נוכחות למחר');
  const tomorrowHourCol = sheetColumn(header, 'שעת יציאה/חזרה', tomorrowCol + 1);
  const afterCol = sheetColumn(header, 'נוכחות ליום שאחרי');
  const afterHourCol = sheetColumn(header, 'שעת יציאה/חזרה', afterCol + 1);
  if (tomorrowHourCol >= afterCol) throw new SheetError('חסרה עמודת שעת יציאה/חזרה למחר');
  const todayHourCol = header.findIndex((item, column) => column > todayCol && column < tomorrowCol && item.startsWith('שעת יציאה/חזרה'));
  const byName = new Map(people.map((person) => [person.name, person]));
  const updates: StatusUpdate[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(1) as unknown[][]) {
    const name = cellText(row[nameCol]);
    if (name === '') continue;
    const todayText = cellText(row[todayCol]);
    const tomorrowText = cellText(row[tomorrowCol]);
    const afterText = cellText(row[afterCol]);
    if (todayText === '' && tomorrowText === '' && afterText === '') continue;
    const status = readPresence(todayText, LATER_STATUS, name);
    const statusTomorrow = readPresence(tomorrowText, LATER_STATUS, name);
    const statusAfter = readPresence(afterText, LATER_STATUS, name);
    const person = byName.get(name) ?? (createMissing ? { name } : undefined);
    if (!person) // sendError(res, 400, 'user_missing', `${name} אינו קיים`);
      throw new SheetError(`${name} אינו קיים`);
    if (seen.has(person.name)) // sendError(res, 400, 'user_duplicate', `${name} מופיע יותר מפעם אחת`);
      throw new SheetError(`${name} מופיע יותר מפעם אחת`);
    seen.add(person.name);
    const todayTransition = status === 'go' || status === 'return';
    const todayHour = todayTransition && todayHourCol >= 0
      ? readHour(row[todayHourCol], name, true)
      : hourFromLastReport(person, today, status);
    if (todayHour === null) throw new SheetError(`שעת היציאה/חזרה של ${name} היום חסרה`);
    updates.push({
      name: person.name,
      status,
      status_hours: todayHour,
      status_tomorrow: statusTomorrow,
      status_tomorrow_hours: readHour(row[tomorrowHourCol], name, statusTomorrow === 'go' || statusTomorrow === 'return'),
      status_day_after_tomorrow: statusAfter,
      status_day_after_tomorrow_hours: readHour(row[afterHourCol], name, statusAfter === 'go' || statusAfter === 'return'),
    });
  }
  if (updates.length === 0) throw new SheetError('הקובץ אינו תקין');
  return updates;
}









type UserImportRow = {
  name: string
  rank: string | null
  qualifications: string[]
}

function markedJob(value: unknown): boolean {
  const text = cellText(value).toLowerCase();
  return ['v','✓','✔','x','כן'].includes(text);
}

function readImportRows(
  rows: unknown,
  ranks: ReadonlyMap<string, string>,
  jobs: ReadonlyMap<string, string>,
): UserImportRow[] {
  if (!Array.isArray(rows) || rows.length === 0 || rows.some((row) => !Array.isArray(row))) {
    // sendError(res, 400, 'sheet_invalid', 'הקובץ אינו תקין');
    throw new SheetError('הקובץ אינו תקין');
  }
  const header = (rows[0] as unknown[]).map(cellText);
  const nameCol = sheetColumn(header, 'חייל');
  const rankCol = sheetColumn(header, 'תפקיד');
  const jobCols: { index: number, name: string }[] = [];
  for (let index = 0; index < header.length; index += 1) {
    if (index === nameCol || index === rankCol) continue;
    const label = header[index];
    if (label === '' || label === 'מספר אישי' || label === 'הערות') continue;
    if (!jobs.has(normalizeLabel(label)) && !(rows.slice(1) as unknown[][]).some(row=>markedJob(row[index]))) continue;
    const job = jobs.get(normalizeLabel(label));
    if (!job) // sendError(res, 400, 'job_missing', `המשימה ${label} אינה קיימת`);
      throw new SheetError(`המשימה ${label} אינה קיימת`);
    jobCols.push({ index, name: job ?? '' });
  }
  const imports: UserImportRow[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(1) as unknown[][]) {
    const name = cellText(row[nameCol]);
    if (name === '') continue;
    if (seen.has(name)) // sendError(res, 400, 'user_duplicate', `${name} מופיע יותר מפעם אחת`);
      throw new SheetError(`${name} מופיע יותר מפעם אחת`);
    seen.add(name);
    const rankText = cellText(row[rankCol]);
    let rank: string | null = null;
    if (rankText !== '') {
      rank = ranks.get(normalizeLabel(rankText)) ?? null;
      if (!rank) // sendError(res, 400, 'rank_invalid', `הדרגה של ${name} אינה קיימת`);
        throw new SheetError(`הדרגה של ${name} אינה קיימת`);
    }
    const qualifications = jobCols
      .filter((job) => markedJob(row[job.index]))
      .map((job) => job.name);
    imports.push({ name, rank, qualifications });
  }
  if (imports.length === 0) throw new SheetError('הקובץ אינו תקין');
  return imports;
}




export default router;


