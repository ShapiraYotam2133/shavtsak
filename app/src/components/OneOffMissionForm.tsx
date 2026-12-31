import { useState } from 'react'
import { RANKS, type MissionRecord } from '@shared/systemTypes.tsx'
import { normalizeTaskName } from '@shared/importMatching.ts'

export type OneOffDetails = Pick<MissionRecord,'name'|'minMembers'|'maxMembers'|'minRank'|'maxRank'|'qualifications'|'requireBreak'|'restBeforeHours'|'restAfterHours'|'restAdvisory'|'preferLastPatrol'> & {jobId?:string}
const field='w-full rounded-lg border border-emerald-200 bg-white p-2 text-sm'

export function OneOffMissionForm({task,start,end,count,templates,busy,onCreate}:{
  task:string;start:string;end:string;count:number;templates:MissionRecord[];busy:boolean;onCreate:(details:OneOffDetails)=>void
}){
  const [name,setName]=useState(task)
  const [templateId,setTemplateId]=useState('')
  const [capacity,setCapacity]=useState(String(Math.max(1,count)))
  const [minRank,setMinRank]=useState('')
  const [maxRank,setMaxRank]=useState('')
  const [qualifications,setQualifications]=useState('')
  const [before,setBefore]=useState('')
  const [after,setAfter]=useState('')
  const [advisory,setAdvisory]=useState(false)
  const [prefer,setPrefer]=useState(false)
  const choose=(id:string)=>{
    setTemplateId(id)
    const template=templates.find(m=>m.id===id)
    if(!template){setMinRank('');setMaxRank('');setQualifications('');setBefore('');setAfter('');setAdvisory(false);setPrefer(false);return}
    setMinRank(template.minRank);setMaxRank(template.maxRank)
    setQualifications(template.qualifications.join(', '))
    setBefore(String(template.restBeforeHours??0))
    setAfter(String(template.restAfterHours??(template.requireBreak?8:0)))
    setAdvisory(template.restAdvisory===true)
    setPrefer(template.preferLastPatrol===true)
  }
  const cap=Number(capacity),beforeHours=Number(before),afterHours=Number(after)
  const valid=Boolean(name.trim()&&minRank&&maxRank&&before.trim()&&after.trim()&&Number.isInteger(cap)&&cap>=Math.max(1,count)&&cap<=400&&[beforeHours,afterHours].every(n=>Number.isFinite(n)&&n>=0&&n<=72))
  const template=templates.find(m=>m.id===templateId)
  return <details className="rounded-lg border border-amber-400 bg-white p-2 text-sm">
    <summary className="cursor-pointer font-medium">הגדרת משימה חד-פעמית מתוך הייבוא</summary>
    <div className="mt-2 grid gap-2 sm:grid-cols-2">
      <label className="sm:col-span-2">שם המשימה<input className={field} maxLength={100} disabled={busy} value={name} onChange={e=>setName(e.target.value)}/></label>
      <p className="sm:col-span-2 text-xs" dir="ltr">{start.replace('T',' ')} – {end.replace('T',' ')}</p>
      <label className="sm:col-span-2">העתקת דרישות מתבנית (לא חובה)
        <select className={field} value={templateId} disabled={busy} onChange={e=>choose(e.target.value)}><option value="">הגדרה ידנית</option>{templates.map(m=><option key={m.id} value={m.id}>{m.name} · {m.minRank}–{m.maxRank}</option>)}</select>
      </label>
      <label className="sm:col-span-2">מספר מקומות (לפחות {Math.max(1,count)} לפי הטיוטה)<input className={field} type="number" min={Math.max(1,count)} max={400} step={1} disabled={busy} value={capacity} onChange={e=>setCapacity(e.target.value)}/></label>
      <label>דרגה מזערית<select className={field} disabled={busy} value={minRank} onChange={e=>setMinRank(e.target.value)}><option value="">בחירה</option>{[...new Set([...RANKS,...(minRank?[minRank]:[])])].map(r=><option key={r}>{r}</option>)}</select></label>
      <label>דרגה מרבית<select className={field} disabled={busy} value={maxRank} onChange={e=>setMaxRank(e.target.value)}><option value="">בחירה</option>{[...new Set([...RANKS,...(maxRank?[maxRank]:[])])].map(r=><option key={r}>{r}</option>)}</select></label>
      <label className="sm:col-span-2">הכשרות (מופרדות בפסיקים)<input className={field} disabled={busy} value={qualifications} onChange={e=>setQualifications(e.target.value)}/></label>
      <label>שעות מנוחה לפני<input className={field} type="number" min={0} max={72} step="any" disabled={busy} value={before} onChange={e=>setBefore(e.target.value)}/></label>
      <label>שעות מנוחה אחרי<input className={field} type="number" min={0} max={72} step="any" disabled={busy} value={after} onChange={e=>setAfter(e.target.value)}/></label>
      <label className="sm:col-span-2 flex gap-2"><input type="checkbox" disabled={busy} checked={advisory} onChange={e=>setAdvisory(e.target.checked)}/> דרישות מנוחה בגדר המלצה</label>
      <p className="sm:col-span-2 text-xs">ההגדרה תישמר לתאריך הזה בלבד. השיבוצים יישמרו רק לאחר בדיקה ואישור נפרד.</p>
      <button type="button" className="sm:col-span-2 rounded-lg bg-emerald-700 p-2 text-white disabled:opacity-40" disabled={busy||!valid} onClick={()=>onCreate({
        name:name.trim(),minMembers:cap,maxMembers:cap,minRank,maxRank,
        qualifications:[...new Set(qualifications.split(/[,;\n]+/).map(q=>q.trim()).filter(Boolean))],
        restBeforeHours:beforeHours,restAfterHours:afterHours,restAdvisory:advisory,
        requireBreak:afterHours>0,preferLastPatrol:prefer,
        ...(template&&normalizeTaskName(template.name)===normalizeTaskName(name)?{jobId:template.jobId}:{})
      })}>יצירת משימה חד-פעמית</button>
    </div>
  </details>
}
