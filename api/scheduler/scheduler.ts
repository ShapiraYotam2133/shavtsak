import { openingWindow } from '../../shared/planningWindow.ts';
import { RANKS } from '../../shared/systemTypes.tsx';
import { dayTimeToMiliseconds, rankLevels, shiftDay } from '../globals.ts';
import { meanRestRatio, restRatio, summarizeRest } from './restQuality.ts';
import {balancedRestPenalty,countPenalty,normalizedSpread,priorityCategory,isRestCreditTask,priorityPressure,qualityWeights,weightedQuality} from './optimizationQuality.ts';
import { boundedSearch } from './boundedSearch.ts';
import { Eligibility } from './eligibility.ts';
import { Fairness } from './fairness.ts';
import { Member } from './member.ts';
import { Opening } from './opening.ts';
import { makeAssignmentTimeline, timelineRange, clockRange } from './assignmentTimeline.ts';
import { localClock, missingSpans, segmentTimeline } from './livePlanning.ts';
import { schedulerJobForDay } from './missionOccurrence.ts';
import type {
  ScheduledAssignment, SchedulerAssignment, SchedulerInput, SchedulerJob, TimeRange,
} from './types.ts';

type Placement = {
  member: Member,
  opening: Opening,
  range: NonNullable<ReturnType<Opening['range']>>,
  assignment: ScheduledAssignment
};

type EmptyOpening = {
  opening: Opening,
  range: NonNullable<ReturnType<Opening['range']>>
};

type PatrolSeat = {
  member: Member
  end: number
  block: string
  slot: number
};

// Scheduler class
export class Scheduler {
  // Create a new schedule
  static create(input: SchedulerInput): ScheduledAssignment[] {
    return Scheduler.plan(input).assignments;
  }

  static plan(input: SchedulerInput) {
    const fairness = new Fairness();  // Fairness object
    const rankIds = rankLevels(input.ranks);  // Map of rank names to their levels
    const members = Scheduler.members(input.users, rankIds);  // Array of members objects

    const eligibility = new Eligibility(rankIds);  // Eligibility object
    const horizon = Scheduler.horizonOf(members);  // Set of days
    const openings = Scheduler.openSlots(input.jobs, horizon, input.doneAssignments, input.now ?? Date.now(), input.planningWindow);  // Array of openings

    // Generate a map for all members that can perform the missions
    const availabilityMap = Scheduler.availableMembersForJobMap(members, input.jobs, eligibility);

    // Credit the done assignments
    Scheduler.creditDone(members, input.jobs, input.doneAssignments);
    const scarcity = Scheduler.slotScarcity(members, openings, eligibility);
    Scheduler.sortOpenings(openings, scarcity);

    // Create the schedule
    const incumbent = Scheduler.fill(openings, availabilityMap, eligibility, fairness, input.jobs, input.doneAssignments, members);
    return Scheduler.improve(input, openings, incumbent, rankIds, eligibility, fairness);
  }

