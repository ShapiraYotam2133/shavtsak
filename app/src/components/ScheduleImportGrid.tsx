import { makeImportGrid, type GridInput } from './scheduleImportGrid.ts'

type DisplayRow = GridInput & { person:string; memberId:string; missionId:string; day:string; roleLabel?:string; excluded?:boolean; sourceText?:string }
const timeLabel=(value:string)=>value.slice(8,10)+'/'+value.slice(5,7)+' '+value.slice(11)

export function ScheduleImportGrid({rows,selected,onSelect,errors,approved}:{rows:DisplayRow[];selected:string|null;onSelect:(key:string)=>void;errors:Set<number>;approved:Set<string>}){
  const {columns,times,invalid}=makeImportGrid(rows)
  if(!rows.length)return null
  return <div className="min-h-[12rem] flex-1 overflow-auto rounded-xl border border-emerald-200">
    <table className="w-full border-collapse text-sm" style={{minWidth:Math.max(360,columns.length*144+140)}}>
      <thead className="sticky top-0 z-10 bg-emerald-50"><tr><th className="sticky right-0 bg-emerald-50 p-2">שעה / תאריך</th>{columns.map((column,i)=><th className="border border-emerald-200 px-3 py-2" key={i}>{column.label}</th>)}</tr></thead>
      <tbody>{times.slice(0,-1).map((start,i)=><tr key={start}>
        <th className="sticky right-0 whitespace-nowrap border border-emerald-200 bg-white px-2 py-3 font-normal"><span dir="ltr">{timeLabel(start)} – {timeLabel(times[i+1])}</span></th>
        {columns.map((column,j)=>{
          const cell=column.cells.find(c=>c.start===start)
          if(!cell)return column.cells.some(c=>c.start<start&&c.end>start)?null:<td key={j} className="border border-emerald-100 bg-stone-50"/>
          const invalid=cell.indices.some(k=>!rows[k].excluded&&(errors.has(k)||(!rows[k].missionId&&(rows[k].person||rows[k].memberId))||(!rows[k].memberId&&rows[k].person)))
          const hasNames=cell.indices.some(k=>!rows[k].excluded&&rows[k].memberId)
          return <td key={j} rowSpan={times.indexOf(cell.end)-i} className="border border-emerald-200 p-1 align-middle">
            <button type="button" aria-pressed={selected===cell.key} onClick={()=>onSelect(cell.key)} className={'flex min-h-16 w-full flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-center '+(selected===cell.key?'ring-2 ring-emerald-600 ':'')+(invalid?'bg-amber-100 text-amber-900':hasNames?'bg-emerald-50 text-emerald-900':'bg-white text-stone-500')}>
              {cell.indices.map(k=><span key={k} className={rows[k].excluded?'line-through text-stone-400':undefined}>{rows[k].roleLabel&&rows[k].roleLabel!==cell.task&&<span className="block text-[11px] font-medium">{rows[k].roleLabel}</span>}{rows[k].excluded?(rows[k].sourceText||rows[k].person||'לא לייבוא'):(rows[k].memberId||rows[k].person||'＋ בחירת עובד')}</span>)}
              {invalid&&<span className="text-xs font-semibold">דורש תיקון</span>}
              {!invalid&&(hasNames||approved.has(cell.key))&&<span className="text-xs font-semibold">{approved.has(cell.key)?'אושר בטיוטה':'מותאם'}</span>}
              {cell.indices.length>1&&<span className="text-xs">עריכת תא</span>}
            </button>
          </td>
        })}
      </tr>)}</tbody>
    </table>
    {!!invalid.length&&<p className="p-2 text-red-700">יש {invalid.length} שורות עם שעות לא תקינות. ניתן לתקן אותן בתצוגת הרשימה.</p>}
  </div>
}


