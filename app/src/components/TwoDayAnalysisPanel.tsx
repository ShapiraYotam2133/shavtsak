import {useState} from 'react'
import {exportDateTime} from '@shared/scheduleExport.ts'
import type {AnalysisFlag, PersonAnalysis, TwoDayAnalysis} from '@shared/twoDayAnalysis.ts'
import {PopupComponent} from './PopupComponent.tsx'

const fmt=(value:number|null)=>value===null?'לא ידוע':Number(value.toFixed(2)).toString()+' ש׳'
const date=(value:string)=>value.split('-').reverse().join('.')
const warning=(flag:AnalysisFlag)=>flag.kind==='overlap'||flag.kind==='rest-deficit'
const reviewCount=(p:PersonAnalysis)=>p.flags.filter(f=>f.kind!=='unknown').length
const flagTitle:Record<AnalysisFlag['kind'],string>={
  overlap:'חפיפה', 'rest-deficit':'פער מתחת לדרישה','advisory':'פער מול המלצה',
  'short-gap':'רצף צפוף','repeat':'משימה חוזרת','unknown':'נתון חסר'
}

function PersonCard({person,total}:{person:PersonAnalysis;total:number}){
  const hard=person.flags.filter(warning).length,review=reviewCount(person)
  if(!person.tasks.length&&!person.invalidRows)return <div className="rounded-xl border border-stone-200 p-3">
    <div className="font-medium">{person.name} {person.rank&&<span className="text-xs text-stone-500">· {person.rank}</span>}</div>
    <p className="text-xs text-stone-600">אין שיבוצים מתועדים בטווח. לא ידוע אם נכח או נח.</p>
  </div>
  return <details className="rounded-xl border border-emerald-200 p-3">
    <summary className="cursor-pointer">
      <span className="font-semibold">{person.name}</span> {person.rank&&<span className="text-xs text-stone-500">· {person.rank}</span>}
      {hard>0?<span className="mr-2 text-xs font-semibold text-red-700">{hard} התראות</span>:review>0?<span className="mr-2 text-xs font-medium text-amber-800">{review} לבדיקה</span>:null}
      {person.flags.some(f=>f.kind==='unknown')&&<span className="mr-2 text-xs text-stone-500">נתונים חסרים</span>}
      <div className="mt-2 grid grid-cols-2 gap-1 text-xs sm:grid-cols-4">
        <div>משובץ <strong className="block text-sm">{fmt(person.assignedHours)}</strong></div>
        <div>ללא שיבוץ <strong className="block text-sm">{fmt(person.unassignedHours)}</strong></div>
        <div>מתוך השיבוץ: מנוחה תכנונית <strong className="block text-sm">{fmt(person.restCompatibleHours)}</strong></div>
        <div>משימות <strong className="block text-sm">{person.occurrenceCount}</strong></div>
      </div>
    </summary>
    <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-stone-200" aria-hidden="true">
      <div className="bg-emerald-700" style={{width:100*Math.max(0,person.assignedHours-person.restCompatibleHours)/total+'%'}}/>
      <div className="bg-emerald-300" style={{width:100*person.restCompatibleHours/total+'%'}}/>
    </div>
    <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
      {person.days.map(d=><div key={d.day} className="rounded-lg bg-emerald-50 p-2">
        <b>{date(d.day)}</b> · {d.tasks} משימות<br/>
        משובץ: {fmt(d.hours)} · ללא שיבוץ: {fmt(d.unassignedHours)}
      </div>)}
      <p>זמן הנספר כמנוחה בתכנון: <b>{fmt(person.planningRestHours)}</b> (כולל זמן ללא שיבוץ)</p>
      <p>פער תכנוני קצר ביותר בין משימות שאינן מקנות מנוחה: <b>{fmt(person.minGapHours)}</b></p>
      <p>מרווח מרבי ללא שיבוץ בטווח: <b>{fmt(person.longestUnassignedHours)}</b></p>
    </div>
    {!!person.flags.length&&<ul className="mt-3 space-y-2">
      {person.flags.map((flag,i)=><li key={i} className={'rounded-lg p-2 text-xs '+(warning(flag)?'bg-red-50 text-red-800':flag.kind==='unknown'?'bg-stone-100 text-stone-700':'bg-amber-50 text-amber-900')}>
        <b>{flagTitle[flag.kind]}</b> · {flag.message}
      </li>)}
    </ul>}
    <h3 className="mt-3 font-medium">רצף משימות</h3>
    <ol className="mt-1 divide-y divide-emerald-100 text-sm">
      {person.tasks.map(task=><li key={task.key} className="py-2">
        {task.freeBeforeHours!==null&&<p className="mb-1 text-xs text-stone-600">פער ללא שיבוץ מהקודם: {fmt(task.freeBeforeHours)}</p>}
        <div className="flex flex-wrap items-center justify-between gap-1">
          <b>{task.name}</b><span className="text-xs">{fmt(task.withinHours)} בטווח</span>
        </div>
        <p dir="ltr" className="text-right text-xs text-stone-600">{exportDateTime(task.start)} – {exportDateTime(task.end)}</p>
        <p className="text-xs text-emerald-800">{task.restCompatible?'נחשבת מנוחה לצורך תכנון':task.policy?'דרישות מנוחה: לפני '+fmt(task.policy.beforeHours)+', אחרי '+fmt(task.policy.afterHours):'מדיניות מנוחה לא מתועדת'}{task.confirmed?' · ביצוע תועד':' · שיבוץ שמור'}</p>
      </li>)}
    </ol>
  </details>
}