  private static improve(
    input: SchedulerInput, openings: readonly Opening[], incumbent: readonly ScheduledAssignment[],
    rankIds: ReadonlyMap<string, number>, eligibility: Eligibility, fairness: Fairness,
  ) {
    const members = Scheduler.members(input.users, rankIds);
    Scheduler.creditDone(members, input.jobs, input.doneAssignments);
    const cohorts = Scheduler.availableMembersForJobMap(members, input.jobs, eligibility);
    const byName = new Map(members.map(member => [member.name, member]));
    const bySlot = new Map(openings.map(opening => [Scheduler.slotKey(opening.jobId, opening.day, opening.slot), opening]));
    const chosen = new Map<Opening, Member>();
    const original = new Map<Opening, Member>();
    for (const item of incumbent) {
      const opening = bySlot.get(Scheduler.slotKey(item.jobId,item.day,item.slot));
      const member = byName.get(item.memberId);
      if (opening && member) original.set(opening,member);
    }
    // Keep dependent handovers and their predecessor rows fixed until the dependency model is explicit.
    const dependencies = input.jobs.some(job => job.preferLastPatrol);
    const fixed = (opening: Opening) => dependencies && (opening.preferLastPatrol || opening.jobName.startsWith('סיור -'));
    const place = (opening: Opening, member: Member) => {
      member.credit(opening.fairnessJobId,opening.range()!,opening.requireBreak,{...opening.rest,missionName:opening.jobName,startHour:opening.startHour,occurrenceKey:opening.jobId+'|'+opening.day});
      chosen.set(opening,member);
    };
    const release = (opening: Opening, member: Member) => {
      member.release(opening.fairnessJobId,opening.range()!);
      chosen.delete(opening);
    };
    const movable = openings.filter(opening => !fixed(opening));
    const baseline = new Map<Opening, Member>();
    for (const [opening,member] of original) {
      if (!fixed(opening)) baseline.set(opening,member);
    }
    // Compare members who could actually cover at least one of today's openings.
    // A person absent for the entire relevant shift is not a current peer.
    const comparable=new Map<string,Set<Member>>();
    const priorityCohorts=new Map<string,Set<Member>>();
    for(const opening of openings){
      const range=opening.range();
      if(!range)continue;
      const qualified=(cohorts.get(opening.fairnessJobId)??[]).filter(m=>m.covers(range)&&eligibility.canPerform(m,opening.minRank,opening.maxRank,opening.qualifications));
      const group=comparable.get(opening.fairnessJobId)??new Set<Member>();
      const key=priorityCategory(opening.jobName,opening.startHour);
      for(const m of qualified)group.add(m);
      comparable.set(opening.fairnessJobId,group);
      if(key){
        const set=priorityCohorts.get(key)??new Set<Member>();
        for(const m of qualified)set.add(m);
        priorityCohorts.set(key,set);
      }
    }
    // Fix weights against the saved history, before placing ANY generated seats.
    // Recomputing weights for each candidate would make plans incomparable.
    const pressure=Math.max(0,...[...priorityCohorts].map(([key,g])=>priorityPressure([...g].map(m=>m.priorityCountOf(key)))));
    const weights=qualityWeights(pressure);
    for(const [opening,member] of original)if(fixed(opening))place(opening,member);
    // Overall hours are compared within peers with the same current eligible categories.
    const hourCohorts=new Map<string,Member[]>();
    for(const m of members){
      const profile=[...comparable].filter(([,group])=>group.has(m)).map(([id])=>id).sort().join('|');
      if(!profile)continue;
      const group=hourCohorts.get(profile)??[];
      group.push(m);hourCohorts.set(profile,group);
    }
    const mean=(values:readonly number[])=>values.length?values.reduce((a,b)=>a+b,0)/values.length:0;
    const observedRest = () => [...chosen].map(([opening,member])=>{
      const range=opening.range()!;
      const neighbors=member.nearestShift(range);
      return {categoryId:opening.fairnessJobId,label:opening.jobName,durationHours:(range.end-range.start)/3600000,
        requiredBeforeHours:opening.rest.restBeforeHours,requiredAfterHours:opening.rest.restAfterHours,
        beforeHours:neighbors.previous?(range.start-neighbors.previous.end)/3600000:null,
        afterHours:neighbors.nextStart!==null?(neighbors.nextStart-range.end)/3600000:null};
    });
    // When a neighbor is unknown, use the available planning horizon as a
    // planning-only boundary. The measured report still excludes that side.
    const bounds = new Map(members.map(member=>{
      const first=member.horizon[0],last=member.horizon.at(-1);
      return [member,{start:first?dayTimeToMiliseconds(first,'00:00'):null,end:last?dayTimeToMiliseconds(shiftDay(last,1),'00:00'):null}] as const;
    }));
    const restSamples = () => [...chosen].filter(([opening])=>!isRestCreditTask(opening.jobName)).map(([opening,member])=>{
      const range=opening.range()!;
      const neighbors=member.nearestShift(range,true);
      const boundary=bounds.get(member);
      const before=(range.start-(neighbors.previous?.end??boundary?.start??range.start))/3600000;
      const after=((neighbors.nextStart??boundary?.end??range.end)-range.end)/3600000;
      // Cap the planning credit to avoid rewarding a distant historic shift or
      // absent time as if it were unlimited rest. Both sides are evaluated.
      const duration=(range.end-range.start)/3600000;
      return {duration,before:Math.max(0,Math.min(24,before)),after:Math.max(0,Math.min(24,after)),requiredBefore:Math.max(opening.rest.restBeforeHours,neighbors.previous?.restAfterHours??0),requiredAfter:Math.max(opening.rest.restAfterHours,neighbors.nextBeforeHours)};
    });
    const planningRestRatio=()=>meanRestRatio(restSamples().map(s=>restRatio(s.duration,s.before,s.after)));
    const metrics = () => {
      const samples=restSamples();
      const rest = balancedRestPenalty(samples.flatMap(s=>[2*Math.max(0,s.before-s.requiredBefore)/s.duration,2*Math.max(0,s.after-s.requiredAfter)/s.duration]));
      const hours = mean([...hourCohorts.values()].filter(g=>g.length>1).map(g=>normalizedSpread(g.map(m=>m.workHours()))));
      const ordinary = [...comparable].filter(([,g])=>g.size>1).map(([id,g])=>countPenalty([...g].map(m=>m.countOf(id))));
      const priority = [...priorityCohorts].filter(([,g])=>g.size>1).map(([key,g])=>countPenalty([...g].map(m=>m.priorityCountOf(key))));
      const priorityPenalty=priority.length ? .5*mean(priority)+.5*Math.max(...priority) : 0;
      const ordinaryPenalty=ordinary.length ? .5*mean(ordinary)+.5*Math.max(...ordinary) : 0;
      const priorityShare=.55+.35*pressure;
      const count = priority.length ? (1-priorityShare)*ordinaryPenalty+priorityShare*priorityPenalty : ordinaryPenalty;
      return { rest, hours, count };
    };
    const score = () => weightedQuality(metrics(),weights);
    const search = boundedSearch({
      items:movable, incumbent:baseline, score, place, release,
      candidates:opening => fairness.rank(cohorts.get(opening.fairnessJobId)??[], Scheduler.eligibleFor(opening,cohorts,eligibility),opening.fairnessJobId,isRestCreditTask(opening.jobName)?null:opening.range(),priorityCategory(opening.jobName,opening.startHour)),
      budgetMs:8000, nodeLimit:25000, localBudgetMs:3000,
    });
    for (const [opening,member] of search.placements) place(opening,member);
    const assignments = [...chosen].map(([opening,member])=>Scheduler.assignmentOf(member,opening));
    const unfilled = openings.filter(opening=>!chosen.has(opening)).map(opening=>{
      const range=opening.range()!;
      const qualified = members.filter(member=>eligibility.canPerform(member,opening.minRank,opening.maxRank,opening.qualifications));
      const present = qualified.filter(member=>member.covers(range));
      const free = present.filter(member=>!member.occupies(range));
      const viable = free.filter(member=>eligibility.isAllowed(member,opening));
      const candidates = free.map(member=>{
        const prior=member.nearestShift(range).previous;
        const rest=member.restConflicts(range,opening.rest,opening.jobName);
        return {name:member.name, hoursSincePrevious:prior?(range.start-prior.end)/3600000:null,
          missingBefore:Math.max(0,...rest.filter(r=>r.side==='before').map(r=>r.missingHours)),
          missingAfter:Math.max(0,...rest.filter(r=>r.side==='after').map(r=>r.missingHours)),
          earlyDeparture:member.earlyDepartureConflict(range)};
      }).sort((a,b)=>(b.hoursSincePrevious??-1)-(a.hoursSincePrevious??-1));
      return {jobId:opening.jobId,jobName:opening.jobName,day:opening.day,startHour:localClock(range.start),endHour:localClock(range.end),
        reason:!qualified.length?'qualification':!present.length?'presence':!free.length?'overlap':viable.length?'search':'rest',
        candidates:candidates.slice(0,3)};
    });
    const quality=metrics();
    return {assignments, report:{required:openings.length,filled:assignments.length,unfilled,
      exhaustive:search.complete&&!dependencies,dependenciesPreserved:dependencies, nodes:search.nodes,
      timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
      score: weightedQuality(quality,weights), quality, optimizationWeights:weights, priorityPressure:pressure, planningRestRatio:planningRestRatio(), restByCategory:summarizeRest(observedRest())}};
  }

