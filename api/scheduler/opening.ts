import { clockRange } from './assignmentTimeline.ts';
export { clockInstant } from './assignmentTimeline.ts';
import type { TimeRange } from './types.ts';

// One member-sized place on one job and day.
export class Opening {
  constructor(
    readonly jobId: string,
    readonly jobName: string,
    readonly day: string,
    readonly slot: number,
    readonly startHour: string,
    readonly endHour: string,
    readonly minRank: string,
    readonly maxRank: string,
    readonly qualifications: readonly string[],
    readonly requireBreak: boolean,
    readonly fairnessJobId: string,
    readonly preferLastPatrol = false,
  ) {}

  range(): TimeRange | null {
    return clockRange(this.day, this.startHour, this.endHour);
  }
}
