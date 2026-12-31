import {useMemo,useState} from 'react'
import {exportDateTime} from '@shared/scheduleExport.ts'
import {normalizeTaskName} from '@shared/importMatching.ts'
import {analyzeSchedules,type AnalysisScope,type AnalysisFlag,type PersonAnalysis} from '@shared/twoDayAnalysis.ts'
import type {DirectoryUser,ScheduleSlot,MissionOccurrenceRecord} from '@shared/systemTypes.tsx'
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
  const daily=<div className="grid gap-2 text-xs sm:grid-cols-2">
      {person.days.map(d=><div key={d.day} className="rounded-lg bg-emerald-50 p-2">
        <b>{date(d.day)}</b> · {d.tasks} משימות<br/>
        במשימה: {fmt(d.hours-d.restCompatibleHours)} · מנוחה: {fmt(d.unassignedHours+d.restCompatibleHours)}
      </div>)}
    </div>
  if(!person.tasks.length&&!person.invalidRows)return <div className="rounded-xl border border-stone-200 p-3">
    <div className="font-medium">{person.name} {person.rank&&<span className="text-xs text-stone-500">· {person.rank}</span>}</div>
    <p className="text-xs text-stone-600">אין שיבוצים מתועדים בטווח. לא ידוע אם נכח או נח.</p>
  </div>
  return <details className="rounded-xl border border-emerald-200 p-3">
    <summary className="cursor-pointer">
      <span className="font-semibold">{person.name}</span> {person.rank&&<span className="text-xs text-stone-500">· {person.rank}</span>}
      {hard>0?<span className="mr-2 text-xs font-semibold text-red-700">{hard} התראות</span>:review>0?<span className="mr-2 text-xs font-medium text-amber-800">{review} לבדיקה</span>:null}
      {person.flags.some(f=>f.kind==='unknown')&&<span className="mr-2 text-xs text-stone-500">נתונים חסרים</span>}
      <div className="mt-2 grid grid-cols-3 gap-1 text-xs">
        <div>זמן במשימה <strong className="block text-sm">{fmt(person.workHours)}</strong></div>
        <div>מנוחה אפקטיבית <strong className="block text-sm">{fmt(person.effectiveRestHours)}</strong></div>
        <div>משימות <strong className="block text-sm">{person.occurrenceCount}</strong></div>
      </div>
    </summary>
    <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-emerald-100" aria-hidden="true">
      <div className="bg-emerald-700" style={{width:100*person.workHours/total+'%'}}/>
    </div>
    {person.days.length>2?<details className="mt-3 rounded-lg border border-emerald-100 p-2">
      <summary className="cursor-pointer text-xs font-medium">פירוט יומי · {person.days.filter(d=>d.tasks>0).length} מתוך {person.days.length} ימים עם שיבוץ</summary>
      <div className="mt-2">{daily}</div>
    </details>:<div className="mt-3">{daily}</div>}
    <h3 className="mt-3 font-medium">פירוט לפי משימה</h3>
    <div className="mt-1 overflow-x-auto">
      <table className="w-full text-xs text-right">
        <thead><tr className="border-b border-emerald-200"><th className="p-1">משימה</th><th className="p-1">פעמים</th><th className="p-1">זמן</th></tr></thead>
        <tbody>{person.byTask.map(t=><tr key={t.name} className="border-b border-emerald-100">
          <td className="p-1">{t.name}</td><td className="p-1">{t.count}</td><td className="p-1">{fmt(t.hours)}{t.restCompatible?' (מנוחה)':''}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {person.flags.some(f=>f.kind==='overlap')&&<p className="mt-1 text-xs text-stone-600">בחפיפה בין משימות, סך הזמן במשימה נספר פעם אחת; בפירוט כל משימה מופיעה בנפרד.</p>}
    <h3 className="mt-3 font-medium">פרקי מנוחה אפקטיבית</h3>
    <ul className="mt-1 divide-y divide-emerald-100 text-xs">
      {person.restPeriods.map(r=><li key={r.start} className="flex flex-wrap justify-between gap-1 py-1"><span dir="ltr">{exportDateTime(r.start)} – {exportDateTime(r.end)}</span><b>{fmt((r.end-r.start)/3600000)}</b></li>)}
      {person.restPeriods.length===0&&<li>אין מנוחה בטווח.</li>}
    </ul>
    {!!person.flags.length&&<ul className="mt-3 space-y-2">
      {person.flags.map((flag,i)=><li key={i} className={'rounded-lg p-2 text-xs '+(warning(flag)?'bg-red-50 text-red-800':flag.kind==='unknown'?'bg-stone-100 text-stone-700':'bg-amber-50 text-amber-900')}>
        <b>{flagTitle[flag.kind]}</b> · {flag.message}
      </li>)}
    </ul>}
    <h3 className="mt-3 font-medium">רצף משימות</h3>
    <ol className="mt-1 divide-y divide-emerald-100 text-sm">
      {person.tasks.map(task=><li key={task.key} className="py-2">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <b>{task.name}</b><span className="text-xs">{fmt(task.withinHours)} בטווח</span>
        </div>
        <p dir="ltr" className="text-right text-xs text-stone-600">{exportDateTime(task.start)} – {exportDateTime(task.end)}</p>
        <p className="text-xs text-emerald-800">{task.restCompatible?'נחשבת מנוחה אפקטיבית':task.policy?'דרישות מנוחה: לפני '+fmt(task.policy.beforeHours)+', אחרי '+fmt(task.policy.afterHours):'מדיניות מנוחה לא מתועדת'}{task.confirmed?' · ביצוע תועד':' · שיבוץ שמור'}</p>
      </li>)}
    </ol>
  </details>
}

export type AnalysisSource={slots:readonly ScheduleSlot[];roster:readonly Pick<DirectoryUser,'name'|'rank'>[];occurrences:readonly MissionOccurrenceRecord[];selectedDay:string}
export function TwoDayAnalysisPanel({source,onClose}:{source:AnalysisSource;onClose:()=>void}){
  const [scope,setScope]=useState<AnalysisScope>('two')
  const report=useMemo(()=>analyzeSchedules(source.slots,source.roster,source.occurrences,source.selectedDay,scope),[source,scope])
  const [query,setQuery]=useState('')
  const [sort,setSort]=useState<'review'|'hours'|'free'|'name'>('review')
  const [showAll,setShowAll]=useState(false)
  const [onlyFlags,setOnlyFlags]=useState(false)
  const [taskFilter,setTaskFilter]=useState('')
  const taskOptions=[...new Map(report.people.flatMap(p=>p.byTask.map(t=>[normalizeTaskName(t.name),t.name] as const))).entries()].sort((a,b)=>a[1].localeCompare(b[1],'he'))
  const assigned=report.people.filter(p=>p.tasks.length>0)
  const hardPeople=report.people.filter(p=>p.flags.some(warning)).length
  const reviewPeople=report.people.filter(p=>reviewCount(p)>0).length
  const rows=report.people.filter(p=>(showAll||p.tasks.length>0||p.invalidRows>0)&&(!onlyFlags||p.flags.length>0)&&p.name.includes(query.trim())&&(!taskFilter||p.byTask.some(t=>normalizeTaskName(t.name)===taskFilter)))
    .sort((a,b)=>sort==='name'?a.name.localeCompare(b.name,'he'):sort==='hours'?b.workHours-a.workHours:sort==='free'?a.effectiveRestHours-b.effectiveRestHours:
      b.flags.filter(warning).length-a.flags.filter(warning).length||reviewCount(b)-reviewCount(a)||b.workHours-a.workHours)
  const dayCards=<div className="grid grid-cols-2 gap-2 text-xs">
        {report.dates.map((day,i)=><div key={day} className="rounded-lg border border-emerald-100 p-2">
          <b>{date(day)}</b> · {report.dayCounts[i]?report.dayCounts[i]+' שיבוצי אנשים':'לא נמצאו שיבוצים שמורים'}
        </div>)}
      </div>
  return <PopupComponent title="ניתוח שיבוצים" onClose={onClose} wide>
    <div dir="rtl" className="flex flex-col gap-3 text-sm text-emerald-950">
      <h2 className="text-lg font-semibold">ניתוח שיבוצים</h2>
      <div role="group" aria-label="טווח ניתוח" className="grid grid-cols-3 gap-1 rounded-xl bg-emerald-50 p-1 text-xs">
        {([['one','היום הנבחר'],['two','שני שיבוצים אחרונים'],['all','כל השיבוצים']] as const).map(([key,label])=><button key={key} type="button" aria-pressed={scope===key} onClick={()=>{setScope(key);setTaskFilter('')}} className={'rounded-lg px-2 py-2 font-medium '+(scope===key?'bg-emerald-700 text-white':'text-emerald-900 hover:bg-emerald-100')}>{label}</button>)}
      </div>
      <p dir="ltr" className="text-right font-medium">{exportDateTime(report.start)} – {exportDateTime(report.end)} · {report.durationHours}h</p>
      <p className="text-xs text-stone-600">{scope==='one'?'היום המוצג בלוח.':scope==='two'?'היום המוצג בלוח והיום שלפניו.':'כל השיבוצים השמורים שאינם מבוטלים, כולל שיבוצים מתוכננים לעתיד.'} מנוחה אפקטיבית כוללת זמן ללא משימה וכן כרמל ב׳ ומפקד כרמל ב׳; שניהם עדיין נספרים במספר המשימות. הנתונים מבוססים על שיבוצים שמורים, לא על מדידת שינה או נוכחות.</p>
      {scope==='all'&&<p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">בניתוח מצטבר, ימים ללא שיבוץ אינם הוכחה לנוכחות או למנוחה בפועל. יש להשוות עומס בין אנשים שהיו זמינים לתקופות דומות.</p>}
      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div className="rounded-lg bg-emerald-50 p-3">משובצים בתקופה <strong className="block text-lg">{report.assignedPeople}</strong></div>
        <div className="rounded-lg bg-emerald-50 p-3">ממוצע זמן במשימה<strong className="block text-lg">{fmt(report.averages?.work??null)}</strong></div>
        <div className="rounded-lg bg-emerald-50 p-3">ממוצע מנוחה אפקטיבית<strong className="block text-lg">{fmt(report.averages?.effectiveRest??null)}</strong></div>
        <div className="rounded-lg bg-emerald-50 p-3">ממוצע משימות<strong className="block text-lg">{report.averages?.tasks.toFixed(1)??'—'}</strong></div>
      </div>
      {!!assigned.length&&<p className="text-xs">טווח שעות במשימה: {fmt(Math.min(...assigned.map(p=>p.workHours)))}–{fmt(Math.max(...assigned.map(p=>p.workHours)))}. הממוצעים כוללים רק אנשים עם שיבוץ מתועד.</p>}
      {report.dates.length>2?<details className="rounded-lg border border-emerald-100 p-2">
        <summary className="cursor-pointer text-xs font-medium">{report.dayCounts.filter(c=>c>0).length} מתוך {report.dates.length} ימים עם שיבוצים מתועדים · פירוט יומי</summary>
        <div className="mt-2">{dayCards}</div>
      </details>:dayCards}
      <p className="text-xs"><span className="font-medium text-red-700">{hardPeople} עם התראות</span> · <span className="font-medium text-amber-800">{reviewPeople} עם רצפים או פערים לבדיקה (כולל התראות)</span> · {report.directoryWithoutWork} ללא שיבוץ מתועד</p>
      {(report.invalidRows>0||report.unknownPolicies>0)&&<p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">{report.invalidRows>0&&report.invalidRows+' שיבוצים עם שעות לא תקינות לא חושבו. '}{report.unknownPolicies>0&&report.unknownPolicies+' שיבוצים בלי מדיניות מנוחה שמורה; בדיקת הדרישות חלקית. '}</p>}
      <div className="flex flex-wrap gap-2 text-xs">
        <label className="flex flex-1 flex-col gap-1">חיפוש לפי שם<input className="rounded-lg border border-emerald-200 p-2" value={query} onChange={e=>setQuery(e.target.value)} placeholder="שם המשתמש"/></label>
        <label className="flex flex-col gap-1">מיון<select className="rounded-lg border border-emerald-200 p-2" value={sort} onChange={e=>setSort(e.target.value as typeof sort)}>
          <option value="review">חריגות לבדיקה</option><option value="hours">מרב זמן במשימה</option><option value="free">מיעוט מנוחה אפקטיבית</option><option value="name">שם</option>
        </select></label>
      </div>
      <label className="flex flex-col gap-1 text-xs">סינון לפי משימה<select className="rounded-lg border border-emerald-200 p-2" value={taskFilter} onChange={e=>setTaskFilter(e.target.value)}>
        <option value="">כל המשימות</option>{taskOptions.map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      {taskFilter&&<p className="text-xs text-stone-600">מוצגים אנשים ששובצו במשימה שנבחרה; הסכומים מתייחסים לכל משימותיהם בטווח שנבחר.</p>}
      <div className="flex flex-wrap gap-3 text-xs">
        <label className="flex items-center gap-1"><input type="checkbox" checked={showAll} onChange={e=>setShowAll(e.target.checked)}/> גם משתמשים ללא שיבוץ</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={onlyFlags} onChange={e=>setOnlyFlags(e.target.checked)}/> רק אנשים עם התראות או נתונים חסרים</label>
      </div>
      <p className="text-xs text-stone-600">לחצו על שם כדי לפרט את המשימות, את הפערים ואת הסיבות לסימון. חזרה על אותה משימה ורצף שמגיע בדיוק למינימום הם סימונים לבדיקה, לא הוכחה לשיבוץ שגוי.</p>
      {rows.length===0?<p className="text-stone-500">לא נמצאו אנשים המתאימים לסינון.</p>:rows.map(p=><PersonCard key={p.name} person={p} total={report.durationHours}/>)}
    </div>
  </PopupComponent>
}
