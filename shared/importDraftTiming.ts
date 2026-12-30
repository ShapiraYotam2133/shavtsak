export type DraftInterval = {start:string;end:string};
type CellTiming = DraftInterval & {task:string};

export const importCellKey = (row:CellTiming):string =>
  JSON.stringify([row.task,row.start,row.end]);

export const validImportInterval = (start:string,end:string):boolean =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start) &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(end) &&
  Number.isFinite(Date.parse(start)) && Number.isFinite(Date.parse(end)) && end>start;

// Only the selected row is moved; source text, chosen assignment and other rows stay intact.
export function retimeImportDraft<T extends CellTiming>(rows:readonly T[], index:number, interval:DraftInterval) {
  const row=rows[index];
  if(!row||!validImportInterval(interval.start,interval.end))return null;
  const updated={...row,start:interval.start,end:interval.end};
  return {
    rows:rows.map((r,i)=>i===index?updated:r),
    previousKey:importCellKey(row),
    nextKey:importCellKey(updated),
  };
}
