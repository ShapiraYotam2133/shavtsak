export type RestObservation = {
  categoryId: string;
  label: string;
  durationHours: number;
  beforeHours: number | null;
  afterHours: number | null;
};

// Penalize short gaps relative to shift length; absent recorded neighbors are not measured rest.
export function relativeRestPenalty(durationHours: number, before: number | null, after: number | null): number {
  if (!(durationHours > 0)) return 0;
  if(before===null && after===null)return 0;
  if(before===null || after===null){
    // Use only the recorded side as a partial planning signal, not an observed two-sided ratio.
    const known=Math.max(0,before??after??0);
    return 0.5*durationHours/(durationHours+2*known);
  }
  return durationHours/(durationHours+Math.max(0,before)+Math.max(0,after));
}

export function summarizeRest(observations: readonly RestObservation[]) {
  const groups=new Map<string,RestObservation[]>();
  for(const observation of observations){
    const key=observation.categoryId+'|'+observation.durationHours;
    const group=groups.get(key)??[];
    group.push(observation);groups.set(key,group);
  }
  const avg=(values:number[])=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
  return [...groups.values()].map(group=>{
    const first=group[0];
    const before=group.flatMap(item=>item.beforeHours===null?[]:[item.beforeHours]);
    const after=group.flatMap(item=>item.afterHours===null?[]:[item.afterHours]);
    const both=group.filter(item=>item.beforeHours!==null&&item.afterHours!==null);
    const ratio=avg(both.map(item=>(item.beforeHours!+item.afterHours!)/item.durationHours));
    return {categoryId:first.categoryId,label:first.label,durationHours:first.durationHours,
      assignments:group.length,beforeSamples:before.length,afterSamples:after.length,bothSamples:both.length,
      averageBefore:avg(before),averageAfter:avg(after),ratio};
  });
}
