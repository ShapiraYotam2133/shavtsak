import { clockRange } from './assignmentTimeline.ts';
export { clockInstant } from './assignmentTimeline.ts';
import type { TimeRange } from './types.ts';
import {mandatoryDutyRest} from './optimizationQuality.ts';
import { restRules, type RestSettings } from './livePlanning.ts';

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
    readonly absoluteRange?: TimeRange,
    readonly restSettings: RestSettings = {},
  ) {}

  get rest() { return mandatoryDutyRest(this.jobName,restRules({requireBreak:this.requireBreak,...this.restSettings})); }

  range(): TimeRange | null {
    return this.absoluteRange ?? clockRange(this.day, this.startHour, this.endHour);
  }
}
