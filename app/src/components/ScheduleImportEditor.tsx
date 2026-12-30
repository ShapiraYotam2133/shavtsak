import { useState } from 'react'
import type { DirectoryUser, MissionRecord, ScheduleData } from '@shared/systemTypes.tsx'
import { scheduledDays } from '@shared/systemTypes.tsx'
import { readFirstSheet } from '@shared/excelFuncs.ts'
import type { ScheduleImportRow, ScheduleImportResult } from '@shared/scheduleImport.ts'
import { request } from '../../services/api.ts'
import { getSchedule } from '../../services/scheduleService.tsx'
import type { DetectedRow } from './scheduleImage.ts'
import { makeImportGrid, missionInterval, missionMatches, normalized } from './scheduleImportGrid.ts'
import { ScheduleImportGrid } from './ScheduleImportGrid.tsx'

type Draft = DetectedRow & { missionId:string; memberId:string; day:string }
const field='w-full rounded-lg border border-emerald-200 bg-white p-2 text-sm'
const btn='rounded-xl bg-emerald-700 px-4 py-2 text-white disabled:opacity-40'
const missionLabel=(m:MissionRecord)=>m.name+' · '+m.startHour+'–'+m.endHour+' · '+(m.minRank===m.maxRank?m.minRank:m.minRank+'–'+m.maxRank)
function unique<T>(items:T[]):T|undefined{return items.length===1?items[0]:undefined}

