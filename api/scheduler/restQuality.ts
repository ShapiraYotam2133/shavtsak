export type RestObservation = {
  categoryId: string;
  label: string;
  durationHours: number;
  beforeHours: number | null;
  afterHours: number | null;
  requiredBeforeHours?: number;
  requiredAfterHours?: number;
};

// Compare the mean of the ratios directly. The monotonic transform keeps the
// rest component bounded without clipping improvements above the reference value.
export function restRatio(durationHours: number, beforeHours: number, afterHours: number): number {
  if (!(durationHours > 0)) return 0;
  return (Math.max(0,beforeHours)+Math.max(0,afterHours))/durationHours;
}

export function meanRestRatio(ratios: readonly number[]): number | null {
  return ratios.length ? ratios.reduce((sum, ratio)=>sum+ratio,0)/ratios.length : null;
}

export function relativeRestPenalty(meanRatio: number | null): number {
  return meanRatio===null ? 0 : 2/(2+Math.max(0,meanRatio));
}

export function summarizeRest(observations: readonly RestObservation[]) {
  const groups=new Map<string,RestObservation[]>();
  for(const observation of observations){
    const key=[observation.categoryId,observation.durationHours,observation.requiredBeforeHours??null,observation.requiredAfterHours??null].join('|');
    const group=groups.get(key)??[];
    group.push(observation);groups.set(key,group);
  }
  const avg=(values:number[])=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
  return [...groups.values()].map(group=>{
    const first=group[0];
    const before=group.flatMap(item=>item.beforeHours===null?[]:[item.beforeHours]);
    const after=group.flatMap(item=>item.afterHours===null?[]:[item.afterHours]);
    const both=group.filter(item=>item.beforeHours!==null&&item.afterHours!==null);
    const ratio=meanRestRatio(both.map(item=>restRatio(item.durationHours,item.beforeHours!,item.afterHours!)));
    const requiredBefore=first.requiredBeforeHours??null;
    const requiredAfter=first.requiredAfterHours??null;
    const matchesDuration=(required:number|null)=>required!==null&&required>0&&Math.abs(required-first.durationHours)<1e-6;
    return {categoryId:first.categoryId,label:first.label,durationHours:first.durationHours,
      requiredBefore,requiredAfter,focus:matchesDuration(requiredBefore)&&matchesDuration(requiredAfter),
      minBefore:before.length?Math.min(...before):null,minAfter:after.length?Math.min(...after):null,
      beforeMeetingMinimum:requiredBefore===null?null:before.filter(hours=>hours+1e-6>=requiredBefore).length,
      afterMeetingMinimum:requiredAfter===null?null:after.filter(hours=>hours+1e-6>=requiredAfter).length,
      assignments:group.length,beforeSamples:before.length,afterSamples:after.length,bothSamples:both.length,
      averageBefore:avg(before),averageAfter:avg(after),ratio};
  });
}

