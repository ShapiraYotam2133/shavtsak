import { useEffect, useRef, useState } from 'react'
import {DateTime24Input} from './DateTime24Input.tsx'
import type { DirectoryUser, MissionRecord, MissionOccurrenceRecord, ScheduleData } from '@shared/systemTypes.tsx'
import { activePlanWindow, withinPlanWindow, validHistoricalOccurrenceRange, defaultImportMode, inferFuturePlanDay, type ImportMode } from '@shared/plannedImportRules.ts'
import { planningDayWindow } from '@shared/planningWindow.ts'
import { workState, importMissionsOnDay } from '@shared/historyImportRules.ts'
import { personCandidates, importedTaskName, normalizeTaskName, commandBase } from '@shared/importMatching.ts'
import { parseHistoryImportTable } from '@shared/historyImportTable.ts'
import { retimeImportDraft, validImportInterval, type DraftInterval } from '@shared/importDraftTiming.ts'
import { readFirstSheet } from '@shared/excelFuncs.ts'
import type { ScheduleImportRow, ScheduleImportResult } from '@shared/scheduleImport.ts'
import { request } from '../../services/api.ts'
import { addUserAlias } from '../../services/userService.tsx'
import { getSchedule } from '../../services/scheduleService.tsx'
import { readScheduleImage, type DetectedRow } from './scheduleImage.ts'
import { makeImportGrid, missionInterval, missionMatches, localDateTime, shiftImportDay } from './scheduleImportGrid.ts'
import { ScheduleImportGrid } from './ScheduleImportGrid.tsx'
import { OneOffMissionForm, type OneOffDetails } from './OneOffMissionForm.tsx'
import { oneOffMissionTiming } from '@shared/oneOffMission.ts'

type Draft = DetectedRow & { missionId:string; memberId:string; day:string; roleLabel?:string }
const field='w-full rounded-lg border border-emerald-200 bg-white p-2 text-sm'
const btn='rounded-xl bg-emerald-700 px-4 py-2 text-white disabled:opacity-40'
const missionLabel=(m:MissionRecord)=>m.name+' · '+m.startHour+'–'+m.endHour+' · '+(m.minRank===m.maxRank?m.minRank:m.minRank+'–'+m.maxRank)
function unique<T>(items:T[]):T|undefined{return items.length===1?items[0]:undefined}


// Keep temporary time edits local until explicitly applied, so the selected grid cell does not disappear mid-edit.
function ImportRowTiming({row,range,busy,planned,onApply}:{row:Draft;range:DraftInterval|null;busy:boolean;planned:boolean;onApply:(interval:DraftInterval)=>void}){
  const [start,setStart]=useState(row.start)
  const [end,setEnd]=useState(row.end)
  const [editing,setEditing]=useState(false)
  const valid=validImportInterval(start,end)
  const sameRange=range?.start===row.start&&range?.end===row.end
  return <div className="col-span-3 rounded-lg border border-emerald-200 bg-white p-2 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span>שעות השיבוץ בטיוטה: <span dir="ltr">{row.start.replace('T',' ')} – {row.end.replace('T',' ')}</span></span>
      <div className="flex flex-wrap gap-2">
        {range&&!sameRange&&<button type="button" disabled={busy} className="rounded-lg border border-emerald-600 p-2 text-emerald-800" onClick={()=>onApply(range)}>השתמש בשעות המשימה ({range.start.slice(11)}–{range.end.slice(11)})</button>}
        <button type="button" disabled={busy} className="rounded-lg border p-2" onClick={()=>setEditing(!editing)}>{editing?'סגירת עריכת שעות':'קביעת שעות ידנית'}</button>
      </div>
    </div>
    {editing&&<div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
      <DateTime24Input label={planned?'התחלה מתוכננת':'התחלה בפועל'} value={start} disabled={busy} onChange={setStart}/>
      <DateTime24Input label={planned?'סיום מתוכנן':'סיום בפועל / מתוכנן'} value={end} disabled={busy} onChange={setEnd}/>
      {!valid&&<p className="text-red-700 sm:col-span-2">הסיום חייב להיות אחרי ההתחלה.</p>}
      <button type="button" className={btn+' sm:col-span-2'} disabled={busy||!valid} onClick={()=>{onApply({start,end});setEditing(false)}}>עדכון השעות בטיוטה</button>
    </div>}
  </div>
}