export function TwoDayAnalysisPanel({report,onClose}:{report:TwoDayAnalysis;onClose:()=>void}){
  const [query,setQuery]=useState('')
  const [sort,setSort]=useState<'review'|'hours'|'free'|'name'>('review')
  const [showAll,setShowAll]=useState(false)
  const [onlyFlags,setOnlyFlags]=useState(false)
  const assigned=report.people.filter(p=>p.tasks.length>0)
  const hardPeople=report.people.filter(p=>p.flags.some(warning)).length
  const reviewPeople=report.people.filter(p=>reviewCount(p)>0).length
  const rows=report.people.filter(p=>(showAll||p.tasks.length>0||p.invalidRows>0)&&(!onlyFlags||p.flags.length>0)&&p.name.includes(query.trim()))
    .sort((a,b)=>sort==='name'?a.name.localeCompare(b.name,'he'):sort==='hours'?b.assignedHours-a.assignedHours:sort==='free'?a.unassignedHours-b.unassignedHours:
      b.flags.filter(warning).length-a.flags.filter(warning).length||reviewCount(b)-reviewCount(a)||b.assignedHours-a.assignedHours)
  return <PopupComponent title="ניתוח שני שיבוצים אחרונים" onClose={onClose} wide>
    <div dir="rtl" className="flex flex-col gap-3 text-sm text-emerald-950">
      <h2 className="text-lg font-semibold">ניתוח שני שיבוצים אחרונים</h2>
      <p dir="ltr" className="text-right font-medium">{exportDateTime(report.start)} – {exportDateTime(report.end)} · {report.durationHours}h</p>
      <p className="text-xs text-stone-600">היום הנבחר והיום שלפניו, לפי השיבוצים השמורים. זמן ללא שיבוץ מתועד אינו מעיד על נוכחות או על שינה בפועל.</p>
      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div className="rounded-lg bg-emerald-50 p-3">משובצים בתקופה <strong className="block text-lg">{report.assignedPeople}</strong></div>
        <div className="rounded-lg bg-emerald-50 p-3">ממוצע שעות משובצות<strong className="block text-lg">{fmt(report.averages?.assigned??null)}</strong></div>
        <div className="rounded-lg bg-emerald-50 p-3">ממוצע זמן ללא שיבוץ<strong className="block text-lg">{fmt(report.averages?.unassigned??null)}</strong></div>
        <div className="rounded-lg bg-emerald-50 p-3">ממוצע זמן הנספר כמנוחה בתכנון<strong className="block text-lg">{fmt(report.averages?.planningRest??null)}</strong></div>
      </div>
      {!!assigned.length&&<p className="text-xs">טווח שעות משובצות: {fmt(Math.min(...assigned.map(p=>p.assignedHours)))}–{fmt(Math.max(...assigned.map(p=>p.assignedHours)))} · ממוצע משימות: {report.averages?.tasks.toFixed(1)} · ממוצע זמן משובץ שמקנה מנוחה: {fmt(report.averages?.restCompatible??null)}. הממוצעים כוללים רק אנשים עם שיבוץ מתועד.</p>}
      <div className="grid grid-cols-2 gap-2 text-xs">
        {[report.firstDay,report.secondDay].map((day,i)=><div key={day} className="rounded-lg border border-emerald-100 p-2">
          <b>{date(day)}</b> · {report.dayCounts[i]?report.dayCounts[i]+' שיבוצי אנשים':'לא נמצאו שיבוצים שמורים'}
        </div>)}
      </div>
      <p className="text-xs"><span className="font-medium text-red-700">{hardPeople} עם התראות</span> · <span className="font-medium text-amber-800">{reviewPeople} עם רצפים או פערים לבדיקה (כולל התראות)</span> · {report.directoryWithoutWork} ללא שיבוץ מתועד</p>
      {(report.invalidRows>0||report.unknownPolicies>0)&&<p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">{report.invalidRows>0&&report.invalidRows+' שיבוצים עם שעות לא תקינות לא חושבו. '}{report.unknownPolicies>0&&report.unknownPolicies+' שיבוצים בלי מדיניות מנוחה שמורה; לא הוכרו כמקני מנוחה. '}</p>}
      <div className="flex flex-wrap gap-2 text-xs">
        <label className="flex flex-1 flex-col gap-1">חיפוש לפי שם<input className="rounded-lg border border-emerald-200 p-2" value={query} onChange={e=>setQuery(e.target.value)} placeholder="שם המשתמש"/></label>
        <label className="flex flex-col gap-1">מיון<select className="rounded-lg border border-emerald-200 p-2" value={sort} onChange={e=>setSort(e.target.value as typeof sort)}>
          <option value="review">חריגות לבדיקה</option><option value="hours">מרב שעות משובצות</option><option value="free">מיעוט זמן ללא שיבוץ</option><option value="name">שם</option>
        </select></label>
      </div>
      <div className="flex flex-wrap gap-3 text-xs">
        <label className="flex items-center gap-1"><input type="checkbox" checked={showAll} onChange={e=>setShowAll(e.target.checked)}/> גם משתמשים ללא שיבוץ</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={onlyFlags} onChange={e=>setOnlyFlags(e.target.checked)}/> רק אנשים עם התראות או נתונים חסרים</label>
      </div>
      <p className="text-xs text-stone-600">לחצו על שם כדי לפרט את המשימות, את הפערים ואת הסיבות לסימון. חזרה על אותה משימה ורצף שמגיע בדיוק למינימום הם סימונים לבדיקה, לא הוכחה לשיבוץ שגוי.</p>
      {rows.length===0?<p className="text-stone-500">לא נמצאו אנשים המתאימים לסינון.</p>:rows.map(p=><PersonCard key={p.name} person={p} total={report.durationHours}/>)}
    </div>
  </PopupComponent>
}