  // Return the eligible members for an opening
  private static eligibleFor(opening: Opening, availabilityMap: ReadonlyMap<string, Member[]>, eligibility: Eligibility, _isBias = false): Member[] {
    const mappedMembers = availabilityMap.get(opening.fairnessJobId) ?? [];
    return mappedMembers.filter((m) => eligibility.isAllowed(m, opening) && m.covers(opening.range()!));
  }

  // Create an assignment for a member
  private static assignmentOf(member: Member, opening: Opening): ScheduledAssignment {
    const range=opening.range()!;
    // Base clocks provide a valid template; the absolute segment is authoritative.
    const timeline=segmentTimeline(makeAssignmentTimeline({missionId:opening.jobId,day:opening.day,missionName:opening.jobName,fairnessJobId:opening.fairnessJobId,startHour:"00:00",endHour:"00:00",requireBreak:opening.requireBreak,...opening.rest}),range.start,range.end);
    return {
      timeline,
      memberId: member.name,
      jobId: opening.jobId,
      day: opening.day,
      slot: opening.slot,
      done: false,
      eligibilitySnapshot: {
        rank: member.rank,
        qualifications: [...member.qualifications],
        dayStatus: 'miluim',
        weight: member.weight,
      },
    };
  }

  // Fill the openings
  private static fill(
    openings: readonly Opening[], availabiltyMap: ReadonlyMap<string, Member[]>,
    eligibility: Eligibility, fairness: Fairness,
    jobs: readonly SchedulerJob[], doneAssignments: readonly SchedulerAssignment[],
    members: readonly Member[],
  ): ScheduledAssignment[] {
    // Array of placed members
    const placed: Placement[] = [];

    // Set of filled slots
    const filled = new Set<string>();

    // People already on a סיור block, finished rows first and new placements as they happen
    const patrolIds = new Set(jobs.filter((job) => job.name.startsWith('סיור -')).map((job) => job.id));
    const patrolSeats: PatrolSeat[] = [];
    const memberByName = new Map(members.map((member) => [member.name, member]));
    for (const assignment of doneAssignments) {
      if(assignment.cancelled) continue;
      if (!patrolIds.has(assignment.jobId)) continue;
      const member = memberByName.get(assignment.memberId);
      const job = schedulerJobForDay(jobs, assignment.jobId, assignment.day);
      if (!member || !job) continue;
      const range = timelineRange(assignment.timeline) ?? new Opening(
        job.id, job.name, assignment.day, assignment.slot,
        assignment.startHour || job.startHour,
        assignment.endHour || job.endHour,
        job.minRank, job.maxRank, job.qualifications, job.requireBreak,
        job.fairnessJobId, job.preferLastPatrol,
      ).range();
      if (!range) continue;
      patrolSeats.push({ member, end: range.end, block: `${job.id}|${assignment.day}`, slot: assignment.slot });
    }

    const rememberPatrol = (member: Member, opening: Opening, end: number) => {
      if (!patrolIds.has(opening.jobId)) return;
      patrolSeats.push({ member, end, block: `${opening.jobId}|${opening.day}`, slot: opening.slot });
    };

    const forgetPatrol = (opening: Opening, member: Member) => {
      const index = patrolSeats.findIndex((seat) => seat.member === member && seat.block === `${opening.jobId}|${opening.day}` && seat.slot === opening.slot);
      if (index >= 0) patrolSeats.splice(index, 1);
    };

    // Members of the סיור block that ended most recently before this seat starts
    const lastPatrol = (opening: Opening): Member[] => {
      const start = opening.range()?.start;
      if (start == null) return [];
      let bestEnd = -1;
      let bestBlock = '';
      for (const seat of patrolSeats) {
        if (seat.end > start || seat.end < bestEnd) continue;
        bestEnd = seat.end;
        bestBlock = seat.block;
      }
      if (!bestBlock) return [];
      return patrolSeats
        .filter((seat) => seat.block === bestBlock)
        .sort((left, right) => left.slot - right.slot)
        .map((seat) => seat.member);
    };

    // Placement helper function
    const place = (member: Member, opening: Opening, range: NonNullable<ReturnType<Opening['range']>>) => {
      // Credit the member
      member.credit(opening.fairnessJobId, range, opening.requireBreak, {...opening.rest,missionName:opening.jobName,startHour:opening.startHour,occurrenceKey:opening.jobId+"|"+opening.day});

      // Create an assignment for the member
      const assignment = Scheduler.assignmentOf(member, opening);

      placed.push({ member, opening, range, assignment });
      filled.add(Scheduler.slotKey(opening.jobId, opening.day, opening.slot));
      rememberPatrol(member, opening, range.end);
    };

    // Drop a generated placement and free the member
    const unplace = (placement: Placement): void => {
      placement.member.release(placement.opening.fairnessJobId, placement.range);
      const index = placed.indexOf(placement);
      if (index >= 0) placed.splice(index, 1);
      filled.delete(Scheduler.slotKey(placement.opening.jobId, placement.opening.day, placement.opening.slot));
      forgetPatrol(placement.opening, placement.member);
    };

    // Rank members who can take this seat now. No reserve or starve filter.
    const rankedEligible = (opening: Opening, range: EmptyOpening['range']): Member[] => {
      const cohort = availabiltyMap.get(opening.fairnessJobId) ?? [];
      const eligible = Scheduler.eligibleFor(opening, availabiltyMap, eligibility);
      return fairness.rank(cohort, eligible, opening.fairnessJobId, isRestCreditTask(opening.jobName)?null:range,priorityCategory(opening.jobName,opening.startHour));
    };

    // True when this member could take the opening if their current seat were released
    const canTakeIfReleased = (placement: Placement, opening: Opening): boolean => {
      placement.member.release(placement.opening.fairnessJobId, placement.range);
      try {
        return Scheduler.eligibleFor(opening, availabiltyMap, eligibility).includes(placement.member);
      } finally {
        placement.member.credit(placement.opening.fairnessJobId, placement.range, placement.opening.requireBreak,{...placement.opening.rest,missionName:placement.opening.jobName,startHour:placement.opening.startHour,occurrenceKey:placement.opening.jobId+"|"+placement.opening.day});
      }
    };

    // Move one placed member onto an empty seat when their old seat can be refilled
    const repairOne = (holes: EmptyOpening[]): boolean => {
      for (let holeIndex = 0; holeIndex < holes.length; holeIndex += 1) {
        const hole = holes[holeIndex];
        const donors = placed.filter((placement) => canTakeIfReleased(placement, hole.opening));
        const uniqueDonors: Member[] = [];
        for (const donor of donors) {
          if (!uniqueDonors.includes(donor.member)) uniqueDonors.push(donor.member);
        }

        const cohort = availabiltyMap.get(hole.opening.fairnessJobId) ?? [];
        const order = fairness.rank(cohort, uniqueDonors, hole.opening.fairnessJobId, isRestCreditTask(hole.opening.jobName)?null:hole.range,priorityCategory(hole.opening.jobName,hole.opening.startHour));

        for (const member of order) {
          for (const placement of donors) {
            if (placement.member !== member || placement.opening.preferLastPatrol) continue;

            unplace(placement);
            const replacement = rankedEligible(placement.opening, placement.range).find((candidate) => candidate !== member);
            const stillFree = Scheduler.eligibleFor(hole.opening, availabiltyMap, eligibility).includes(member);

            if (!replacement || !stillFree) {
              place(member, placement.opening, placement.range);
              continue;
            }

            place(replacement, placement.opening, placement.range);
            place(member, hole.opening, hole.range);
            holes.splice(holeIndex, 1);
            return true;
          }
        }
      }

      return false;
    };

    // Starvation helper function
    const starvesLater = (member: Member, opening: Opening, range: NonNullable<ReturnType<Opening['range']>>, index: number) => {
      const before = openings.slice(index + 1).map((later) => Scheduler.eligibleFor(later, availabiltyMap, eligibility).length);
      member.credit(opening.fairnessJobId, range, opening.requireBreak, {...opening.rest,missionName:opening.jobName,startHour:opening.startHour,occurrenceKey:opening.jobId+"|"+opening.day});

      // Check if the member starves later
      const starved = openings.slice(index + 1).some((later, offset) => (
        before[offset] > 0 && Scheduler.eligibleFor(later, availabiltyMap, eligibility).length === 0
      ));

      member.release(opening.fairnessJobId, range);
      return starved;
    };

    // Ranking helper function
    const orderedFor = (opening: Opening, range: NonNullable<ReturnType<Opening['range']>>, index: number) => {
      // Create all eligible members for the opening
      const mappedMembers = availabiltyMap.get(opening.fairnessJobId) ?? [];
      const eligible = Scheduler.eligibleFor(opening, availabiltyMap, eligibility);

      // Rank the members
      let ranked = fairness.rank(mappedMembers, eligible, opening.fairnessJobId, isRestCreditTask(opening.jobName)?null:range,priorityCategory(opening.jobName,opening.startHour));

      // Filter the members that are not reserved
      const reserved = ranked.filter((member) => !openings.slice(index + 1).some((later) => {
        const laterKey = Scheduler.slotKey(later.jobId, later.day, later.slot);
        if (filled.has(laterKey)) return false;

        const laterEligible = Scheduler.eligibleFor(later, availabiltyMap, eligibility);
        return laterEligible.length === 1 && laterEligible[0] === member;
      }));

      // Create the pool of members to choose from
      const pool = reserved.length > 0 ? reserved : ranked;

      // Filter the members that will not starve later
      const openLater = pool.filter((member) => !starvesLater(member, opening, range, index));

      return openLater.length > 0 ? openLater : pool;
    };

    // First fill of openings. Flagged seats wait until סיור has been placed.
    const emptyOpenings: EmptyOpening[] = [];
    const fillSeat = (opening: Opening, index: number) => {
      const range = opening.range();
      if (!range) return;

      // Choose the first member from the ranked pool
      let chosen = orderedFor(opening, range, index)[0];

      // Prefer someone from the סיור block that just ended
      if (opening.preferLastPatrol) {
        const taken = new Set(
          placed
            .filter((item) => item.opening.jobId === opening.jobId && item.opening.day === opening.day)
            .map((item) => item.member.name),
        );
        const eligible = Scheduler.eligibleFor(opening, availabiltyMap, eligibility, true);
        const biased = lastPatrol(opening).find((member) => !taken.has(member.name) && eligible.includes(member));
        chosen = biased ?? chosen;
      }

      if (!chosen) {
        console.log('no chosen members for opening', opening.jobName, opening.day, index);
        emptyOpenings.push({ opening, range });
      }
      else place(chosen, opening, range);
    };

    for (const [index, opening] of openings.entries()) {
      if (!opening.preferLastPatrol) fillSeat(opening, index);
    }
    for (const [index, opening] of openings.entries()) {
      if (opening.preferLastPatrol) fillSeat(opening, index);
    }

    // Repair empty openings. Each pass fills one hole, and only when the opened seat is refilled.
    let guard = emptyOpenings.length;
    while (guard > 0 && emptyOpenings.length > 0) {
      guard -= 1;
      if (!repairOne(emptyOpenings)) break;
    }

    return placed.map((item) => item.assignment);
  }

