import type { Opening } from './opening.ts';
import type { Member } from './member.ts';
import type { TimeRange } from './types.ts';

// Eligibility class
export class Eligibility {
  private readonly rankIds: ReadonlyMap<string, number>;

  constructor(rankIds: ReadonlyMap<string, number>) {
    this.rankIds = rankIds;
  }

  // Check if a member is eligible for a given opening
  isAllowed(member: Member, opening: Opening, disregardRest = false): boolean {
    const range = opening.range();

    // Range check
    if (!range || member.occupies(range) || !member.covers(range)) return false;

    // Day check
    if (!member.covers(range)) return false;

    // Rank check
    if (!this.rankAllows(member, opening.minRank, opening.maxRank)) return false;

    // Qualifications check
    if (!this.canPerform(member, opening.minRank, opening.maxRank, opening.qualifications)) return false;

    // Break-required shifts need HOURS_AFTER_ASSIGNMENT rest after they end
    if (!disregardRest && (!this.restAllows(member,range,opening) || member.earlyDepartureConflict(range))) return false;
    return true;
  }

  // Rank range and required qualifications of one mission
  canPerform(member: Member, minRank: string, maxRank: string, qualifications: readonly string[]): boolean {
    return this.rankAllows(member, minRank, maxRank) && this.qualificationsAllow(member, qualifications);
  }

  // Check if a member's rank allows for the opening
  private rankAllows(member: Member, minRank: string, maxRank: string): boolean {
    const minimum = this.rankIds.get(minRank);
    const maximum = this.rankIds.get(maxRank);

    // Minimum and maximum check
    if (minimum === undefined || maximum === undefined || minimum > maximum) return false;

    // Rank check
    return member.rankId >= minimum && member.rankId <= maximum;
  }

  // Check if a member's qualifications allow for the opening
  private qualificationsAllow(member: Member, qualifications: readonly string[]): boolean {
    return qualifications.every((qualification) => member.qualifications.includes(qualification));
  }

  // Rest after a previous break-required shift, and after this one if it requires a break
  private restAllows(member: Member, range: TimeRange, opening: Opening): boolean {
    // Check rest for previous shift
    // Check rest for next shift
    return member.restConflicts(range,opening.rest,opening.jobName).length === 0;
  }
}

