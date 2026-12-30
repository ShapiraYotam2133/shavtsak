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
}): { placements: Map<T,C>; complete: boolean; nodes: number; score: number } {
  const deadline = Date.now() + options.budgetMs;
  const selected = new Map<T,C>();
  let best = new Map(options.incumbent);
  for (const [item, candidate] of best) options.place(item, candidate);
  let bestScore = options.score();
  for (const [item, candidate] of best) options.release(item, candidate);
  let nodes = 0;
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
