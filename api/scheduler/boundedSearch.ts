// An incumbent is always preserved, even when the search budget expires.
export function boundedSearch<T, C>(options: {
  items: readonly T[];
  incumbent: ReadonlyMap<T, C>;
  score: () => number;
  candidates: (item: T) => readonly C[];
  place: (item: T, candidate: C) => void;
  release: (item: T, candidate: C) => void;
  budgetMs: number;
  nodeLimit: number;
  localBudgetMs?: number;
}): { placements: Map<T,C>; complete: boolean; nodes: number; score: number } {
  const deadline = Date.now() + options.budgetMs;
  const selected = new Map<T,C>();
  let best = new Map(options.incumbent);
  for (const [item, candidate] of best) options.place(item, candidate);
  let bestScore = options.score();
  for (const [item, candidate] of best) options.release(item, candidate);
  let nodes = 0;
  // Improve the incumbent directly before exploring whole schedules. This avoids
  // spending the entire bounded search rebuilding a solution that is already full.
  if(options.localBudgetMs&&options.nodeLimit>0&&best.size){
    const localDeadline=Math.min(deadline,Date.now()+options.localBudgetMs);
    const expired=()=>Date.now()>=localDeadline||nodes>=options.nodeLimit;
    const current=new Map(best);
    for(const [item,candidate] of current)options.place(item,candidate);
    try{
      let improved=true;
      while(improved&&!expired()){
        improved=false;
        // Also accept direct additions (coverage always precedes quality).
        for(const item of options.items){
          if(expired())break;
          if(current.has(item))continue;
          const candidate=options.candidates(item)[0];
          if(candidate===undefined)continue;
          options.place(item,candidate);current.set(item,candidate);
          best=new Map(current);bestScore=options.score();nodes++;improved=true;
        }
        for(const [item,old] of current){
          if(expired())break;
          options.release(item,old);
          let winner=old,winnerScore=bestScore;
          for(const candidate of options.candidates(item)){
            if(expired())break;
            if(candidate===old)continue;
            options.place(item,candidate);
            const score=options.score();nodes++;
            options.release(item,candidate);
            if(score<winnerScore-1e-10){winner=candidate;winnerScore=score;}
          }
          options.place(item,winner);
          if(winner!==old){current.set(item,winner);best=new Map(current);bestScore=winnerScore;improved=true;}
        }
        // A two-way exchange can improve quality even when neither individual
        // move is feasible or beneficial while the other assignment remains.
        const pairs=[...current.keys()];
        for(let i=0;i<pairs.length&&!expired();i++){
          for(let j=i+1;j<pairs.length&&!expired();j++){
            const a=pairs[i],b=pairs[j],x=current.get(a)!,y=current.get(b)!;
            if(x===y)continue;
            options.release(a,x);options.release(b,y);
            let accepted=false;
            if(options.candidates(a).includes(y)){
              options.place(a,y);
              if(options.candidates(b).includes(x)){
                options.place(b,x);
                const score=options.score();nodes++;
                if(score<bestScore-1e-10){
                  accepted=true;current.set(a,y);current.set(b,x);
                  best=new Map(current);bestScore=score;improved=true;
                }else options.release(b,x);
              }
              if(!accepted)options.release(a,y);
            }
            if(!accepted){options.place(a,x);options.place(b,y);}
          }
        }
      }
    }finally{for(const [item,candidate] of current)options.release(item,candidate);}
  }
  let complete = true;
  const exhausted = () => nodes >= options.nodeLimit || Date.now() >= deadline;
  const visit = (remaining: readonly T[]) => {
    if (exhausted()) { complete = false; return; }
    nodes++;
    if (selected.size + remaining.length < best.size) return;
    if (selected.size >= best.size) {
      const score = options.score();
      if (selected.size > best.size || score < bestScore - 1e-10) {
        best = new Map(selected);
        bestScore = score;
      }
    }
    if (!remaining.length) return;
    let chosen = remaining[0];
    let candidates = options.candidates(chosen);
    // Minimum remaining values first, with stable ordering for ties.
    for (const item of remaining.slice(1)) {
      if (exhausted()) { complete = false; return; }
      const next = options.candidates(item);
      if (next.length < candidates.length) { chosen = item; candidates = next; }
      if (!candidates.length) break;
    }
    const rest = remaining.filter(item => item !== chosen);
    for (const candidate of candidates) {
      if (exhausted()) { complete = false; return; }
      options.place(chosen,candidate); selected.set(chosen,candidate);
      try { visit(rest); } finally { selected.delete(chosen); options.release(chosen,candidate); }
    }
    // A seat can remain open, but only if a greater or equal coverage is still possible.
    if (selected.size + rest.length >= best.size) visit(rest);
  };
  visit(options.items);
  return { placements: best, complete, nodes, score: bestScore };
}
