import mongoose from 'mongoose';
import { Assignments } from './assignments.ts';
import { Jobs } from './jobs.ts';
import { MilitaryRanks } from './militaryRanks.ts';
import { Qualifications } from './qualifications.ts';
import { Users } from './users.ts';
import { Mission, Missions } from './missions.ts';
import { MissionOccurrences } from './missionOccurrences.ts';
import { dateToDayKey, shiftDay } from '../globals.ts';

// Explicit opt-in, exact database name, empty collections only, atomic one-time seed.
// All names and activities are synthetic; no existing seed data is imported.
export async function initializeDemoData() {
  if (process.env.SHAVTSAK_DEMO_INIT !== '1') return;
  if (mongoose.connection.name !== 'test') {
    console.warn('Demo initialization skipped: database must be named test.');
    return;
  }
  const db = mongoose.connection.db;
  if (!db) throw new Error('Database connection unavailable');
  const models = [MilitaryRanks, Jobs, Qualifications, Users, Missions, Assignments, MissionOccurrences];
  const marker = db.collection('demoInitializations');
  if (await marker.findOne({_id:'synthetic-v1'})) {
    console.log('Demo initialization already completed.');
    return;
  }
  for (const model of models) {
    if (await model.exists({})) {
      console.warn('Demo initialization skipped: database already contains application data.');
      return;
    }
  }
  // Create collections and indexes outside the transaction; never drop indexes or documents.
  for (const model of models) {
    await model.createCollection();
    await model.createIndexes();
  }
  try { await db.createCollection('demoInitializations'); }
  catch (error) { if (error?.code !== 48) throw error; }

  const now = new Date();
  const today = dateToDayKey(now);
  const until = shiftDay(today, 2);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      if (await marker.findOne({_id:'synthetic-v1'}, {session})) return;
      for (const model of models) {
        if (await model.exists({}).session(session)) throw new Error('Demo initialization refused: nonempty database');
      }
      await MilitaryRanks.insertMany([
        {name:'חייל',rank:'soldier',rank_id:1,color:'#7dd3fc'},
        {name:'מפקד',rank:'supervisor',rank_id:2,color:'#86efac'},
        {name:'סמל',rank:'sergeant',rank_id:3,color:'#fde047'},
        {name:'מ״מ',rank:'manager',rank_id:4,color:'#c4b5fd'},
      ],{session});
      await Qualifications.insertMany([{name:'מטבח',english:'kitchen'},{name:'מחסן',english:'storage'},{name:'מנהלה',english:'administration'}],{session});
      const jobs = await Jobs.insertMany([{name:'מטבח',weight:1},{name:'מחסן',weight:1},{name:'מנהלה',weight:1}],{session});
      await Users.insertMany(Array.from({length:12},(_,i)=>({
        name:'משתמש דוגמה '+String(i+1).padStart(2,'0'),
        rank:i<8?'חייל':i<10?'מפקד':i===10?'סמל':'מ״מ',
        qualifications:[i%2===0?'מטבח':'מחסן','מנהלה'],
        status:i===11?'home':'miluim',status_hours:0,status_timestamp:now,
        status_tomorrow:i===11?'home':'miluim',status_tomorrow_hours:0,
        status_day_after_tomorrow:i===11?'home':'miluim',status_day_after_tomorrow_hours:0,
      })),{session});
      const base={startDate:today,endDate:until,weekdays:[0,1,2,3,4,5,6],minRank:'חייל',maxRank:'מ״מ',
        requireBreak:true,restBeforeHours:2,restAfterHours:4,restAdvisory:false,preferLastPatrol:false};
      const drafts=[
        {...base,name:'דוגמה – מטבח',jobId:String(jobs[0]._id),startHour:'09:00',endHour:'13:00',minMembers:2,maxMembers:3,qualifications:['מטבח']},
        {...base,name:'דוגמה – מחסן',jobId:String(jobs[1]._id),startHour:'14:00',endHour:'17:00',minMembers:1,maxMembers:2,qualifications:['מחסן']},
        {...base,name:'דוגמה – מנהלה',jobId:String(jobs[2]._id),startHour:'18:00',endHour:'20:00',minMembers:1,maxMembers:2,qualifications:['מנהלה']},
      ];
      await Missions.insertMany(drafts.map(draft=>new Mission(draft).toDocument()),{session});
      await marker.insertOne({_id:'synthetic-v1',createdAt:now},{session});
    });
    console.log('Demo initialization completed: 12 synthetic users, 3 jobs, 3 missions, 4 ranks, 3 qualifications.');
  } finally { await session.endSession(); }
}