  // Get all members
  private static members(
    users: SchedulerInput['users'], rankIds: ReadonlyMap<string, number>
  ): Member[] {
    const members: Member[] = [];

    // Create the members
    for (const user of users) {
      // Check if the user is schedulable
      const rank = RANKS.find((name) => name === user.rank);
      if (!rank) continue;

      // Get the rank ID
      const rankId = rankIds.get(rank);
      if (rankId === undefined) continue;

      // Create the member object
      const member = new Member({
        name: user.name,
        rank,
        qualifications: user.qualifications,
        statusTimestamp: user.statusTimestamp,
        status: user.status,
        statusHours: user.statusHours,
        statusTomorrow: user.statusTomorrow,
        statusTomorrowHours: user.statusTomorrowHours,
        statusDayAfterTomorrow: user.statusDayAfterTomorrow,
        statusDayAfterTomorrowHours: user.statusDayAfterTomorrowHours,
      }, rankId);
      members.push(member);
    }
    return members;
  }

  // Get sorted array of openings
  private static openSlots(
    jobs: readonly SchedulerJob[], horizon: ReadonlySet<string>,
    doneAssignments: readonly SchedulerAssignment[], now:number, selection?:TimeRange,
  ): Opening[] {
    // Set of keys for filled slots
    const openings: Opening[] = [];
    for (const job of jobs) {
      const numOfRequiredMembers = Math.max(0, Math.floor(job.minMembers));
      // Iterate over the days
      for (const day of [...new Set(job.days)].sort()) {
        // Check if in the horizon
        if (!selection && !horizon.has(day) && day >= [...horizon].sort()[0]) continue;
        const planned = job.plannedStartAt && job.plannedEndAt ?
          {start:new Date(job.plannedStartAt).getTime(),end:new Date(job.plannedEndAt).getTime()} :
          clockRange(day,job.startHour,job.endHour);
        if (!planned) continue;
        if(!selection && !horizon.size)continue;
        const window=openingWindow(planned,selection,now);
        if(!window)continue;
        const coverage=doneAssignments.filter(a=>!a.cancelled && a.jobId===job.id && a.day===day)
          .flatMap(a=>{const span=timelineRange(a.timeline)??clockRange(day,a.startHour||job.startHour,a.endHour||job.endHour);return span?[span]:[];});
        // Iterate over the slots
        const missing=missingSpans(window,coverage,numOfRequiredMembers);
        for (const [slot,span] of missing.entries()) {
          if(selection && span.start>=selection.end)continue;
          // Check if the slot is filled
          // Create the opening
          openings.push(new Opening(job.id,job.name,day,slot,localClock(span.start),localClock(span.end),
            job.minRank,job.maxRank,job.qualifications,job.requireBreak,job.fairnessJobId,job.preferLastPatrol,span,job));
        }
      }
    }
    return openings;
  }

