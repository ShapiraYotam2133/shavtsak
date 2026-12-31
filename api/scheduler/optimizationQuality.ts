import {normalizeTaskName} from '../../shared/importMatching.ts';

const clamp=(n:number)=>Math.max(0,Math.min(1,n));
export const isRestCreditTask=(name:string)=>['כרמל ב','מפקד כרמל ב'].includes(normalizeTaskName(name));

// Separate high-burden categories from their ordinary mission totals.
export function priorityCategory(name:string,startHour:string):string|undefined {
  const key=normalizeTaskName(name);
  const command=key.startsWith('מפקד ');
  const base=command?key.slice('מפקד '.length):key;
  const role=command?'lead':'member';
  if(base==='כרמל א')return 'long-standby:'+role;
  const hour=Number(startHour.slice(0,2));
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(startHour)||!(hour>=21||hour<5))return;
  if(/^סיור(?:\s|$|[-–])/.test(base))return 'night-patrol:'+role;
  if(/^(?:שג|תפוז|שמירה)(?:$|\s|[-–])/.test(base))return 'night-watch:'+role;
}

// The 33% target is relative to the highest count. A difference of one
// is unavoidable when distributing small integer totals; it is not a violation.
export function excessCountGap(values:readonly number[]):number {
  if(values.length<2)return 0;
  const max=Math.max(...values),min=Math.min(...values);
  return clamp((max-min-Math.max(1,max/3))/Math.max(1,max));
}
export function normalizedSpread(values:readonly number[]):number {
  if(values.length<2)return 0;
  const mean=values.reduce((a,b)=>a+b,0)/values.length;
  const max=Math.max(1,...values);
  return clamp(Math.sqrt(values.reduce((a,b)=>a+(b-mean)**2,0)/values.length)/max);
}
export function countPenalty(values:readonly number[]):number {
  return .35*normalizedSpread(values)+.65*excessCountGap(values);
}
export function balancedRestPenalty(ratios:readonly number[]):number {
  if(!ratios.length)return 0;
  // Penalize every short gap, especially the worst quarter, rather than
  // allowing unusually long rest to compensate for exhausted members.
  const penalties=ratios.map(r=>2/(2+Math.max(0,r))).sort((a,b)=>b-a);
  const mean=(values:readonly number[])=>values.reduce((a,b)=>a+b,0)/values.length;
  return .5*mean(penalties)+.5*mean(penalties.slice(0,Math.max(1,Math.ceil(penalties.length/4))));
}