export function ScheduleImportEditor({people,missions,day,onClose,onSaved}:{people:DirectoryUser[];missions:MissionRecord[];day:string;onClose:()=>void;onSaved:(s:ScheduleData)=>void}){
  const [date,setDate]=useState(day)
  const [rows,setRows]=useState<Draft[]>([])
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [checked,setChecked]=useState(false)
  const [preview,setPreview]=useState<ScheduleImportResult|null>(null)
  const [paste,setPaste]=useState('')
  const [view,setView]=useState<'grid'|'list'>('grid')
  const [selectedCell,setSelectedCell]=useState<string|null>(null)
  const [resultIndices,setResultIndices]=useState<number[]>([])
  const selected=makeImportGrid(rows).cells.find(c=>c.key===selectedCell)
  const active=(r:Draft)=>Boolean(r.person||r.memberId)
  const errorIndices=new Set(preview?.rows.filter(r=>r.action==='error').map(r=>resultIndices[r.index])??[])
  function resolve(raw:DetectedRow):Draft{
    const match=unique(people.filter(p=>normalized(p.name)===normalized(raw.person)))
    const startDay=raw.start.slice(0,10)
    const matchMission=unique(missionMatches(missions,raw.task,raw.start,raw.end))
    return {...raw,memberId:match?.name??'',missionId:matchMission?.mission.id??'',day:matchMission?.day??startDay}
  }
  function setDrafts(raw:DetectedRow[]){if(!raw.length||raw.length>400)throw new Error('יש להזין 1–400 שורות');setRows(raw.map(resolve));setPreview(null);setChecked(false);setSelectedCell(null);setView('grid')}
  function change(i:number,patch:Partial<Draft>){setRows(old=>old.map((r,j)=>j===i?{...r,...patch}:r));setPreview(null);setChecked(false)}
  function loadDefined(){
    const drafts:Draft[]=[]
    for(const mission of missions){
      const range=missionInterval(mission,date)
      if(!range)continue
      for(let i=0;i<Math.min(mission.minMembers,401);i++)drafts.push({task:mission.name,person:'',...range,missionId:mission.id,memberId:'',day:date})
    }
    if(!drafts.length){setMessage('אין משימות מוגדרות בתאריך זה. ניתן להגדיר אותן בניהול משימות או לטעון צילום.');return}
    if(drafts.length>400){setMessage('יותר מדי תאים לתאריך אחד');return}
    setRows(drafts);setSelectedCell(null);setPreview(null);setChecked(false);setView('grid')
    setMessage('בחרו תא והזינו רק את מי שעבד בפועל. תאים ריקים לא יישמרו.')
  }
  function remove(i:number){
    setRows(old=>old.filter((_,j)=>j!==i));setPreview(null);setChecked(false)
  }
  function addToCell(indices:number[]){
    if(rows.length>=400)return
    const first=rows[indices[0]]
    setRows(old=>[...old,{...first,person:'',memberId:''}]);setPreview(null);setChecked(false)
  }
  function cellMission(indices:number[],missionId:string){
    setRows(old=>old.map((row,i)=>indices.includes(i)?{...row,missionId}:row));setPreview(null);setChecked(false)
  }
  function parseTable(data:readonly (readonly unknown[])[]){
    const header=data[0]?.map(x=>String(x).trim())??[]
    const keys=['משימה','שם','התחלה','סיום']
    const indexes=keys.map(k=>header.indexOf(k))
    if(indexes.some(i=>i<0))throw new Error('כותרות נדרשות: משימה, שם, התחלה, סיום')
    const value=(row:readonly unknown[],index:number)=>String(row[index]??'').trim().replace(' ','T')
    setDrafts(data.slice(1).filter(row=>row.some(x=>String(x??'').trim())).map(row=>({task:String(row[indexes[0]]??''),person:String(row[indexes[1]]??''),start:value(row,indexes[2]),end:value(row,indexes[3])})))
  }
  async function fileInput(file:File){
    setBusy(true);setMessage('');setPreview(null);setChecked(false)
    try{
      if(file.type.startsWith('image/')){
        setMessage('טוען מנוע זיהוי מקומי…')
        const {readScheduleImage}=await import('./scheduleImage.ts')
        setDrafts(await readScheduleImage(file,date,setMessage))
      }else{parseTable(await readFirstSheet(file))}
      setMessage('יש לבדוק את התאים ולתקן שמות שלא זוהו. לא נשמר דבר.')
    }catch(e){setMessage(e instanceof Error?e.message:'הקריאה נכשלה')}finally{setBusy(false)}
  }
  async function submit(apply:boolean){
    setBusy(true);setMessage('')
    try{
      const indexes=rows.map((r,i)=>active(r)?i:-1).filter(i=>i>=0)
      if(!indexes.length)throw new Error('יש לבחור לפחות עובד אחד')
      const data:ScheduleImportRow[]=indexes.map(i=>{
        const r=rows[i]
        if(!people.some(p=>p.name===r.memberId)||!r.missionId||!r.day||!r.start||!r.end)throw new Error('יש להשלים את כל השדות')
        return {missionId:r.missionId,day:r.day,memberId:r.memberId,startAt:new Date(r.start).toISOString(),endAt:new Date(r.end).toISOString()}
      })
      const result=await request<ScheduleImportResult>('/schedule/import',{method:'POST',body:JSON.stringify({rows:data,apply,confirmed:checked})})
      setResultIndices(indexes);setPreview(result)
      if(result.saved){setMessage('השיבוצים נשמרו');onSaved(await getSchedule());onClose()}
      else setMessage(result.rows.some(r=>r.action==='error')?'יש לתקן שורות שגויות לפני שמירה':'הבדיקה הסתיימה. יש לאשר שהשיבוצים בוצעו בפועל.')
    }catch(e){setMessage(e instanceof Error?e.message:'הייבוא נכשל')}finally{setBusy(false)}
  }
  return <div role="dialog" aria-modal="true" aria-label="ייבוא שיבוצים שבוצעו" dir="rtl" className="fixed inset-0 z-50 flex items-center justify-center bg-emerald-950/40 p-3">
    <div className="flex max-h-[92dvh] w-full max-w-7xl flex-col gap-3 overflow-auto rounded-2xl bg-white p-4 shadow-xl">
      <div className="flex justify-between"><h2 className="text-xl font-bold">ייבוא שיבוצים שבוצעו</h2><button disabled={busy} onClick={onClose}>סגירה ×</button></div>
      <p className="text-sm">אפשר לטעון צילום של טבלה או Excel. יש לבחור את התאריך הראשון בתמונה. הזיהוי מתבצע בדפדפן; התמונה אינה נשלחת לשרת.</p>
      <label>תאריך ראשון <input className={field} type="date" value={date} onChange={e=>setDate(e.target.value)} disabled={busy}/></label>
      <button className="self-start rounded-lg border border-emerald-700 p-2 text-emerald-800" disabled={busy||rows.length>0} onClick={loadDefined}>פתיחת טבלה מהמשימות המוגדרות לתאריך</button>
      <input className={field} type="file" accept="image/*,.xlsx,.xls,.csv" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void fileInput(f);e.target.value=''}}/>
      <details><summary>הדבקת טבלה / פורמט Excel</summary><p className="text-xs">עמודות: משימה, שם, התחלה, סיום. תאריך ושעה מלאים בפורמט YYYY-MM-DD HH:mm (טקסט).</p><textarea className={field} rows={3} value={paste} onChange={e=>setPaste(e.target.value)} disabled={busy}/><button className={btn} disabled={busy} onClick={()=>{try{parseTable(paste.split(/\r?\n/).map(r=>r.split('\t')))}catch(e){setMessage(String(e))}}}>קליטת טבלה</button></details>
      {message&&<p role="status" className="rounded-lg bg-emerald-50 p-2 text-sm">{message}</p>}
      {rows.length>0&&<div className="flex flex-wrap items-center gap-2">
        <button className={view==='grid'?btn:'rounded-xl border p-2'} onClick={()=>setView('grid')} disabled={busy}>טבלת משמרות</button>
        <button className={view==='list'?btn:'rounded-xl border p-2'} onClick={()=>setView('list')} disabled={busy}>רשימה / עריכת שעות</button>
        <span className="text-sm">{rows.filter(active).length} שיבוצים לבדיקה</span>
        <button className="mr-auto rounded-lg border p-2 text-red-700" disabled={busy} onClick={()=>{if(window.confirm('לנקות את הטבלה שלא נשמרה?')){setRows([]);setSelectedCell(null);setPreview(null);setChecked(false)}}}>ניקוי טיוטה</button>
      </div>}
      {view==='grid'&&<ScheduleImportGrid rows={rows} selected={selectedCell} errors={errorIndices} onSelect={key=>{if(!busy)setSelectedCell(key)}}/>}
      {view==='grid'&&selected&&<section className="rounded-xl border border-emerald-300 bg-emerald-50 p-3">
        <div className="flex justify-between"><h3 className="font-bold">{selected.task||'תא ללא שם'}</h3><button disabled={busy} onClick={()=>setSelectedCell(null)}>סגירה ×</button></div>
        <p dir="ltr" className="text-right text-sm">{selected.start.replace('T',' ')} – {selected.end.replace('T',' ')}</p>
        <label className="text-sm">משימה לכל התא (אופציונלי)
          <select className={field} disabled={busy} value="" onChange={e=>{if(e.target.value)cellMission(selected.indices,e.target.value)}}>
            <option value="">בחר משימה לכל השמות בתא</option>
            {missions.filter(m=>selected.indices.every(i=>scheduledDays(m,rows[i].day,rows[i].day).includes(rows[i].day))).map((m,i)=><option key={m.id+'-'+i} value={m.id}>{missionLabel(m)}</option>)}
          </select>
        </label>
        {selected.indices.map(i=><div key={i} className="mt-2 grid grid-cols-[1fr_1fr_auto] items-center gap-2">
          <div><span className="block text-xs text-stone-600">{rows[i].person?'זוהה: '+rows[i].person:(missions.find(m=>m.id===rows[i].missionId&&scheduledDays(m,rows[i].day,rows[i].day).includes(rows[i].day))?.minRank||'בחירת עובד')}</span>
            <input className={field} list="import-people" disabled={busy} placeholder="הקלידו שם" value={rows[i].memberId} onChange={e=>change(i,{memberId:e.target.value})}/></div>
          <div><span className="block text-xs text-stone-600">משימה</span><select className={field} disabled={busy} value={rows[i].missionId} onChange={e=>change(i,{missionId:e.target.value})}><option value="">בחר משימה</option>{missions.filter(m=>scheduledDays(m,rows[i].day,rows[i].day).includes(rows[i].day)).map((m,j)=><option key={m.id+'-'+j} value={m.id}>{missionLabel(m)}</option>)}</select></div>
          <button disabled={busy} aria-label="הסרת עובד" onClick={()=>remove(i)}>×</button>
          {preview?.rows[resultIndices.indexOf(i)]?.message&&<p className="col-span-3 text-xs">{preview.rows[resultIndices.indexOf(i)].message}</p>}
        </div>)}
        <button className="mt-2 rounded-lg border bg-white p-2" disabled={busy||rows.length>=400} onClick={()=>addToCell(selected.indices)}>＋ הוספת עובד לתא</button>
        <button className="mr-2 mt-2 rounded-lg border bg-white p-2" disabled={busy} onClick={()=>setView('list')}>שינוי יום או שעות</button>
      </section>}
      {view==='list'&&
<div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead><tr>{['מקור','משימה','יום המשימה','משתמש','התחלה','סיום','בדיקה',''].map((x,i)=><th key={i}>{x}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i} className="border-t border-emerald-100">
      <td className="max-w-36 break-words">{r.task}<br/>{r.person}</td>
      <td><select className={field} disabled={busy} value={r.missionId} onChange={e=>change(i,{missionId:e.target.value})}><option value="">בחר משימה</option>{missions.filter(m=>scheduledDays(m,r.day,r.day).includes(r.day)).map(m=><option key={m.id} value={m.id}>{missionLabel(m)}</option>)}</select></td>
      <td><input className={field} type="date" disabled={busy} value={r.day} onChange={e=>change(i,{day:e.target.value,missionId:''})}/></td>
      <td><input className={field} list="import-people" disabled={busy} placeholder="חיפוש שם" value={r.memberId} onChange={e=>change(i,{memberId:e.target.value})}/></td>
      <td><input className={field} type="datetime-local" disabled={busy} value={r.start} onChange={e=>change(i,{start:e.target.value})}/></td>
      <td><input className={field} type="datetime-local" disabled={busy} value={r.end} onChange={e=>change(i,{end:e.target.value})}/></td>
      <td className={preview?.rows[resultIndices.indexOf(i)]?.action==='error'?'text-red-700':'text-emerald-800'}>{preview?.rows[resultIndices.indexOf(i)]?.message}</td><td><button disabled={busy} aria-label="הסרת שורה" onClick={()=>{setRows(old=>old.filter((_,j)=>j!==i));setPreview(null);setChecked(false)}}>×</button></td>
      </tr>)}</tbody></table></div>}
      <datalist id="import-people">{people.map(p=><option key={p.name} value={p.name}/>)}</datalist>
      <button className="self-start rounded-lg border p-2" disabled={busy||rows.length>=400} onClick={()=>{setRows(old=>[...old,{task:'',person:'',start:date+'T08:00',end:date+'T12:00',day:date,missionId:'',memberId:''}]);setPreview(null);setChecked(false);setView('list')}}>+ שורה</button>
      <label className="flex gap-2"><input type="checkbox" disabled={busy} checked={checked} onChange={e=>setChecked(e.target.checked)}/> אישרתי שכל השיבוצים המוצגים בוצעו בפועל והשעות נכונות</label>
      <div className="flex gap-2"><button className={btn} disabled={busy||!rows.some(active)} onClick={()=>void submit(false)}>בדיקת ייבוא</button><button className={btn} disabled={busy||!checked||!preview||preview.rows.some(r=>r.action==='error')} onClick={()=>void submit(true)}>שמירת שיבוצים</button></div>
    </div></div>
}