  // Sort the openings by scarcity
  private static sortOpenings(openings: Opening[], scarcity: ReadonlyMap<string, number>): void {
    openings.sort((open_l, open_r) => {
      // Get the scarcity of the left and right openings
      const scar_l = scarcity.get(Scheduler.slotKey(open_l.jobId, open_l.day, open_l.slot)) ?? 0;
      const scar_r = scarcity.get(Scheduler.slotKey(open_r.jobId, open_r.day, open_r.slot)) ?? 0;

      // If the scarcity is different, sort by scarcity
      if (scar_l !== scar_r) return scar_l - scar_r;

      // If the day is different, sort by day
      if (open_l.day !== open_r.day) return open_l.day < open_r.day ? -1 : 1;

      // If the start hour is different, sort by start hour
      if (open_l.startHour !== open_r.startHour) return open_l.startHour < open_r.startHour ? -1 : 1;

      // If the job name is different, sort by job name
      const name = open_l.jobName.localeCompare(open_r.jobName, 'he');
      if (name !== 0) return name;

      // Last resort: sort by slot
      return open_l.slot - open_r.slot;
    });
  }

  // Credit the done assignments
  private static creditDone(
    members: readonly Member[], jobs: readonly SchedulerJob[],
    doneAssignments: readonly SchedulerAssignment[]
  ): void {
    const memberById = new Map(members.map((member) => [member.name, member]));

    for (const assignment of doneAssignments) {
      if(assignment.cancelled) continue;
      // Get the member
      const member = memberById.get(assignment.memberId);
      if (!member) continue;

      if (assignment.timeline) {
        const snapshot=schedulerJobForDay(jobs,assignment.jobId,assignment.day);
        // Use the persisted occurrence clock, when available, to classify a split handover.
        const startHour=snapshot?.plannedStartAt?localClock(new Date(snapshot.plannedStartAt).getTime()):assignment.timeline.startHour;
        member.credit(assignment.timeline.fairnessJobId, timelineRange(assignment.timeline), assignment.timeline.requireBreak, {...assignment.timeline,startHour,occurrenceKey:assignment.timeline.occurrenceKey});
        continue;
      }
      // Get the job
      const job = schedulerJobForDay(jobs, assignment.jobId, assignment.day);
      if (!job) continue;

      // Get the range
      const range = new Opening(
        job.id, job.name, assignment.day, assignment.slot,
        assignment.startHour || job.startHour,
        assignment.endHour || job.endHour,
        job.minRank, job.maxRank, job.qualifications, job.requireBreak,
        job.fairnessJobId, job.preferLastPatrol,
      ).range();

      // Credit the member
      member.credit(job.fairnessJobId, range, job.requireBreak, {...job,missionName:job.name,startHour:job.startHour,occurrenceKey:job.id+"|"+assignment.day});
    }
  }

