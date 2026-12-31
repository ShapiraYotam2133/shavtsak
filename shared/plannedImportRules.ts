import {planningDayWindow} from './planningWindow.ts';

export type ImportMode='history'|'planned';
export function activePlanWindow(day:string,now:number){
  const window=planningDayWindow(day);
  return window&&Number.isFinite(now)&&window.end>now?window:null;
}
export function withinPlanWindow(window:{start:number;end:number}|null,start:number,end:number):boolean{
  return Boolean(window&&Number.isFinite(start)&&Number.isFinite(end)&&start<end&&start<window.end&&end>window.start);
}
export function plannedAssignmentFlags(){return {done:false,locked:true} as const;}

// Explicit historical clocks may only describe completed work of this occurrence date.
export function validHistoricalOccurrenceRange(day:string,start:number,end:number,now:number):boolean{
  if(![start,end,now].every(Number.isFinite)||start>=end||end>now)return false;
  const d=new Date(start),pad=(v:number)=>String(v).padStart(2,'0');
  const localDay=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
  const next=new Date(start);next.setDate(next.getDate()+1);
  return localDay===day&&end<=next.getTime();
}
