import {useEffect,useState} from 'react'
import type {DirectoryUser,MissionRecord,MissionOccurrenceRecord,ScheduleData,ScheduleSlot} from '@shared/systemTypes.tsx'
import {request} from '../../services/api.ts'
import {getSchedule} from '../../services/scheduleService.tsx'
import {listRanks} from '../../services/jobService.tsx'
import {canListCandidate,candidatePresence,matchesMission,rankLevelsForCandidates,type CandidateRange} from '@shared/manualCandidates.ts'
import {savedSlotSpan} from '@shared/scheduleExport.ts'
import {DateTime24Input} from './DateTime24Input.tsx'
import type {ScheduleImportResult,ScheduleImportRow} from '@shared/scheduleImport.ts'
import {manualMissionBounds,manualHistoryState,defaultManualAction,manualSplitRows} from '@shared/manualHistory.ts'
import {PopupComponent} from './PopupComponent.tsx'
import {SearchBar} from './SearchBar.tsx'

type Action='guest'|'split'|'history'|'add'|'finish'|'replace'|'cancel'|'lock'|'occurrence'
type Props={mission:MissionRecord;day:string;occurrence?:MissionOccurrenceRecord;slots:ScheduleSlot[];people:DirectoryUser[];selectedId?:string;initialAction?:Action;onClose:()=>void;onSaved:(s:ScheduleData)=>void}
const local=(d:Date)=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
const field='w-full rounded-lg border border-stone-300 bg-white p-2'
export function LiveAssignmentEditor({mission,day,occurrence,slots,people,selectedId,initialAction,onClose,onSaved}:Props){
  const bounds=manualMissionBounds(mission,day,occurrence)
  const [action,setAction]=useState<Action>(()=>defaultManualAction(initialAction??'add',bounds,Date.now()))
  const [id,setId]=useState(selectedId??slots[0]?.id??'')
  const [name,setName]=useState('')
  const [guestName,setGuestName]=useState('')
  const [guestConfirmed,setGuestConfirmed]=useState(false)
  const [firstName,setFirstName]=useState('')
  const [secondName,setSecondName]=useState('')
  const [splitAt,setSplitAt]=useState(()=>local(new Date(Math.floor((bounds.start+bounds.end)/120000)*60000)))
  const [splitPreview,setSplitPreview]=useState<{rows:ScheduleImportRow[];messages:string[]}|null>(null)
  const [splitConfirmed,setSplitConfirmed]=useState(false)
  const [query,setQuery]=useState('')
  const [at,setAt]=useState(()=>local(new Date(Math.max(Date.now(),bounds.start))))
  const [end,setEnd]=useState(()=>local(new Date(bounds.end)))
  const [historyStart,setHistoryStart]=useState(()=>local(new Date(bounds.start)))
  const [historyEnd,setHistoryEnd]=useState(()=>local(new Date(bounds.end)))
  const [historyConfirmed,setHistoryConfirmed]=useState(false)
  const [historyPreview,setHistoryPreview]=useState<{row:ScheduleImportRow;message:string}|null>(null)
  const [min,setMin]=useState(String(mission.minMembers))
  const [max,setMax]=useState(String(mission.maxMembers))
  const [reason,setReason]=useState('')
  const [allow,setAllow]=useState(false)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [levels,setLevels]=useState<Map<string,number>|null>(null)
  const [rankError,setRankError]=useState(false)
  const [allowUnrecordedHistory,setAllowUnrecordedHistory]=useState(false)
  useEffect(()=>{let active=true;listRanks().then(r=>{if(active)setLevels(rankLevelsForCandidates(r))}).catch(()=>{if(active)setRankError(true)});return()=>{active=false}},[])
  const slot=slots.find(s=>s.id===id)
  const needsMember=action==='add'||action==='replace'||action==='history'
  const needsSlot=action!=='add'&&action!=='occurrence'&&action!=='history'&&action!=='split'&&action!=='guest'
  const ended=bounds.end<=Date.now()
  const guestValid=Boolean(guestName.trim()&&guestConfirmed&&Date.parse(historyStart)>=bounds.start&&Date.parse(historyEnd)<=bounds.end&&Date.parse(historyEnd)>Date.parse(historyStart)&&Date.parse(historyEnd)>Date.now())
  const historyState=manualHistoryState(bounds,Date.parse(historyStart),Date.parse(historyEnd),Date.now())
  const now=Date.now(),cut=Date.parse(splitAt)
  const splitRows=manualSplitRows(bounds,cut,firstName,secondName,mission.id,day,now)
  const requirements=occurrence??mission
  const slotSpan=slot?savedSlotSpan(slot):null
  const validRange=(start:number,end:number):CandidateRange|null=>Number.isFinite(start)&&Number.isFinite(end)&&start<end?{start,end}:null
  const firstRange=cut>bounds.start&&cut<bounds.end?validRange(bounds.start,cut):null
  const secondRange=cut>bounds.start&&cut<bounds.end?validRange(cut,bounds.end):null
  const memberRange=action==='history'&&historyState?validRange(Date.parse(historyStart),Date.parse(historyEnd)):
    action==='replace'?slotSpan&&Date.parse(at)>=slotSpan.start?validRange(Date.parse(at),slotSpan.end):null:
    action==='add'?validRange(Math.max(Date.parse(at),bounds.start),bounds.end):null
  const candidates=(range:CandidateRange|null,exclude?:string|null)=>!levels||!range?[]:people.filter(p=>p.name!==exclude&&canListCandidate(p,requirements,levels,range,now,allowUnrecordedHistory&&(action==='history'||action==='split')))
  const firstBase=candidates(firstRange),secondBase=candidates(secondRange)
  const firstCandidates=firstBase.filter(p=>p.name!==secondName||!secondBase.some(s=>s.name===secondName))
  const secondCandidates=secondBase.filter(p=>p.name!==firstName||!firstBase.some(s=>s.name===firstName))
  const memberCandidates=candidates(memberRange,action==='replace'?slot?.memberName:undefined)
  const allowedMember=memberCandidates.some(p=>p.name===name)
  const allowedSplit=firstCandidates.some(p=>p.name===firstName)&&secondCandidates.some(p=>p.name===secondName)
  const applicableRanges=action==='split'?[firstRange,secondRange]:[memberRange]
  const missingHistory=(action==='history'||action==='split')&&levels&&applicableRanges.some(range=>range&&range.end<=now&&people.some(p=>matchesMission(p,requirements,levels)&&candidatePresence(p,range)==='unknown'))
  const labelFor=(p:DirectoryUser,range:CandidateRange|null)=>p.name+' · '+(p.rank??'')+(range&&candidatePresence(p,range)==='unknown'?' · נוכחות לא מתועדת':'')
  const emptyMessage=(list:DirectoryUser[],range:CandidateRange|null)=>list.length>0?null:<p className="text-xs text-amber-800">{!levels?rankError?'לא ניתן לטעון את הדרגות. פתחו את החלון מחדש.':'טוען נתוני דרגות…':!range?'יש לבחור טווח שעות תקין.':'לא נמצאו מועמדים בעלי התאמה ונוכחות מתועדת לכל הטווח.'}</p>
  function resetSplit(){setSplitPreview(null);setSplitConfirmed(false);setError('')}
  function resetHistory(){setHistoryPreview(null);setHistoryConfirmed(false);resetSplit();setError('')}
  const save=async()=>{
    if(busy)return
    setBusy(true);setError('')
    try{
      if(action==='guest'){
        if(!guestValid)throw new Error('יש להשלים ולאשר את פרטי האדם החד-פעמי')
        onSaved(await request<ScheduleData>('/schedule/live',{method:'POST',body:JSON.stringify({
          action:'guest',missionId:mission.id,day,memberId:guestName,startAt:new Date(historyStart).toISOString(),
          endAt:new Date(historyEnd).toISOString(),confirmed:guestConfirmed
        })}))
        return
      }
      if(action==='split'){
        if(!allowedSplit)throw new Error('יש לבחור שני משתמשים מתאימים לכל אחד מטווחי השיבוץ')
        const rows=manualSplitRows(bounds,Date.parse(splitAt),firstName,secondName,mission.id,day,Date.now())
        if(!rows)throw new Error('יש לבחור שני אנשים שונים ושעת חילוף בתוך המופע')
        const apply=Boolean(splitConfirmed&&splitPreview&&JSON.stringify(splitPreview.rows)===JSON.stringify(rows))
        const result=await request<ScheduleImportResult>('/schedule/import',{method:'POST',body:JSON.stringify({mode:'manualSplit',rows,allowEarlier:true,apply,confirmed:apply})})
        if(result.rows.length!==2||result.rows.some(r=>r.action==='error'))throw new Error(result.rows.map((r,i)=>r.action==='error'?rows[i].memberId+': '+r.message:'').filter(Boolean).join(' · ')||'בדיקת החלוקה נכשלה')
        if(apply){
          if(!result.saved)throw new Error('החלוקה לא נשמרה')
          onSaved(await getSchedule())
        }else{
          setSplitPreview({rows,messages:result.rows.map(r=>r.message)});setSplitConfirmed(false)
        }
        return
      }
      if(needsMember&&!allowedMember)throw new Error('יש לבחור משתמש מתאים לטווח השיבוץ')
      if(action==='history'){
        const state=manualHistoryState(bounds,Date.parse(historyStart),Date.parse(historyEnd),Date.now())
        if(!state)throw new Error('יש לבחור התחלה שכבר התרחשה וסיום מאוחר יותר, בתוך שעות המשימה')
        const row:ScheduleImportRow={missionId:mission.id,day,memberId:name,startAt:new Date(historyStart).toISOString(),endAt:new Date(historyEnd).toISOString(),inProgress:state==='in_progress'}
        const apply=Boolean(historyConfirmed&&historyPreview&&JSON.stringify(historyPreview.row)===JSON.stringify(row))
        const result=await request<ScheduleImportResult>('/schedule/import',{method:'POST',body:JSON.stringify({rows:[row],apply,confirmed:apply})})
        if(result.rows.length!==1||result.rows[0].action==='error')throw new Error(result.rows[0]?.message??'בדיקת השיבוץ נכשלה')
        if(apply){
          if(!result.saved)throw new Error('השיבוץ לא נשמר; יש לבדוק מחדש')
          onSaved(await getSchedule())
        }else{
          setHistoryPreview({row,message:result.rows[0].message});setHistoryConfirmed(false)
        }
        return
      }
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
  return <PopupComponent title={action==='history'?'תיעוד שיבוץ עבר':'ניהול בזמן אמת'} onClose={()=>{if(!busy)onClose()}}>
    <form dir="rtl" className="flex flex-col gap-3" onSubmit={e=>{e.preventDefault();void save()}}>
      <p className="font-semibold">{mission.name} · {day}</p>
      <label>פעולה<select className={field} disabled={busy} value={action} onChange={e=>{setAction(e.target.value as Action);resetHistory();setAllow(false);setGuestConfirmed(false)}}>
        <option value="add" disabled={ended}>שיבוץ ידני (נעול)</option><option value="history" disabled={bounds.start>Date.now()}>תיעוד שיבוץ שבוצע בעבר</option><option value="finish">סיום בפועל</option><option value="replace">החלפה מזמן מסוים</option>
        <option value="guest" disabled={ended}>הוספת אדם חד-פעמי</option><option value="split">חלוקה לשני משובצים (נעול)</option><option value="cancel">ביטול שיבוץ עתידי</option><option value="lock">נעילה / ביטול נעילה</option><option value="occurrence">שינוי סיום או כמות במופע</option>
      </select></label>
      {(action==='split'||needsMember)&&<>
        <p className="text-xs text-stone-600">מוצגים בעלי דרגה והכשרות מתאימות שנוכחים לפי דוח הנוכחות לכל טווח השיבוץ. ההתאמה מתעדכנת בשינוי השעות.</p>
        {missingHistory&&<label className="flex gap-2 text-xs"><input type="checkbox" checked={allowUnrecordedHistory} disabled={busy} onChange={e=>{setAllowUnrecordedHistory(e.target.checked);resetHistory()}}/>תיעוד עבר בלבד: הצג גם מועמדים מתאימים שנוכחותם אינה מתועדת, לאימות ידני.</label>}
      </>}
      {action==='guest'&&<>
        <p className="text-sm text-stone-600">האדם יופיע רק בשיבוץ זה, ללא יצירת משתמש או הכללה בשיבוץ אוטומטי. אם המופע מלא, יתווסף מקום אחד מעבר לכמות הרגילה.</p>
        <label>שם מלא<input className={field} required maxLength={100} value={guestName} disabled={busy} onChange={e=>{setGuestName(e.target.value);setGuestConfirmed(false)}}/></label>
        <DateTime24Input label="התחלה" required disabled={busy} value={historyStart} onChange={v=>{setHistoryStart(v);setGuestConfirmed(false)}}/>
        <DateTime24Input label="סיום" required disabled={busy} value={historyEnd} onChange={v=>{setHistoryEnd(v);setGuestConfirmed(false)}}/>
        <label className="flex gap-2"><input type="checkbox" checked={guestConfirmed} disabled={busy} onChange={e=>setGuestConfirmed(e.target.checked)}/>אישרתי ידנית זמינות והתאמה למשימה בטווח שנבחר. זהו שיבוץ נעול, לא אימות עבודה בפועל.</label>
      </>}
      {action==='split'&&<>
        <p className="text-sm text-stone-600">בחרו מי ביצע את החלק הראשון ומי מבצע את החלק השני. שני החלקים יכסו את המופע ברצף ויישמרו נעולים, לאחר בדיקה ואישור.</p>
        <label>משובץ לפני החילוף<select className={field} disabled={busy} required value={firstCandidates.some(p=>p.name===firstName)?firstName:''} onChange={e=>{setFirstName(e.target.value);resetSplit()}}>
          <option value="">בחר משתמש</option>{firstCandidates.map(p=><option key={p.name} value={p.name}>{labelFor(p,firstRange)}</option>)}
        </select></label>
        {emptyMessage(firstCandidates,firstRange)}
        <DateTime24Input label="שעת החילוף" disabled={busy} required value={splitAt} onChange={v=>{setSplitAt(v);resetSplit()}}/>
        <label>משובץ אחרי החילוף<select className={field} disabled={busy} required value={secondCandidates.some(p=>p.name===secondName)?secondName:''} onChange={e=>{setSecondName(e.target.value);resetSplit()}}>
          <option value="">בחר משתמש</option>{secondCandidates.map(p=><option key={p.name} value={p.name}>{labelFor(p,secondRange)}</option>)}
        </select></label>
        {emptyMessage(secondCandidates,secondRange)}
        {splitRows&&allowedSplit&&<div className="rounded-lg bg-emerald-50 p-2 text-xs space-y-1">{splitRows.map(row=><p key={row.memberId}><b>{row.memberId}</b> · <span dir="ltr">{local(new Date(row.startAt)).replace('T',' ')} – {local(new Date(row.endAt)).replace('T',' ')}</span></p>)}</div>}
        <p className="text-xs text-stone-600">שעות עבר יתועדו בפועל; שעות עתיד יישמרו כתכנון בלבד. לא יוחלף תיעוד קיים סותר.</p>
        {splitPreview&&<><div role="status" className="rounded-lg bg-emerald-50 p-2 text-xs">{splitPreview.messages.map((message,i)=><p key={i}>{splitPreview.rows[i].memberId}: {message}</p>)}</div><label className="flex gap-2"><input type="checkbox" checked={splitConfirmed} disabled={busy} onChange={e=>setSplitConfirmed(e.target.checked)}/>אני מאשר את החלוקה ואת שעות העבר שבוצעו בפועל, ואת נעילת שני החלקים.</label></>}
      </>}
      {needsSlot&&<label>שיבוץ<select className={field} required value={id} onChange={e=>setId(e.target.value)}><option value="">בחר שיבוץ</option>{slots.filter(s=>s.id&&!s.cancelled).map(s=><option key={s.id} value={s.id}>{s.memberName} · {s.startHour}–{s.endHour}{s.locked?' (נעול)':''}</option>)}</select></label>}
      {needsMember&&<><SearchBar value={query} onChange={setQuery} placeholder="חיפוש לפי שם"/>
        <label>משתמש<select className={field} disabled={busy} required value={allowedMember?name:''} onChange={e=>{setName(e.target.value);resetHistory()}}><option value="">בחר משתמש</option>{memberCandidates.filter(p=>p.name===name||p.name.includes(query.trim())).map(p=><option key={p.name} value={p.name}>{labelFor(p,memberRange)}</option>)}</select></label>
        {emptyMessage(memberCandidates,memberRange)}
      </>}
      {['add','replace','finish'].includes(action)&&<DateTime24Input label="זמן השינוי" required disabled={busy} value={at} onChange={v=>{setAt(v);resetHistory()}}/>}
      {action==='history'&&<>
        <p className="text-sm text-stone-600">תיעוד היסטורי מיועד לעבודה שבוצעה באמת, ולא לשיבוץ עתידי. שעות ברירת המחדל הן שעות המופע; ניתן לתעד גם חלק ממנו.</p>
        <DateTime24Input label="התחלה בפועל" disabled={busy} required value={historyStart} onChange={v=>{setHistoryStart(v);resetHistory()}}/>
        <DateTime24Input label="סיום בפועל / מתוכנן" disabled={busy} required value={historyEnd} onChange={v=>{setHistoryEnd(v);resetHistory()}}/>
        {!historyState&&<p className="text-sm text-red-700">השעות חייבות להיות בתוך המופע, וההתחלה אינה יכולה להיות בעתיד.</p>}
        {historyState==='in_progress'&&<p className="text-sm text-amber-800">השיבוץ עדיין בעיצומו: רק ההתחלה תתועד בפועל.</p>}
        <p className="text-sm text-stone-600">השרת בודק חפיפה, קיבולת ותיעוד קיים. תיעוד עבר אינו אישור להתאמה או למנוחה לפי הכללים הנוכחיים.</p>
        {historyPreview&&<><p role="status" className="rounded-lg bg-emerald-50 p-2 text-sm">{historyPreview.message}</p><label className="flex gap-2"><input type="checkbox" disabled={busy} checked={historyConfirmed} onChange={e=>setHistoryConfirmed(e.target.checked)}/>אני מאשר את שעות העבודה בפועל; אם העבודה עדיין בעיצומה, הסיום מתוכנן בלבד.</label></>}
      </>}
      {action==='occurrence'&&<>
        <DateTime24Input label="סיום חדש" required disabled={busy} value={end} onChange={setEnd}/>
        <label>מינימום משתתפים<input className={field} type="number" min="1" required value={min} onChange={e=>setMin(e.target.value)}/></label>
        <label>מקסימום משתתפים<input className={field} type="number" min="1" required value={max} onChange={e=>setMax(e.target.value)}/></label>
        <p className="text-sm text-stone-600">הקטנת הכמות דורשת לסיים תחילה את השיבוצים העודפים. הארכה בודקת זמינות ומנוחה של המשובצים הקיימים.</p>
      </>}
      {action==='lock'&&<p>{slot?.locked?'הסר את סימון הנעילה':'שמור שיבוץ ידני נעול'}</p>}
      {needsMember&&action!=='history'&&<><p className="text-sm text-stone-600">השרת יבדוק התאמה, חפיפות ומנוחה לפני שמירה. מנוחה מחייבת אינה ניתנת להחרגה.</p>
        {error.includes('החרגה')&&<label className="flex gap-2"><input type="checkbox" checked={allow} onChange={e=>setAllow(e.target.checked)}/>אישור חריגה ממנוחה שאינה מחייבת</label>}
        {allow&&<label>נימוק חובה<textarea required className={field} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
      </>}
      {error&&<p role="alert" className="text-red-700 text-sm">{error}</p>}
      <button type="submit" disabled={busy||(needsMember&&!allowedMember)||(needsSlot&&!slot)||(allow&&!reason.trim())||(action==='split'&&(!splitRows||!allowedSplit||Boolean(splitPreview&&!splitConfirmed)))||(action==='add'&&ended)||(action==='guest'&&!guestValid)||(action==='history'&&(!historyState||Boolean(historyPreview&&!historyConfirmed)))} className="rounded-xl bg-emerald-600 p-2 text-white disabled:opacity-50">{busy?'בודק ושומר...':action==='split'?(splitPreview?'אישור ונעילת החלוקה':'בדיקת החלוקה'):action==='history'?(historyPreview?'אישור תיעוד ושמירה':'בדיקת תיעוד עבר'):'אישור ושמירה'}</button>
    </form>
  </PopupComponent>
}
