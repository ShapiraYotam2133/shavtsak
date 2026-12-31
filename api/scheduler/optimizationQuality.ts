import {normalizeTaskName} from '../../shared/importMatching.ts';
import type {RestRules} from './livePlanning.ts';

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

// Minimum recovery is a feasibility rule, never a term the optimizer can trade away.
// Preserve stricter configured minima; the named rest duty is the explicit exception.
export function mandatoryDutyRest(name:string,rules:RestRules):RestRules {
  if(isRestCreditTask(name))return {restBeforeHours:0,restAfterHours:0,restAdvisory:false};
  const base=normalizeTaskName(name).replace(/^מפקד /,'');
  const minimum=/^סיור(?:\s|$|[-–])/.test(base)?8:
    base==='כרמל א'||/^(?:שג|תפוז|שמירה)(?:$|\s|[-–])/.test(base)?4:0;
  if(!minimum)return rules;
  return {restBeforeHours:Math.max(minimum,rules.restBeforeHours),restAfterHours:Math.max(minimum,rules.restAfterHours),restAdvisory:false};
}

// A one-third excess of 1/6 (4 vs 2) already shifts the balance appreciably.
// Keep positive weights for both recovery and workload balance even at maximum pressure.
export function priorityPressure(counts:readonly number[]):number {
  return clamp(4*excessCountGap(counts));
}
export function qualityWeights(pressure:number) {
  const p=clamp(pressure);
  return {rest:.5-.35*p,hours:.3-.15*p,count:.2+.5*p};
}
export function weightedQuality(quality:{rest:number;hours:number;count:number},weights:ReturnType<typeof qualityWeights>):number {
  return quality.rest*weights.rest+quality.hours*weights.hours+quality.count*weights.count;
}

