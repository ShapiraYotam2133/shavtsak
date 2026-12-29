import { Schema, model, type Model } from 'mongoose';
import type { AssignmentTimeline } from '../scheduler/assignmentTimeline.ts';

// Assignment doc type
export type AssignmentDocument = {
  memberId: string
  jobId: string
  day?: string
  startHour?: string
  endHour?: string
  done: boolean
  timestamp: Date
  timeline?: AssignmentTimeline
  originalTimeline?: AssignmentTimeline
  segmentKey?: string
  cancelled?: boolean
  locked?: boolean
  overrideReason?: string
  actualStartAt?: Date
  actualEndAt?: Date
};

export type FairnessCount = {
  memberId: string
  jobId: string
  count: number
};

type AssignmentModel = Model<AssignmentDocument> & {
  fairnessCounts(): Promise<FairnessCount[]>
};

const timelineSchema = new Schema<AssignmentTimeline>({
  occurrenceKey: { type: String, required: true },
  missionName: { type: String, required: true },
  fairnessJobId: { type: String, required: true },
  startHour: { type: String, required: true },
  endHour: { type: String, required: true },
  startAt: { type: Date, required: true },
  endAt: { type: Date, required: true },
  requireBreak: { type: Boolean, required: true },
  restBeforeHours:{type:Number,min:0,max:72},restAfterHours:{type:Number,min:0,max:72},restAdvisory:{type:Boolean},
}, { _id: false });

const assignments = new Schema<AssignmentDocument, AssignmentModel>({
  memberId: { type: String, required: true },
  jobId: { type: String, required: true },
  day: { type: String },
  startHour: { type: String },
  endHour: { type: String },
  done: { type: Boolean, required: true, default: false },
  timestamp: { type: Date, required: true, default: Date.now },
  timeline: { type: timelineSchema, default: undefined },
  originalTimeline:{type:timelineSchema,default:undefined},
  segmentKey:{type:String},cancelled:{type:Boolean,default:false},locked:{type:Boolean,default:false},
  overrideReason:{type:String},actualStartAt:{type:Date},actualEndAt:{type:Date},
}, { collection: 'assignments' });

// Indexes
assignments.index({ jobId: 1, day: 1, memberId: 1, segmentKey:1 }, { unique: true, name:"assignment_segment_active_unique", partialFilterExpression:{cancelled:false} });
assignments.index({ day: 1 });
assignments.index({ timestamp: 1 });

// Sparse assignment counts per member and job (via mission.jobId).
assignments.statics.fairnessCounts = function fairnessCounts(): Promise<FairnessCount[]> {
  return this.aggregate<FairnessCount>([
    { $match: { cancelled: { $ne: true } } },
    {
      $lookup: {
        from: 'missions',
        let: { missionId: '$jobId' },
        pipeline: [
          { $match: { $expr: { $eq: [{ $toString: '$_id' }, '$$missionId'] } } },
          { $project: { jobId: 1 } },
        ],
        as: 'mission',
      },
    },
    { $unwind: { path: '$mission', preserveNullAndEmptyArrays: true } },
    { $set: { fairnessJob: { $ifNull: ['$timeline.fairnessJobId', '$mission.jobId'] } } },
    { $match: { fairnessJob: { $exists: true, $ne: null } } },
    { $group: { _id: { memberId: '$memberId', jobId: '$fairnessJob', occurrence: { $ifNull: ['$timeline.occurrenceKey', { $concat: ['$jobId','|',{ $ifNull: ['$day', { $dateToString: { date:'$timestamp',format:'%Y-%m-%d' } }] }] }] } } } },
    {
      $group: {
        _id: { memberId: '$_id.memberId', jobId: '$_id.jobId' },
        count: { $sum: 1 },
      },
    },
    {
      $project: {
        _id: 0,
        memberId: '$_id.memberId',
        jobId: { $toString: '$_id.jobId' },
        count: 1,
      },
    },
  ]);
};

export const Assignments = model<AssignmentDocument, AssignmentModel>('Assignments', assignments);

// Drop the old job+person unique index so the same person can keep a mission on later days.
export async function ensureAssignmentIndexes(): Promise<void> {
  try {
    const indexes = await Assignments.collection.indexes();
    for (const index of indexes) {
      const key = index.key ?? {};
      const fields = Object.keys(key);
      const legacy = index.unique && fields.length === 2 && key.jobId === 1 && key.memberId === 1;
      if (legacy && index.name) await Assignments.collection.dropIndex(index.name);
    }
  } catch {
    // The collection is created when the indexes below are synced.
  }
  await Assignments.syncIndexes();
}
