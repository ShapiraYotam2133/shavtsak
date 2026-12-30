import { Schema, model } from 'mongoose';
import { Assignments } from './assignments.ts';
import { dayKeyToDate, dateToDayKey } from '../globals.ts';
import { makeAssignmentTimeline } from '../scheduler/assignmentTimeline.ts';
import { createOccurrence, occurrenceKey, type MissionOccurrence } from '../scheduler/missionOccurrence.ts';
import type { StoredJob } from '../scheduler/types.ts';

const schema = new Schema<MissionOccurrence>({
  _id: { type: String, required: true },
  missionId: { type: String, required: true, index: true },
  day: { type: String, required: true, index: true },
  name: { type: String, required: true },
  fairnessJobId: { type: String, required: true },
  startHour: { type: String, required: true },
  endHour: { type: String, required: true },
  minMembers: { type: Number, required: true },
  maxMembers: { type: Number, required: true },
  minRank: { type: String, required: true },
  maxRank: { type: String, required: true },
  qualifications: { type: [String], default: [] },
  requireBreak: { type: Boolean, required: true },
  restBeforeHours:{type:Number,min:0,max:72},restAfterHours:{type:Number,min:0,max:72},restAdvisory:{type:Boolean,default:false},
  revisions:{type:[new Schema({at:Date,previousStartAt:Date,previousEndAt:Date,minMembers:Number,maxMembers:Number},{_id:false})],default:undefined},
  preferLastPatrol: { type: Boolean, default: false },
  plannedStartAt: { type: Date, required: true },
  plannedEndAt: { type: Date, required: true },
  cancelled: {type:Boolean,default:false},
}, { collection: 'missionOccurrences' });

export const MissionOccurrences = model<MissionOccurrence>('MissionOccurrences', schema);

export async function ensureOccurrence(job: StoredJob, day: string): Promise<MissionOccurrence> {
  const candidate = createOccurrence(job, day);
  // Built-in unique _id prevents duplicate occurrences even without optional production indexes.
  const stored = await MissionOccurrences.findOneAndUpdate(
    { _id: candidate._id }, { $setOnInsert: candidate }, { upsert: true, new: true, runValidators: true },
  ).lean();
  if (!stored) throw new Error('Could not persist occurrence');
  return stored;
}

// Materialize existing assigned dates before the recurrence definition is changed.
// Rows that already have a timeline are left untouched. No historical attendance is inferred.
export async function freezeMissionAssignments(job: StoredJob): Promise<void> {
  const rows = await Assignments.find({ jobId: String(job._id) }).lean();
  const occurrences = new Map<string, MissionOccurrence>();
  for (const row of rows) {
    const fallback = row.timestamp instanceof Date ? row.timestamp : new Date(row.timestamp);
    const day = row.day && dayKeyToDate(row.day) ? row.day :
      Number.isFinite(fallback.getTime()) ? dateToDayKey(fallback) : '';
    if (!day) throw new Error('Legacy assignment has no recoverable day');
    const key = occurrenceKey(String(job._id), day);
    let occurrence = occurrences.get(key);
    if (!occurrence) {
      occurrence = await ensureOccurrence(job, day);
      occurrences.set(key, occurrence);
    }
    if (row.timeline) continue;
    const timeline = makeAssignmentTimeline({
      missionId: occurrence.missionId, day, missionName: occurrence.name,
      fairnessJobId: occurrence.fairnessJobId, startHour: row.startHour || occurrence.startHour,
      endHour: row.endHour || occurrence.endHour, requireBreak: occurrence.requireBreak,
      restBeforeHours:occurrence.restBeforeHours,restAfterHours:occurrence.restAfterHours,restAdvisory:occurrence.restAdvisory,
    });
    await Assignments.updateOne({
      _id: row._id, $or: [{ timeline: { $exists: false } }, { timeline: null }],
    }, { $set: { timeline } });
  }
}