export function ScheduleImportEditor({people,missions,occurrences,day,onClose,onSaved,onPersonUpdated,onMissionCreated}:{people:DirectoryUser[];missions:MissionRecord[];occurrences:MissionOccurrenceRecord[];day:string;onClose:()=>void;onSaved:(s:ScheduleData)=>void;onPersonUpdated:(p:DirectoryUser)=>void;onMissionCreated:(m:MissionRecord)=>void}){
  const today=localDateTime(new Date()).slice(0,10)
  const [date,setDate]=useState(day)
  const [mode,setMode]=useState<ImportMode>(()=>defaultImportMode(day,Date.now()))
  const planned=mode==='planned'
  const [advisoryReason,setAdvisoryReason]=useState('')
  const [acceptOverlap,setAcceptOverlap]=useState(false)
  const [historicalRanges,setHistoricalRanges]=useState<Record<string,DraftInterval>>({})
  const occurrenceKeyFor=(row:Draft)=>JSON.stringify([row.missionId,row.day])
  const [allowEarlier,setAllowEarlier]=useState(false)
  const [validatedData,setValidatedData]=useState<ScheduleImportRow[]>([])
  const allMissions=missions
  const choices=(key:string,earlier=allowEarlier,kind:ImportMode=mode)=>importMissionsOnDay(allMissions,occurrences,key,today,kind==='history'&&earlier,kind==='planned')
  const [rows,setRows]=useState<Draft[]>([])
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [checked,setChecked]=useState(false)
  const [preview,setPreview]=useState<ScheduleImportResult|null>(null)
  const [paste,setPaste]=useState('')
  const [view,setView]=useState<'grid'|'list'>('grid')
  const [selectedCell,setSelectedCell]=useState<string|null>(null)
  const [resultIndices,setResultIndices]=useState<number[]>([])
  const [approvedCells,setApprovedCells]=useState<string[]>([])
  const cellEditor=useRef<HTMLElement>(null)
  const grid=makeImportGrid(rows)
  const selected=grid.cells.find(c=>c.key===selectedCell)
  useEffect(()=>{if(selectedCell)cellEditor.current?.scrollIntoView({block:'nearest'})},[selectedCell,view])
  const active=(r:Draft)=>!r.excluded&&Boolean(r.person||r.memberId||r.sourceText)
  const errorIndices=new Set(preview?.rows.filter(r=>r.action==='error').map(r=>resultIndices[r.index])??[])
  const catalogNames=[...allMissions.map(m=>m.name),...occurrences.map(o=>o.name)]
  const expectedTask=(r:DetectedRow)=>importedTaskName(r.task,r.positionInCell,r.explicitRole,catalogNames)
  function issues(r:Draft):string[]{
    if(!active(r))return []
    const reasons:string[]=[]
    if(r.reviewNote)reasons.push(r.reviewNote)
    if(!people.some(p=>p.name===r.memberId))reasons.push('לא נבחר משתמש מזוהה')
    const mission=choices(r.day).find(m=>m.id===r.missionId)
    const expected=expectedTask(r), key=normalizeTaskName(expected), base=commandBase(expected)
    if(!mission){
      const nameMatches=catalogNames.some(name=>normalizeTaskName(name)===key)
      const candidates=[...choices(r.day),...choices(shiftImportDay(r.day,-1))]
      const matches=missionMatches(candidates,expected,r.start,r.end)
      if(!key)reasons.push('יש לבחור משימה')
      else if(!nameMatches)reasons.push('לא קיימת הגדרה בשם "'+expected+'". אפשר להגדיר כאן משימה חד-פעמית'+(base?' (לא לשייך למשימת הצוות הרגילה)':''))
      else if(matches.length>1)reasons.push('נמצאו כמה הגדרות מתאימות ל"'+expected+'"; יש לבחור את המופע הנכון')
      else if(matches.length===1)reasons.push('נמצאה הגדרה מתאימה ל"'+expected+'"; יש לבחור אותה ביום המשימה המתאים')
      else if(candidates.some(m=>normalizeTaskName(m.name)===key))reasons.push('קיימת הגדרה ל"'+expected+'" אך שעותיה אינן מכסות את השיבוץ; יש לבדוק את השעות ואת יום המשימה')
      else reasons.push('קיימת הגדרה ל"'+expected+'" אך אינה תקפה ביום המשימה. בדקו את תוקף התאריכים, ימי השבוע והאפשרות לשימוש בתבנית היסטורית')
    }else if(base&&normalizeTaskName(mission.name)===base){
      reasons.push('תפקיד מפקד אינו משימת הצוות הרגילה. יש לבחור הגדרה נפרדת ל"'+expected+'"')
    }
    const start=Date.parse(r.start),end=Date.parse(r.end)
    if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end)reasons.push('טווח השעות אינו תקין')
    else if(planned&&!withinPlanWindow(activePlanWindow(date,Date.now()),start,end))reasons.push('השיבוץ אינו שייך ליום תכנון שטרם הסתיים')
    else if(!planned&&start>Date.now())reasons.push('המשימה טרם התחילה — יש לעבור לקליטת שיבוץ מתוכנן ונעול')
    const range=mission?rangeFor(r):null
    if(mission&&!range)reasons.push('המשימה שנבחרה אינה תקפה ביום זה')
    if(range&&(r.start<range.start||r.end>range.end))reasons.push('השעות אינן בתוך טווח המשימה שנבחרה')
    return reasons
  }
  const rowIssues=rows.map(issues)
  const unresolved=new Set(rowIssues.flatMap((reasons,i)=>reasons.length?[i]:[]))
  const reviewIndices=new Set([...errorIndices,...unresolved])
  const nextReview=()=>{const cell=grid.cells.find(c=>c.indices.some(i=>reviewIndices.has(i)));if(cell){setView('grid');setSelectedCell(cell.key);cellEditor.current?.scrollIntoView({block:'nearest'})}else setView('list')}
  const invalidateCell=(i:number)=>{const cell=grid.cells.find(c=>c.indices.includes(i));if(cell)setApprovedCells(old=>old.filter(key=>key!==cell.key))}
  function roleFor(row:Draft,missionId:string){return choices(row.day).find(m=>m.id===missionId)?.name??row.roleLabel}
  function suggestedNames(r:Draft){return r.memberId&&!people.some(p=>p.name===r.memberId)?personCandidates(people,r.memberId):r.person&&!r.memberId?personCandidates(people,r.person):[]}
  function resolveTypedName(i:number,value:string){
    if(people.some(p=>p.name===value))return
    const match=unique(personCandidates(people,value))
    if(match)change(i,{memberId:match.name})
  }
  function canSaveAlias(row:Draft){
    return !row.excluded&&Boolean(row.person.trim())&&row.person.length<=100&&people.some(p=>p.name===row.memberId)&&personCandidates(people,row.person).length===0
  }
  async function saveAlias(i:number){
    const row=rows[i]
    if(!canSaveAlias(row)||!window.confirm('לשמור את "'+row.person+'" ככינוי של '+row.memberId+'?'))return
    setBusy(true);setMessage('')
    try{
      const updated=await addUserAlias(row.memberId,row.person)
      onPersonUpdated(updated)
      const nextPeople=people.map(p=>p.name===updated.name?updated:p)
      setRows(old=>old.map(r=>{
        if(r.excluded||r.memberId)return r
        const match=unique(personCandidates(nextPeople,r.person))
        return match?.name===updated.name?{...r,memberId:match.name}:r
      }))
      setApprovedCells([]);setPreview(null);setChecked(false)
      setMessage('הכינוי נשמר וזיהויים ייחודיים נוספים מולאו בטיוטה.')
    }catch(e){setMessage(e instanceof Error?e.message:'שמירת הכינוי נכשלה')}finally{setBusy(false)}
  }
  function resolve(raw:DetectedRow,earlier=allowEarlier,kind:ImportMode=mode):Draft{
    const match=unique(personCandidates(people,raw.person))
    const startDay=raw.start.slice(0,10)
    const candidates=[...choices(startDay,earlier,kind),...choices(shiftImportDay(startDay,-1),earlier,kind)]
    const roleLabel=expectedTask(raw)
    const matches=raw.explicitRole==='driver'?[]:missionMatches(candidates,roleLabel,raw.start,raw.end)
    const matchMission=unique(matches)
    // A unique named historical definition can be selected even if its current clocks differ.
    const fallback=(kind==='history'&&raw.explicitRole!=='driver'&&!matches.length)?unique(choices(startDay,earlier,kind).filter(m=>normalizeTaskName(m.name)===normalizeTaskName(roleLabel))):undefined
    return {...raw,memberId:match?.name??'',missionId:matchMission?.mission.id??fallback?.id??'',day:matchMission?.day??startDay,roleLabel:matchMission?.mission.name??fallback?.name??roleLabel}
  }
  const planDayFor=(raw:readonly DetectedRow[])=>inferFuturePlanDay(date,raw.map(r=>({start:Date.parse(r.start),end:Date.parse(r.end)})),Date.now())
  function setDrafts(raw:DetectedRow[]){
    if(!raw.length||raw.length>400)throw new Error('יש להזין 1–400 שורות')
    const inferred=planDayFor(raw)
    const now=Date.now(),window=activePlanWindow(date,now)
    // An old dated spreadsheet loaded from today's screen should still remain a historical import.
    const intervals=raw.map(r=>({start:Date.parse(r.start),end:Date.parse(r.end)})).filter(r=>Number.isFinite(r.start)&&Number.isFinite(r.end)&&r.start<r.end)
    const oldFile=intervals.length>0&&intervals.every(r=>r.end<=now)&&intervals.some(r=>!withinPlanWindow(window,r.start,r.end))
    const kind:ImportMode=inferred?'planned':oldFile?'history':mode
    setMode(kind)
    if(inferred)setDate(inferred)
    else if(oldFile&&date>today)setDate(today)
    setRows(raw.map(r=>resolve(r,allowEarlier,kind)));setHistoricalRanges({});setApprovedCells([]);setPreview(null);setChecked(false);setSelectedCell(null);setView('grid')
  }
  function changeMode(next:ImportMode){
    if(next===mode)return
    const inferred=next==='planned'?planDayFor(rows.filter(active)):undefined
    if(next==='planned'&&!inferred&&!activePlanWindow(date,Date.now())){
      if(rows.length){setMessage('יש לבחור יום תכנון שטרם הסתיים. שיבוצים בתאריך ישן מיועדים לתיעוד עבר.');return}
      setDate(today)
    }else if(inferred)setDate(inferred)
    if(next==='history'&&date>today&&!rows.length)setDate(today)
    setMode(next);setPreview(null);setChecked(false);setValidatedData([]);setApprovedCells([])
    // Preserve edited identities and source times; only rematch missions unavailable in the new mode.
    setRows(old=>old.map(r=>{
      if(r.missionId&&choices(r.day,allowEarlier,next).some(m=>m.id===r.missionId))return r
      const matched=resolve(r,allowEarlier,next)
      return {...r,missionId:matched.missionId,day:matched.day,roleLabel:matched.roleLabel}
    }))
    setMessage(next==='planned'?'הטיוטה נשארה פתוחה. כל המשימות ייבדקו כשיבוצים מתוכננים, ללא אישור נוכחות.':'הטיוטה הועברה לתיעוד עבודה בפועל.')
  }
  function change(i:number,patch:Partial<Draft>){invalidateCell(i);setRows(old=>old.map((r,j)=>j===i?{...r,...patch,...(patch.missionId?{roleLabel:roleFor(r,patch.missionId)}:{})}:r));setPreview(null);setChecked(false)}
  function changeTiming(i:number,interval:DraftInterval){
    const changed=retimeImportDraft(rows,i,interval)
    if(!changed)return
    setRows(changed.rows)
    setApprovedCells(old=>old.filter(key=>key!==changed.previousKey&&key!==changed.nextKey))
    setSelectedCell(changed.nextKey)
    setPreview(null);setChecked(false)
  }
  function rangeFor(row:Draft){
    const mission=choices(row.day).find(m=>m.id===row.missionId)
    return mission?(!planned?historicalRanges[occurrenceKeyFor(row)]??missionInterval(mission,row.day):missionInterval(mission,row.day)):null
  }
  function canSetHistoricalRange(row:Draft){
    if(planned||!row.missionId||!validHistoricalOccurrenceRange(row.day,Date.parse(row.start),Date.parse(row.end),Date.now()))return false
    const mission=choices(row.day).find(m=>m.id===row.missionId),range=mission&&missionInterval(mission,row.day)
    return Boolean(range&&mission&&normalizeTaskName(mission.name)===normalizeTaskName(expectedTask(row))&&(row.start<range.start||row.end>range.end)&&!occurrences.some(o=>o.day===row.day&&o.missionId===row.missionId))
  }
  function setHistoricalRange(row:Draft){
    if(!canSetHistoricalRange(row))return
    if(!window.confirm('לשמור את שעות המופע ההיסטורי לפי הטיוטה, לתאריך זה בלבד? הגדרת המשימה הקבועה לא תשתנה.'))return
    setHistoricalRanges(old=>({...old,[occurrenceKeyFor(row)]:{start:row.start,end:row.end}}));setApprovedCells([]);setPreview(null);setChecked(false)
  }
  function clearHistoricalRange(row:Draft){
    setHistoricalRanges(old=>{const next={...old};delete next[occurrenceKeyFor(row)];return next});setApprovedCells([]);setPreview(null);setChecked(false)
  }
  function loadDefined(){
    const drafts:Draft[]=[]
    const window=planned?activePlanWindow(date,Date.now()):planningDayWindow(date)
    if(!window){setMessage('יש לבחור תאריך תקין');return}
    const now=Date.now()
    for(const occurrenceDay of [shiftImportDay(date,-1),date,shiftImportDay(date,1)]){
      for(const mission of choices(occurrenceDay)){
        const range=missionInterval(mission,occurrenceDay)
        if(!range)continue
        const start=Date.parse(range.start),end=Date.parse(range.end)
        if(start>=window.end||end<=window.start||(!planned&&start>now))continue
        for(let i=0;i<Math.min(mission.minMembers,401);i++)drafts.push({task:mission.name,person:'',...range,missionId:mission.id,memberId:'',day:occurrenceDay})
      }
    }
    if(!drafts.length){setMessage('אין משימות מוגדרות בתאריך זה. ניתן להגדיר אותן בניהול משימות או לטעון צילום.');return}
    if(drafts.length>400){setMessage('יותר מדי תאים לתאריך אחד');return}
    setRows(drafts);setApprovedCells([]);setSelectedCell(null);setPreview(null);setChecked(false);setView('grid')
    setMessage(planned?'בחרו תא והזינו את השיבוץ המתוכנן לכל היום. תאים ריקים לא יישמרו.':'בחרו תא והזינו רק את מי שכבר התחיל לעבוד. תאים ריקים לא יישמרו. משימות החוצות את גבול היום מוצגות במלואן.')
  }
  function addToCell(indices:number[]){
    if(rows.length>=400)return
    const first=rows[indices[0]]
    const draft=first.positionInCell===undefined?{...rows[indices.at(-1)!],person:'',memberId:'',sourceText:undefined,reviewNote:undefined,explicitRole:undefined,excluded:false}:resolve({...first,person:'',sourceText:undefined,reviewNote:undefined,explicitRole:undefined,excluded:false,positionInCell:indices.length})
    invalidateCell(indices[0]);setRows(old=>[...old,draft]);setPreview(null);setChecked(false)
  }
  function cellMission(indices:number[],missionId:string){
    invalidateCell(indices[0]);setRows(old=>old.map((row,i)=>indices.includes(i)&&!row.excluded?{...row,missionId,roleLabel:roleFor(row,missionId)}:row));setPreview(null);setChecked(false)
  }
  // Only create when the import's dates/clock interval can be represented exactly.
  // An existing overlapping definition (including cancelled snapshots) must be resolved, not duplicated.
  function canCreateOneOff(row:Draft){
    const task=expectedTask(row),key=normalizeTaskName(task),timing=oneOffMissionTiming(row.start,row.end)
    if(!row.excluded&&!row.missionId&&timing&&(!planned?Date.parse(row.start)<=Date.now():withinPlanWindow(activePlanWindow(date,Date.now()),Date.parse(row.start),Date.parse(row.end)))){
      const days=[timing.startDate,shiftImportDay(timing.startDate,-1),shiftImportDay(timing.startDate,1)]
      if(occurrences.some(o=>days.includes(o.day)&&o.cancelled&&normalizeTaskName(o.name)===key))return false
      if(key&&days.some(d=>choices(d,!planned).some(m=>{const range=missionInterval(m,d);return normalizeTaskName(m.name)===key&&range&&range.start<row.end&&range.end>row.start})))return false
      return true
    }
    return false
  }
  function oneOffGroup(row:Draft){
    const key=normalizeTaskName(expectedTask(row))
    return rows.filter(r=>!r.excluded&&!r.missionId&&r.start===row.start&&r.end===row.end&&normalizeTaskName(expectedTask(r))===key&&active(r))
  }
  function oneOffTemplates(row:Draft){
    const command=Boolean(commandBase(expectedTask(row)))
    return allMissions.filter(m=>Boolean(commandBase(m.name))===command)
  }
  async function createOneOff(i:number,details:OneOffDetails){
    const row=rows[i],timing=oneOffMissionTiming(row.start,row.end)
    if(!timing||!canCreateOneOff(row))return
    const sourceKey=normalizeTaskName(expectedTask(row)),key=normalizeTaskName(details.name),startDay=timing.startDate
    if(commandBase(expectedTask(row))&&!commandBase(details.name)){setMessage('יש לשמור תפקיד מפקד כמשימה נפרדת.');return}
    if(!key){setMessage('יש להזין שם משימה.');return}
    if(!window.confirm('ליצור משימה חד-פעמית של "'+details.name+'" בשעות שבטיוטה, עם '+details.maxMembers+' מקומות? הגדרת המשימה תישמר מיד; השיבוצים יישמרו לאחר אישור נפרד.'))return
    setBusy(true);setMessage('')
    try{
      const fresh=await request<MissionRecord[]>('/missions')
      const days=[startDay,shiftImportDay(startDay,-1),shiftImportDay(startDay,1)]
      if(occurrences.some(o=>days.includes(o.day)&&o.cancelled&&normalizeTaskName(o.name)===key)||days.some(d=>importMissionsOnDay(fresh,occurrences,d,today,!planned,planned).some(m=>{
        const range=missionInterval(m,d)
        return normalizeTaskName(m.name)===key&&range&&range.start<row.end&&range.end>row.start
      })))throw new Error('כבר קיימת הגדרה חופפת למשימה זו. יש לרענן את המשימות ולבדוק אותה.')
      const created=await request<MissionRecord>('/missions',{method:'POST',body:JSON.stringify({...details,...timing,oneOff:true})})
      onMissionCreated(created)
      setRows(old=>old.map((r,j)=>!r.excluded&&!r.missionId&&normalizeTaskName(expectedTask(r))===sourceKey&&r.start===row.start&&r.end===row.end&&(j===i||active(r))?{...r,missionId:created.id,day:startDay,roleLabel:created.name}:r))
      setApprovedCells([]);setPreview(null);setChecked(false)
      setMessage('הוגדרה משימה חד-פעמית. יש לבצע בדיקת ייבוא ולאשר את השיבוצים בנפרד.')
    }catch(err){setMessage(err instanceof Error?err.message:'יצירת המשימה נכשלה')}finally{setBusy(false)}
  }
  function oneOffForm(i:number){
    const row=rows[i]
    if(!canCreateOneOff(row))return null
    return <OneOffMissionForm key={JSON.stringify([i,row.start,row.end,expectedTask(row)])} task={expectedTask(row)} start={row.start} end={row.end} count={oneOffGroup(row).length} templates={oneOffTemplates(row)} busy={busy} onCreate={details=>void createOneOff(i,details)}/>
  }
  function parseTable(data:readonly (readonly unknown[])[]){
    setDrafts(parseHistoryImportTable(data))
  }
  async function fileInput(file:File){
    setBusy(true);setMessage('');setPreview(null);setChecked(false)
    try{
      if(file.type.startsWith('image/')){
        setMessage('טוען מנוע זיהוי מקומי…')
        setDrafts(await readScheduleImage(file,date,setMessage,catalogNames))
      }else{parseTable(await readFirstSheet(file))}
      setMessage('ההתאמות הייחודיות מולאו אוטומטית. יש לתקן תאים מסומנים ולסקור את הטבלה לפני אישור מרוכז. לא נשמר דבר.')
    }catch(e){setMessage(e instanceof Error?e.message:'הקריאה נכשלה')}finally{setBusy(false)}
  }
  async function submit(apply:boolean){
    setBusy(true);setMessage('')
    if(!apply){setPreview(null);setChecked(false)}
    try{
      const indexes=rows.map((r,i)=>active(r)?i:-1).filter(i=>i>=0)
      if(!indexes.length)throw new Error('יש לבחור לפחות עובד אחד')
      if(!apply&&unresolved.size){nextReview();throw new Error('יש להשלים את '+unresolved.size+' השורות המסומנות לפני בדיקה')}
      const data:ScheduleImportRow[]=apply?validatedData:indexes.map(i=>{
        const r=rows[i]
        if(!people.some(p=>p.name===r.memberId)||!r.missionId||!r.day||!r.start||!r.end)throw new Error('יש להשלים את כל השדות')
        const start=Date.parse(r.start),end=Date.parse(r.end),state=workState(start,end,Date.now())
        if(planned?!withinPlanWindow(activePlanWindow(date,Date.now()),start,end):!state)throw new Error(planned?'יש להזין שעות השייכות ליום התכנון':'יש להזין שעות תקינות של עבודה שכבר התחילה')
        const historical=!planned?historicalRanges[occurrenceKeyFor(r)]:undefined
        return {missionId:r.missionId,day:r.day,memberId:r.memberId,startAt:new Date(start).toISOString(),endAt:new Date(end).toISOString(),inProgress:!planned&&state==='in_progress',...(historical?{historicalOccurrence:{startAt:new Date(historical.start).toISOString(),endAt:new Date(historical.end).toISOString()}}:{})}
      })
      const result=await request<ScheduleImportResult>('/schedule/import',{method:'POST',body:JSON.stringify({rows:data,apply,confirmed:checked,allowEarlier,mode,planDay:planned?date:undefined,advisoryReason,acceptOverlap})})
      setResultIndices(indexes);setPreview(result)
      if(!apply){setValidatedData(data);setChecked(false)}
      else if(!result.saved)setChecked(false)
      if(result.saved){setMessage('השיבוצים נשמרו');onSaved(await getSchedule());onClose()}
      else setMessage(result.rows.some(r=>r.action==='error')?'יש לתקן שורות שגויות לפני שמירה':(planned?'הבדיקה הסתיימה. יש לאשר את שמירת התכנון הנעול.':'הבדיקה הסתיימה. יש לאשר שעות עבודה בפועל; בעבודה מתמשכת הסיום הוא תכנון בלבד.'))
    }catch(e){setMessage(e instanceof Error?e.message:'הייבוא נכשל')}finally{setBusy(false)}
  }
  return <div role="dialog" aria-modal="true" aria-label="ייבוא שיבוצים" dir="rtl" className="fixed inset-0 z-50 flex items-center justify-center bg-emerald-950/40 p-3">
    <div className="flex max-h-[92dvh] w-full max-w-7xl flex-col gap-3 overflow-hidden rounded-2xl bg-white p-4 shadow-xl">
      <div className="flex justify-between"><h2 className="text-xl font-bold">ייבוא שיבוצים</h2><button disabled={busy} onClick={onClose}>סגירה ×</button></div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      <p className="text-sm">אפשר לטעון צילום של טבלה או Excel. יש לבחור את התאריך הראשון בתמונה. הזיהוי מתבצע בדפדפן; התמונה אינה נשלחת לשרת.</p>
      <label>סוג ייבוא<select className={field} disabled={busy} value={mode} onChange={ev=>changeMode(ev.target.value as ImportMode)}><option value="history">תיעוד שיבוצים שבוצעו</option><option value="planned">קליטת שיבוץ מתוכנן ונעול</option></select></label>
      <label>תאריך השיבוץ <input className={field} type="date" max={planned?undefined:today} value={date} onChange={e=>{setDate(e.target.value);setMode(defaultImportMode(e.target.value,Date.now()));setPreview(null);setChecked(false)}} disabled={busy||rows.length>0}/></label>
      {!planned&&<label className="flex gap-2 text-sm"><input type="checkbox" checked={allowEarlier} disabled={busy} onChange={e=>{const enabled=e.target.checked;setAllowEarlier(enabled);setRows(old=>old.map(r=>{if(r.missionId&&choices(r.day,enabled).some(m=>m.id===r.missionId))return r;const matched=resolve(r,enabled);return {...r,missionId:matched.missionId,day:matched.day,roleLabel:matched.roleLabel}}));setApprovedCells([]);setPreview(null);setChecked(false)}}/> שימוש בתבניות הקיימות גם לתאריכים שלפני הגדרתן (יש לוודא שהן מתאימות לעבודה שבוצעה)</label>}
      <p className="text-xs text-stone-600">הטבלה היומית מתחילה ב־05:00 ומסתיימת ב־05:00 למחרת. {planned?'כל השיבוצים יישמרו כתכנון נעול, ללא אימות נוכחות, כולל משימות אחרי חצות. חריגות מכללי השיבוץ האוטומטי יוצגו כאזהרות; אפשר לאשר חפיפות במפורש לפני בדיקה; שגיאות קיבולת ונתונים לא תקינים דורשות תיקון.':'משימה שכבר החלה אך טרם הסתיימה תירשם עם התחלה בפועל וסיום מתוכנן; אין אישור עבודה עתידית.'}</p>
      <button className="self-start rounded-lg border border-emerald-700 p-2 text-emerald-800" disabled={busy||rows.length>0} onClick={loadDefined}>פתיחת טבלה מהמשימות המוגדרות לתאריך</button>
      <input className={field} type="file" accept="image/*,.xlsx,.xls,.csv" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void fileInput(f);e.target.value=''}}/>
      <details><summary>הדבקת טבלה / פורמט Excel</summary><p className="text-xs">עמודות: תאריך, שעת התחלה, שעת סיום, משימה, שם. התאריך הוא יום ההתחלה בפועל (YYYY-MM-DD); שעת סיום מוקדמת או זהה מציינת את היום הבא. הפורמט הקודם עם תאריכים ושעות מלאים עדיין נתמך.</p><textarea className={field} rows={3} value={paste} onChange={e=>setPaste(e.target.value)} disabled={busy}/><button className={btn} disabled={busy} onClick={()=>{try{parseTable(paste.split(/\r?\n/).map(r=>r.split('\t')))}catch(e){setMessage(String(e))}}}>קליטת טבלה</button></details>
      {message&&<p role="status" className="rounded-lg bg-emerald-50 p-2 text-sm">{message}</p>}
      {rows.length>0&&<div className="flex flex-wrap items-center gap-2">
        <button className={view==='grid'?btn:'rounded-xl border p-2'} onClick={()=>setView('grid')} disabled={busy}>טבלת משמרות</button>
        <button className={view==='list'?btn:'rounded-xl border p-2'} onClick={()=>setView('list')} disabled={busy}>רשימה / עריכת שעות</button>
        <span className="text-sm">{rows.filter(active).length} שיבוצים · {rows.filter(active).length-reviewIndices.size} מותאמים ראשונית · {reviewIndices.size} דורשים תיקון · {rows.filter(r=>r.excluded).length} לא לייבוא</span>
        {reviewIndices.size>0&&<button className="rounded-lg border border-amber-500 p-2 text-amber-900" disabled={busy} onClick={nextReview}>מעבר לתא שדורש תיקון</button>}
        <button className="mr-auto rounded-lg border p-2 text-red-700" disabled={busy} onClick={()=>{if(window.confirm('לנקות את הטבלה שלא נשמרה?')){setRows([]);setHistoricalRanges({});setApprovedCells([]);setSelectedCell(null);setPreview(null);setChecked(false)}}}>ניקוי טיוטה</button>
      </div>}
      {view==='grid'&&<ScheduleImportGrid rows={rows} selected={selectedCell} errors={reviewIndices} approved={new Set(approvedCells)} onSelect={key=>{if(!busy)setSelectedCell(key)}}/>}
      {view==='grid'&&selected&&<section ref={cellEditor} className="rounded-xl border border-emerald-300 bg-emerald-50 p-3">
        <div className="flex justify-between"><h3 className="font-bold">{selected.task||'תא ללא שם'}</h3><button disabled={busy} onClick={()=>setSelectedCell(null)}>סגירה ×</button></div>
        <p dir="ltr" className="text-right text-sm">{selected.start.replace('T',' ')} – {selected.end.replace('T',' ')}</p>
        {!planned&&selected.indices.some(i=>Date.parse(rows[i].start)>Date.now())&&<button type="button" className="mt-2 rounded-lg border border-emerald-700 bg-white p-2 text-emerald-800" disabled={busy} onClick={()=>changeMode('planned')}>קליטת כל הטיוטה כשיבוץ מתוכנן ונעול</button>}
        {!planned&&Date.parse(selected.end)>Date.now()&&<p className="text-sm text-amber-800">שעת סיום מתוכננת בלבד</p>}
        <label className="text-sm">שינוי משימה לכל התא (מחליף גם חלוקת תפקידים)
          <select className={field} disabled={busy} value="" onChange={e=>{if(e.target.value)cellMission(selected.indices,e.target.value)}}>
            <option value="">בחר משימה לכל השמות בתא</option>
            {choices(rows[selected.indices[0]].day).filter(m=>selected.indices.every(i=>choices(rows[i].day).some(x=>x.id===m.id))).map((m,i)=><option key={m.id+'-'+i} value={m.id}>{missionLabel(m)}</option>)}
          </select>
        </label>
        {selected.indices.map(i=><div key={i} className="mt-2 grid grid-cols-[1fr_1fr_auto] items-center gap-2">
          <div><span className="block text-xs text-stone-600">{rows[i].sourceText?'מקור: '+rows[i].sourceText:rows[i].person?'זוהה: '+rows[i].person:(choices(rows[i].day).find(m=>m.id===rows[i].missionId)?.minRank||'בחירת עובד')}</span>
            <input className={field} list="import-people" disabled={busy||rows[i].excluded} placeholder="הקלידו שם" value={rows[i].memberId} onChange={e=>change(i,{memberId:e.target.value})} onBlur={e=>resolveTypedName(i,e.target.value)}/>
            {canSaveAlias(rows[i])&&<button type="button" disabled={busy} className="mt-1 rounded border bg-white p-1 text-xs" onClick={()=>void saveAlias(i)}>שמירת הכינוי „{rows[i].person}”</button>}
            {suggestedNames(rows[i]).length>1&&<div className="flex flex-wrap gap-1">{suggestedNames(rows[i]).map(p=><button key={p.name} type="button" className="rounded border bg-white p-1 text-xs" onClick={()=>change(i,{memberId:p.name})} disabled={busy||rows[i].excluded}>{p.name}</button>)}</div>}</div>
          <div><span className="block text-xs text-stone-600">{rows[i].roleLabel||'משימה'}</span><select className={field} disabled={busy||rows[i].excluded} value={rows[i].missionId} onChange={e=>change(i,{missionId:e.target.value})}><option value="">בחר משימה</option>{choices(rows[i].day).map((m,j)=><option key={m.id+'-'+j} value={m.id}>{missionLabel(m)}</option>)}</select></div>
          <button disabled={busy} aria-label={rows[i].excluded?'החזרת שורה לייבוא':'לא לייבא שורה'} title={rows[i].excluded?'החזרה לייבוא':'לא לייבא'} onClick={()=>change(i,{excluded:!rows[i].excluded,...(rows[i].excluded&&rows[i].explicitRole==='driver'?{reviewNote:'יש לבחור תפקיד מתאים לנהיגה'}:{})})}>{rows[i].excluded?'↶':'×'}</button>
          {rows[i].excluded?<p className="col-span-3 rounded bg-stone-100 p-1 text-xs text-stone-600">לא לייבוא — אפשר להחזיר באמצעות החץ.</p>:<>
            <ImportRowTiming key={JSON.stringify([i,rows[i].day,rows[i].start,rows[i].end,rows[i].missionId])} row={rows[i]} range={rangeFor(rows[i])} planned={planned} busy={busy} onApply={interval=>changeTiming(i,interval)}/>
            {!planned&&historicalRanges[occurrenceKeyFor(rows[i])]&&<p className="col-span-3 text-xs text-emerald-800">שעות מופע היסטוריות אושרו בטיוטה בלבד. <button type="button" disabled={busy} className="underline" onClick={()=>clearHistoricalRange(rows[i])}>ביטול החריגה</button></p>}
            {canSetHistoricalRange(rows[i])&&<button type="button" disabled={busy} className="col-span-3 rounded border border-amber-600 bg-white p-2 text-sm" onClick={()=>setHistoricalRange(rows[i])}>השתמש בשעות ההיסטוריות שבטיוטה למופע זה בלבד</button>}
            {rowIssues[i].length>0&&<ul className="col-span-3 list-disc pr-5 text-xs text-red-800">{rowIssues[i].map(reason=><li key={reason}>{reason}</li>)}</ul>}
            {canCreateOneOff(rows[i])&&<div className="col-span-3">{oneOffForm(i)}</div>}
            {rows[i].reviewNote&&<button className="col-span-3 rounded border border-amber-500 bg-white p-1 text-xs" disabled={busy} onClick={()=>change(i,{reviewNote:undefined})}>בדקתי את הטקסט והשעות בשורה זו</button>}
            {preview?.rows[resultIndices.indexOf(i)]?.warning&&<p className="col-span-3 text-xs text-amber-900">אזהרה: {preview.rows[resultIndices.indexOf(i)].warning}</p>}
            {preview?.rows[resultIndices.indexOf(i)]?.message&&<p className="col-span-3 text-xs">{preview.rows[resultIndices.indexOf(i)].message}</p>}
          </>}
        </div>)}
        <button className="mt-2 rounded-lg border bg-white p-2" disabled={busy||rows.length>=400} onClick={()=>addToCell(selected.indices)}>＋ הוספת עובד לתא</button>
        <button className="mr-2 mt-2 rounded-lg border bg-white p-2" disabled={busy} onClick={()=>setView('list')}>עריכת יום המשימה ברשימה</button>
        {selected.indices.some(i=>reviewIndices.has(i))&&<p className="mt-2 text-sm text-red-800">האישור חסום בגלל השורות המסומנות למעלה. תקנו את הסיבה או סמנו שורה שאינה מיועדת לייבוא.</p>}
        <button className="mr-2 mt-2 rounded-lg bg-emerald-700 p-2 text-white disabled:opacity-40" disabled={busy||!selected.indices.some(i=>active(rows[i])||rows[i].excluded)||selected.indices.some(i=>reviewIndices.has(i))} onClick={()=>{setApprovedCells(old=>[...new Set([...old,selected.key])]);setSelectedCell(null)}}>אישור התא בטיוטה</button>
      </section>}
      {view==='list'&&
<div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead><tr>{['מקור','משימה','יום המשימה','משתמש','התחלה','סיום','בדיקה',''].map((x,i)=><th key={i}>{x}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i} className="border-t border-emerald-100">
      <td className="max-w-36 break-words">{r.task}<br/>{r.roleLabel&&r.roleLabel!==r.task&&<span className="text-xs">{r.roleLabel}<br/></span>}{r.sourceText||r.person}</td>
      <td><select className={field} disabled={busy} value={r.missionId} onChange={e=>change(i,{missionId:e.target.value})}><option value="">בחר משימה</option>{choices(r.day).map(m=><option key={m.id} value={m.id}>{missionLabel(m)}</option>)}</select></td>
      <td><input className={field} type="date" max={today} disabled={busy} value={r.day} onChange={e=>change(i,{day:e.target.value,missionId:''})}/></td>
      <td><input className={field} list="import-people" disabled={busy} placeholder="חיפוש שם" value={r.memberId} onChange={e=>change(i,{memberId:e.target.value})} onBlur={e=>resolveTypedName(i,e.target.value)}/>{canSaveAlias(r)&&<button type="button" disabled={busy} className="mt-1 rounded border p-1 text-xs" onClick={()=>void saveAlias(i)}>שמירת כינוי</button>}</td>
      <td><DateTime24Input disabled={busy} value={r.start} onChange={v=>change(i,{start:v})}/></td>
      <td><DateTime24Input disabled={busy} value={r.end} onChange={v=>change(i,{end:v})}/></td>
      <td className={reviewIndices.has(i)?'text-red-700':'text-emerald-800'}>{r.excluded?'לא לייבוא':preview?.rows[resultIndices.indexOf(i)]?.message??(unresolved.has(i)?rowIssues[i].join(' · '):active(r)?'מותאם':'')}{canCreateOneOff(r)&&oneOffForm(i)}{!r.excluded&&r.reviewNote&&<button className="block rounded border p-1 text-xs" disabled={busy} onClick={()=>change(i,{reviewNote:undefined})}>בדקתי את השורה</button>}</td><td><button disabled={busy} aria-label={r.excluded?'החזרה לייבוא':'לא לייבא שורה'} onClick={()=>change(i,{excluded:!r.excluded,...(r.excluded&&r.explicitRole==='driver'?{reviewNote:'יש לבחור תפקיד מתאים לנהיגה'}:{})})}>{r.excluded?'↶':'×'}</button></td>
      </tr>)}</tbody></table></div>}
      <datalist id="import-people">{people.map(p=><option key={p.name} value={p.name} label={(p.aliases??[]).join(", ")}/>)}</datalist>
      <button className="self-start rounded-lg border p-2" disabled={busy||rows.length>=400} onClick={()=>{setRows(old=>[...old,{task:'',person:'',start:date+'T08:00',end:date+'T12:00',day:date,missionId:'',memberId:''}]);setPreview(null);setChecked(false);setView('list')}}>+ שורה</button>
      {preview&&<div className="rounded-lg bg-emerald-50 p-2 text-sm">
        {!!preview.rows.some(r=>r.warning)&&<div className="rounded border border-amber-400 bg-amber-50 p-2 text-amber-900"><p className="font-semibold">אזהרות ייבוא — יש לסקור לפני שמירה</p><ul className="list-disc pr-5">{preview.rows.filter(r=>r.warning).map(r=><li key={r.index}>{rows[resultIndices[r.index]]?.memberId} · {rows[resultIndices[r.index]]?.roleLabel||rows[resultIndices[r.index]]?.task}: {r.warning}</li>)}</ul></div>}
        <p>חדש: {preview.rows.filter(r=>r.action==='create').length} · {planned?'נעילת קיים':'אימות קיים'}: {preview.rows.filter(r=>r.action==='confirm').length} · {planned?'כבר נעול':'כבר מתועד'}: {preview.rows.filter(r=>r.action==='duplicate').length} · שגיאות: {preview.rows.filter(r=>r.action==='error').length}</p>
        {validatedData.some(r=>r.inProgress)&&<p>מתוכם {validatedData.filter(r=>r.inProgress).length} בעיצומם — שעת הסיום אינה מסומנת כעבודה שבוצעה.</p>}
      </div>}
      </div>
      <div className="shrink-0 flex flex-col gap-2 border-t border-emerald-200 bg-white pt-2">
      <label className="flex gap-2 text-sm text-amber-900"><input type="checkbox" checked={acceptOverlap} disabled={busy} onChange={e=>{setAcceptOverlap(e.target.checked);setPreview(null);setChecked(false)}}/> אישור חריג: ייבוא שיבוצים חופפים כפי שנקבעו מחוץ למערכת (החפיפות יתועדו כאזהרות)</label>
      {(planned||acceptOverlap)&&<label className="text-xs">הערה לתיעוד חריגה (לא חובה)<input className={field} disabled={busy} value={advisoryReason} maxLength={500} onChange={ev=>{setAdvisoryReason(ev.target.value);setPreview(null);setChecked(false)}}/></label>}
      <label className="flex gap-2 text-xs"><input type="checkbox" disabled={busy||!preview||reviewIndices.size>0||preview.rows.some(r=>r.action==='error')} checked={checked} onChange={e=>setChecked(e.target.checked)}/> {planned?'אישרתי שזהו שיבוץ שהוכן מראש, סקרתי את האזהרות, ויש לשמור אותו נעול ללא אימות עבודה בפועל.':'אישרתי את השעות שבוצעו בפועל. בשיבוצים בעיצומם אישרתי את ההתחלה בלבד ואת שעת הסיום המתוכננת.'}</label>
      <div className="flex gap-2"><button className={btn} disabled={busy||!rows.some(active)} onClick={()=>void submit(false)}>בדיקת ייבוא</button><button className={btn} disabled={busy||!checked||!preview||reviewIndices.size>0||preview.rows.some(r=>r.action==='error')} onClick={()=>void submit(true)}>אישור ושמירת כל השיבוצים</button></div>
      </div>
    </div></div>
}




