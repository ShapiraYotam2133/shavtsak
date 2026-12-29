import {useState} from 'react'
import type {DirectoryUser,MissionRecord,MissionOccurrenceRecord,ScheduleData,ScheduleSlot} from '@shared/systemTypes.tsx'
import {request} from '../../services/api.ts'
import {PopupComponent} from './PopupComponent.tsx'
import {SearchBar} from './SearchBar.tsx'

type Action='add'|'finish'|'replace'|'cancel'|'lock'|'occurrence'
type Props={mission:MissionRecord;day:string;occurrence?:MissionOccurrenceRecord;slots:ScheduleSlot[];people:DirectoryUser[];selectedId?:string;initialAction?:Action;onClose:()=>void;onSaved:(s:ScheduleData)=>void}
const local=(d:Date)=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
const field='w-full rounded-lg border border-stone-300 bg-white p-2'
function endFor(m:MissionRecord,day:string):Date{
  const start=new Date(day+'T'+m.startHour),end=new Date(day+'T'+m.endHour)
  if(end<=start)end.setDate(end.getDate()+1)
  return end
}
export function LiveAssignmentEditor({mission,day,occurrence,slots,people,selectedId,initialAction,onClose,onSaved}:Props){
  const [action,setAction]=useState<Action>(initialAction??'add')
  const [id,setId]=useState(selectedId??slots[0]?.id??'')
  const [name,setName]=useState('')
  const [query,setQuery]=useState('')
  const [at,setAt]=useState(()=>local(new Date(Math.max(Date.now(),new Date(day+'T'+mission.startHour).getTime()))))
  const [end,setEnd]=useState(()=>local(occurrence?new Date(occurrence.plannedEndAt):endFor(mission,day)))
  const [min,setMin]=useState(String(mission.minMembers))
  const [max,setMax]=useState(String(mission.maxMembers))
  const [reason,setReason]=useState('')
  const [allow,setAllow]=useState(false)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const slot=slots.find(s=>s.id===id)
  const needsMember=action==='add'||action==='replace'
  const needsSlot=action!=='add'&&action!=='occurrence'
  const save=async()=>{
    setBusy(true);setError('')
    try{
      const effectiveAt=action==='lock'||action==='occurrence'?undefined:new Date(at).toISOString()
      const result=await request<ScheduleData>('/schedule/live',{method:'POST',body:JSON.stringify({
        action,id,missionId:mission.id,day,memberId:name,effectiveAt,
        endAt:action==='occurrence'?new Date(end).toISOString():undefined,
        minMembers:Number(min),maxMembers:Number(max),locked:!slot?.locked,
        overrideReason:allow?reason.trim():undefined,
      })})
      onSaved(result)
    }catch(e){setError(e instanceof Error?e.message:'השינוי נכשל')}
    finally{setBusy(false)}
  }
  return <PopupComponent title="ניהול בזמן אמת" onClose={()=>{if(!busy)onClose()}}>
    <form dir="rtl" className="flex flex-col gap-3" onSubmit={e=>{e.preventDefault();void save()}}>
      <p className="font-semibold">{mission.name} · {day}</p>
      <label>פעולה<select className={field} value={action} onChange={e=>{setAction(e.target.value as Action);setError('');setAllow(false)}}>
        <option value="add">שיבוץ ידני (נעול)</option><option value="finish">סיום בפועל</option><option value="replace">החלפה מזמן מסוים</option>
        <option value="cancel">ביטול שיבוץ עתידי</option><option value="lock">נעילה / ביטול נעילה</option><option value="occurrence">שינוי סיום או כמות במופע</option>
      </select></label>
      {needsSlot&&<label>שיבוץ<select className={field} required value={id} onChange={e=>setId(e.target.value)}><option value="">בחר שיבוץ</option>{slots.filter(s=>s.id&&!s.cancelled).map(s=><option key={s.id} value={s.id}>{s.memberName} · {s.startHour}–{s.endHour}{s.locked?' (נעול)':''}</option>)}</select></label>}
      {needsMember&&<><SearchBar value={query} onChange={setQuery} placeholder="חיפוש לפי שם"/>
        <label>משתמש<select className={field} required value={name} onChange={e=>setName(e.target.value)}><option value="">בחר משתמש</option>{people.filter(p=>p.name===name||p.name.includes(query.trim())).map(p=><option key={p.name} value={p.name}>{p.name} · {p.rank}</option>)}</select></label>
      </>}
      {['add','replace','finish'].includes(action)&&<label>זמן השינוי<input className={field} type="datetime-local" required value={at} onChange={e=>setAt(e.target.value)}/></label>}
      {action==='occurrence'&&<>
        <label>סיום חדש<input className={field} type="datetime-local" required value={end} onChange={e=>setEnd(e.target.value)}/></label>
        <label>מינימום משתתפים<input className={field} type="number" min="1" required value={min} onChange={e=>setMin(e.target.value)}/></label>
        <label>מקסימום משתתפים<input className={field} type="number" min="1" required value={max} onChange={e=>setMax(e.target.value)}/></label>
        <p className="text-sm text-stone-600">הקטנת הכמות דורשת לסיים תחילה את השיבוצים העודפים. הארכה בודקת זמינות ומנוחה של המשובצים הקיימים.</p>
      </>}
      {action==='lock'&&<p>{slot?.locked?'הסר את סימון הנעילה':'שמור שיבוץ ידני נעול'}</p>}
      {needsMember&&<><p className="text-sm text-stone-600">השרת יבדוק התאמה, חפיפות ומנוחה לפני שמירה. מנוחה מחייבת אינה ניתנת להחרגה.</p>
        {error.includes('החרגה')&&<label className="flex gap-2"><input type="checkbox" checked={allow} onChange={e=>setAllow(e.target.checked)}/>אישור חריגה ממנוחה שאינה מחייבת</label>}
        {allow&&<label>נימוק חובה<textarea required className={field} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
      </>}
      {error&&<p role="alert" className="text-red-700 text-sm">{error}</p>}
      <button type="submit" disabled={busy||(needsMember&&!name)||(needsSlot&&!slot)||(allow&&!reason.trim())} className="rounded-xl bg-emerald-600 p-2 text-white disabled:opacity-50">{busy?'בודק ושומר...':'אישור ושמירה'}</button>
    </form>
  </PopupComponent>
}
