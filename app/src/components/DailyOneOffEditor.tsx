import {useEffect,useState} from 'react'
import {type DirectoryUser,type MissionRecord,type RankRecord,type QualificationRecord,type ScheduleData} from '@shared/systemTypes.tsx'
import {oneOffMissionTiming} from '@shared/oneOffMission.ts'
import {planningDayWindow} from '@shared/planningWindow.ts'
import {canListCandidate,rankLevelsForCandidates} from '@shared/manualCandidates.ts'
import {request} from '../../services/api.ts'
import {listRanks,listQualifications} from '../../services/jobService.tsx'
import {getSchedule} from '../../services/scheduleService.tsx'
import {DateTime24Input} from './DateTime24Input.tsx'
import {PopupComponent} from './PopupComponent.tsx'

const field='w-full rounded-lg border border-stone-300 bg-white p-2'
type Props={day:string;people:DirectoryUser[];onClose:()=>void;onSaved:(mission:MissionRecord,schedule:ScheduleData)=>void}
export function DailyOneOffEditor({day,people,onClose,onSaved}:Props){
  const [name,setName]=useState('')
  const [start,setStart]=useState(day+'T07:00')
  const [end,setEnd]=useState(day+'T09:00')
  const [count,setCount]=useState('2')
  const [ranks,setRanks]=useState<RankRecord[]>([])
  const [quals,setQuals]=useState<QualificationRecord[]>([])
  const [minRank,setMinRank]=useState('')
  const [maxRank,setMaxRank]=useState('')
  const [qualifications,setQualifications]=useState<string[]>([])
  const [before,setBefore]=useState('0')
  const [after,setAfter]=useState('0')
  const [members,setMembers]=useState<string[]>([])
  const [query,setQuery]=useState('')
  const [busy,setBusy]=useState(false)
  const [saved,setSaved]=useState(false)
  const [error,setError]=useState('')
  useEffect(()=>{let active=true;Promise.all([listRanks(),listQualifications()]).then(([r,q])=>{
    if(!active)return
    const sorted=[...r].sort((a,b)=>a.rankId-b.rankId)
    setRanks(sorted);setQuals(q);setMinRank(sorted[0]?.name??'');setMaxRank(sorted.at(-1)?.name??'')
  }).catch(()=>{if(active)setError('טעינת הדרגות וההכשרות נכשלה')});return()=>{active=false}},[])
  const capacity=Number(count),timing=oneOffMissionTiming(start,end)
  const range={start:Date.parse(start),end:Date.parse(end)}
  const window=planningDayWindow(day)
  const timeValid=Boolean(timing&&window&&range.start>=window.start&&range.start<window.end&&range.start>=Date.now())
  const levels=rankLevelsForCandidates(ranks)
  const candidates=timeValid?people.filter(p=>canListCandidate(p,{minRank,maxRank,qualifications},levels,range,Date.now())):[]
  const ready=Boolean(name.trim()&&timeValid&&minRank&&maxRank&&!busy&&!saved&&ranks.length&&
    (levels.get(minRank)??Infinity)<=(levels.get(maxRank)??-Infinity)&&Number.isInteger(capacity)&&capacity>=1&&capacity<=400&&
    before.trim()&&after.trim()&&[+before,+after].every(n=>Number.isFinite(n)&&n>=0&&n<=72)&&
    members.length<=capacity&&members.every(n=>candidates.some(p=>p.name===n)))
  const save=async()=>{
    if(!ready||!timing)return
    setBusy(true);setError('')
    try{
      const mission=await request<MissionRecord>('/missions',{method:'POST',body:JSON.stringify({
        ...timing,name:name.trim(),oneOff:true,minMembers:capacity,maxMembers:capacity,minRank,maxRank,qualifications,
        restBeforeHours:+before,restAfterHours:+after,restAdvisory:false,requireBreak:+after>0,preferLastPatrol:false,lockedMembers:members
      })})
      setSaved(true)
      try{onSaved(mission,await getSchedule())}
      catch{setError('המופע נשמר אך טעינת הלוח נכשלה. סגרו את החלון ורעננו את הדף.');return}
    }catch(e){setError(e instanceof Error?e.message:'יצירת המופע נכשלה')}
    finally{setBusy(false)}
  }
  const select=(n:string)=>setMembers(old=>old.includes(n)?old.filter(x=>x!==n):old.length<capacity?[...old,n]:old)
  return <PopupComponent title="מופע חד-פעמי" onClose={()=>{if(!busy)onClose()}}>
    <form dir="rtl" className="flex flex-col gap-3" onSubmit={e=>{e.preventDefault();void save()}}>
      <h2 className="font-semibold">מופע חד-פעמי · {day}</h2>
      <label>שם המופע<input className={field} required maxLength={100} placeholder="למשל נסיעה לטיפול רכב" value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label>
      <DateTime24Input label="תחילת המופע" value={start} required disabled={busy} onChange={v=>{setStart(v);setMembers([])}}/>
      <DateTime24Input label="סיום המופע" value={end} required disabled={busy} onChange={v=>{setEnd(v);setMembers([])}}/>
      {!timeValid&&<p className="text-xs text-amber-800">יש לבחור התחלה עתידית ביום השיבוץ הנבחר (05:00 עד 05:00), וסיום אחריה בתוך 24 שעות.</p>}
      <label>מספר אנשים נדרש<input className={field} type="number" min={1} max={400} required value={count} disabled={busy} onChange={e=>setCount(e.target.value)}/></label>
      <div className="grid grid-cols-2 gap-2">
        <label>דרגה מזערית<select className={field} value={minRank} disabled={busy} onChange={e=>{setMinRank(e.target.value);setMembers([])}}>{ranks.map(r=><option key={r.id} value={r.name}>{r.name}</option>)}</select></label>
        <label>דרגה מרבית<select className={field} value={maxRank} disabled={busy} onChange={e=>{setMaxRank(e.target.value);setMembers([])}}>{ranks.map(r=><option key={r.id} value={r.name}>{r.name}</option>)}</select></label>
        <label>מנוחה לפני (שעות)<input className={field} type="number" min={0} max={72} step="any" value={before} disabled={busy} onChange={e=>setBefore(e.target.value)}/></label>
        <label>מנוחה אחרי (שעות)<input className={field} type="number" min={0} max={72} step="any" value={after} disabled={busy} onChange={e=>setAfter(e.target.value)}/></label>
      </div>
      <details><summary>הכשרות נדרשות ({qualifications.length})</summary><div className="max-h-32 overflow-y-auto">{quals.map(q=><label key={q.id} className="flex gap-2"><input type="checkbox" checked={qualifications.includes(q.name)} disabled={busy} onChange={()=>{setQualifications(old=>old.includes(q.name)?old.filter(x=>x!==q.name):[...old,q.name]);setMembers([])}}/>{q.name}</label>)}</div></details>
      <div className="rounded-lg border p-2">
        <p className="font-medium">בחירת אנשים מראש (לא חובה)</p>
        <p className="text-xs text-stone-600">נבחרו {members.length} מתוך {Number.isFinite(capacity)?capacity:0}. יתר המקומות ימולאו בבדיקת השיבוץ או ביצירתו. השרת יבדוק חפיפה ומנוחה לפני נעילה.</p>
        <input className={field+' mt-2'} placeholder="חיפוש לפי שם" value={query} disabled={busy} onChange={e=>setQuery(e.target.value)}/>
        <div className="mt-2 max-h-40 overflow-y-auto">{candidates.filter(p=>members.includes(p.name)||p.name.includes(query.trim())).map(p=><label key={p.name} className="flex gap-2 p-1"><input type="checkbox" checked={members.includes(p.name)} disabled={busy||(!members.includes(p.name)&&members.length>=capacity)} onChange={()=>select(p.name)}/>{p.name} · {p.rank}</label>)}</div>
        {timeValid&&!candidates.length&&<p className="text-xs text-amber-800">לא נמצאו אנשים זמינים עם הדרישות שנבחרו.</p>}
      </div>
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      <button className="rounded-xl bg-emerald-700 p-2 text-white disabled:opacity-50" disabled={!ready}>{busy?'שומר…':'יצירת מופע ונעילת הנבחרים'}</button>
    </form>
  </PopupComponent>
}
