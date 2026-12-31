import {normalizeTaskName} from './importMatching.ts';

// A narrow, directional exception. The inverse remains subject to the
// patrol recovery minimum. This is permission, not an optimization reward.
export function allowsDirectOfficerToMorning(prior:string,end:number,next:string,start:number):boolean {
  if(end!==start||normalizeTaskName(prior)!=='קצין מוצב')return false;
  const d=new Date(start);
  if(d.getHours()!==5||d.getMinutes()!==0||d.getSeconds()!==0||d.getMilliseconds()!==0)return false;
  return /^סיור(?:\s|$|[-–])/.test(normalizeTaskName(next).replace(/^מפקד /,''));
}