  // Key creator for a slot
  private static slotKey(jobId: string, day: string, slot: number): string {
    return `${jobId}|${day}|${slot}`;
  }

  // Get the horizon of all members
  private static horizonOf(members: readonly Member[]): Set<string> {
    const days = new Set<string>();
    for (const member of members) {
      for (const day of member.horizon) days.add(day);
    }
    return days;
  }

  // Get the scarcity of the slots
  private static slotScarcity(
    members: readonly Member[], openings: readonly Opening[], eligibility: Eligibility,
  ): Map<string, number> {
    const counts = new Map<string, number>();

    // Count the number of members that can perform the openings
    for (const opening of openings) {
      let count = 0;
      for (const member of members)
        if (eligibility.isAllowed(member, opening)) count += 1;

      counts.set(Scheduler.slotKey(opening.jobId, opening.day, opening.slot), count);
    }
    return counts;
  }

  // Generate a map for all members that can perform the missions
  private static availableMembersForJobMap(
    members: readonly Member[], jobs: readonly SchedulerJob[], eligibility: Eligibility,
  ): Map<string, Member[]> {
    const missions = new Map<string, SchedulerJob[]>();

    // Create the missions map
    for (const job of jobs) {
      const list = missions.get(job.fairnessJobId) ?? [];

      list.push(job);
      missions.set(job.fairnessJobId, list);
    }

    // Create available members for each mission
    const availableMape = new Map<string, Member[]>();
    for (const [jobId, list] of missions) {
      // Filter the members that can't perform the mission
      const memberFiltered = members.filter((member) => {
        const memberCanPerform = list.some((mission) => (
          eligibility.canPerform(member, mission.minRank, mission.maxRank, mission.qualifications)
        ));

        return member.inMiluim && memberCanPerform;
      });

      availableMape.set(jobId, memberFiltered);
    }

    return availableMape;
  }
}



