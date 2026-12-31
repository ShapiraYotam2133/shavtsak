type Bounds={start:number;end:number};
type MissionClocks={startHour:string;endHour:string};
type Snapshot={plannedStartAt:string;plannedEndAt:string};

/** Prefer the stored occurrence over the current recurring template. */
export function manualMissionBounds(mission:MissionClocks,day:string,occurrence?:Snapshot):Bounds {
  if(occurrence)return {start:Date.parse(occurrence.plannedStartAt),end:Date.parse(occurrence.plannedEndAt)};
  const start=new Date(day+'T'+mission.startHour),end=new Date(day+'T'+mission.endHour);
  if(end<=start)end.setDate(end.getDate()+1);
  return {start:start.getTime(),end:end.getTime()};
}

/** An attempt to add to a completed occurrence should open the historical workflow. */
export function defaultManualAction<T extends string>(action:T,bounds:Bounds,now:number):T|'history' {
  return action==='add'&&bounds.end<=now?'history':action;
}

export function manualHistoryState(bounds:Bounds,start:number,end:number,now:number):'completed'|'in_progress'|null {
  if(![bounds.start,bounds.end,start,end,now].every(Number.isFinite)||start>=end||start<bounds.start||end>bounds.end||start>now)return null;
  return end<=now?'completed':'in_progress';
}
