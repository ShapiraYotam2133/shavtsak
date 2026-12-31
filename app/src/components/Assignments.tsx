import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { faCalendarPlus, faCalendarXmark, faCheck, faChevronLeft, faChevronRight, faDownload, faFileExport, faFileImport, faPen, faPlus, faTrash, faUsers } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

import { listJobs } from '../../services/jobService.tsx'
import { changeAssignment, createAssignment, deleteAssignment, deleteSchedule, getSchedule, listBlockedAssignments, retimeAssignment, runSchedule, getAvailableMembers, type AvailableMember } from '../../services/scheduleService.tsx'
import { listUsers } from '../../services/userService.tsx'
import { PLANNING_START_HOUR } from '@shared/planningWindow.ts'
import { attendanceSpan } from '@shared/attendance.ts'
import { exportAssignmentsExcel } from '@shared/excelFuncs.ts'
import { TwoDayAnalysisPanel,type AnalysisSource } from './TwoDayAnalysisPanel.tsx'
import { scheduledDays, WEEKDAY_LABELS, type DirectoryUser, type MissionRecord, type MissionOccurrenceRecord, type ScheduleData, type ScheduleRunReport, type RestCategorySummary, type Weekday, type ScheduleSlot } from '@shared/systemTypes.tsx'
import { useBarActions, type BarAction } from './ActionBar.tsx'
import { Loader } from './Loader.tsx'
import { PopupComponent } from './PopupComponent.tsx'
import { TimeSwipe } from './TimeSwipe.tsx'
import { LiveAssignmentEditor } from './LiveAssignmentEditor.tsx'
import { DailyOneOffEditor } from './DailyOneOffEditor.tsx'
import { ScheduleImportEditor } from './ScheduleImportEditor.tsx'
import { SearchBar } from './SearchBar.tsx'

const WINDOW_DAYS = 1
const START_MINUTES = PLANNING_START_HOUR * 60
const DAY_MINUTES = 24 * 60
const WINDOW_MINUTES = WINDOW_DAYS * DAY_MINUTES
const LANE_HEIGHT = 56
const LANE_GAP = 14
const BAR_GAP = 6

type ExportPhase = 'idle' | 'downloading' | 'done'

function dateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function startOfToday(): Date {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

function hebrewDate(day: string): string {
  const [year, month, date] = day.split('-').map(Number)
  if (!year || !month || !date) return day
  return new Date(year, month - 1, date).toLocaleDateString('he-IL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
}

function shiftDate(day: string, amount: number): string {
  const [year, month, date] = day.split('-').map(Number)
  if (!year || !month || !date) return day
  return dateKey(new Date(year, month - 1, date + amount))
}

function dayDistance(day: string, start: string): number {
  const [year, month, date] = day.split('-').map(Number)
  const [startYear, startMonth, startDate] = start.split('-').map(Number)
  if (!year || !month || !date || !startYear || !startMonth || !startDate) return 0
  const from = Date.UTC(startYear, startMonth - 1, startDate)
  const to = Date.UTC(year, month - 1, date)
  return Math.round((to - from) / 86_400_000)
}

function clockMinutes(hour: string): number {
  const [h, m] = hour.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0
  return h * 60 + m
}

function shortDate(day: string): string {
  const [, month, date] = day.split('-')
  if (!month || !date) return day
  return `${Number(date)}.${Number(month)}`
}

function dayLabel(day: string, today: string): string {
  const distance = dayDistance(day, today)
  if (distance === 0) return 'היום'
  if (distance === 1) return 'מחר'
  if (distance === -1) return 'אתמול'
  if (distance === 2) return 'מחרתיים'
  return shortDate(day)
}

function barKeyFor(mission: MissionRecord, day: string): string {
  if(mission.plannedStartAt || mission.startDate === mission.endDate) return `${mission.id}-${mission.startDate}`
  if (scheduledDays(mission).includes(day)) return `${mission.id}-${day}`
  return `${mission.id}-${shiftDate(day, -1)}`
}

type MissionBar = {
  key: string
  mission: MissionRecord
  day: string
  start: number
  end: number
  lane: number
}

function barHours(mission: MissionRecord): { startHour:string,endHour:string }[] {
  return [{startHour:mission.startHour,endHour:mission.endHour}]
}

function clockLabel(mission: MissionRecord, assigned: ScheduleSlot[]): string {
  const filled = assigned.filter((slot) => slot.memberId || slot.memberName)
  if (filled.length === 0) return `${mission.startHour}–${mission.endHour}`
  const label = `${filled[0].startHour}–${filled[0].endHour}`
  if (filled.every((slot) => `${slot.startHour}–${slot.endHour}` === label)) return label
  return `${mission.startHour}–${mission.endHour}`
}

function missionBars(missions: MissionRecord[], windowStart: string): MissionBar[] {
  const raw: Omit<MissionBar, 'lane'>[] = []
  for (const mission of missions) {
    for (const day of scheduledDays(mission)) {
      const offset = dayDistance(day, windowStart)
      if(mission.plannedStartAt&&mission.plannedEndAt){
        const a=new Date(mission.plannedStartAt),b=new Date(mission.plannedEndAt)
        const start=Math.max(0,dayDistance(dateKey(a),windowStart)*DAY_MINUTES+a.getHours()*60+a.getMinutes()-START_MINUTES)
        const end=Math.min(WINDOW_MINUTES,dayDistance(dateKey(b),windowStart)*DAY_MINUTES+b.getHours()*60+b.getMinutes()-START_MINUTES)
        if(end>start)raw.push({key:barKeyFor(mission,day),mission,day,start,end})
        continue
      }
      if (offset < -1 || offset > WINDOW_DAYS) continue
      for (const hours of barHours(mission)) {
        const startClock = clockMinutes(hours.startHour)
        const endClock = clockMinutes(hours.endHour)
        if (offset === -1 && endClock > startClock) continue
        let start = offset * DAY_MINUTES + startClock - START_MINUTES
        let end = offset * DAY_MINUTES + endClock - START_MINUTES
        if (end <= start) end += DAY_MINUTES
        start = Math.max(0, start)
        end = Math.min(WINDOW_MINUTES, end)
        if (end <= start) continue
        raw.push({ key: `${mission.id}-${day}`, mission, day, start, end })
      }
    }
  }
  raw.sort((left, right) => left.start - right.start || left.end - right.end || left.mission.name.localeCompare(right.mission.name, 'he'))
  const laneEnds: number[] = []
  return raw.map((bar) => {
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= bar.start)
    if (lane < 0) {
      lane = laneEnds.length
      laneEnds.push(bar.end)
    } else {
      laneEnds[lane] = bar.end
    }
    return { ...bar, lane }
  })
}

function missionsOnDay(day: string, missions: MissionRecord[]): MissionRecord[] {
  return missionBars(missions, day).map(bar => bar.mission)
}

function missionByBarKey(missions: MissionRecord[], key: string | null): { mission: MissionRecord, day: string } | null {
  if (!key) return null
  for (const mission of missions) {
    for (const day of scheduledDays(mission)) {
      if (`${mission.id}-${day}` === key) return { mission, day }
    }
  }
  return null
}

function barFrame(bar: MissionBar): { left: string, width: string, top: number, height: number } {
  return {
    left: `calc(${(bar.start / WINDOW_MINUTES) * 100}% + ${BAR_GAP}px)`,
    width: `max(4px, calc(${((bar.end - bar.start) / WINDOW_MINUTES) * 100}% - ${BAR_GAP * 2}px))`,
    top: bar.lane * LANE_HEIGHT + 14,
    height: LANE_HEIGHT - LANE_GAP,
  }
}

function slotKey(slot: ScheduleSlot): string {
  return slot.id || `${slot.jobId ?? slot.jobName}-${slot.day}-${slot.startHour}-${slot.memberId ?? slot.memberName ?? ''}`
}

function missionSlots(mission: MissionRecord, day: string, slots: ScheduleSlot[]): ScheduleSlot[] {
  const startDay = (mission.plannedStartAt || mission.startDate === mission.endDate) ? mission.startDate : scheduledDays(mission).includes(day) ? day : shiftDate(day, -1)
  return slots.filter((slot) => slot.day === startDay && (slot.jobId === mission.id || (!slot.jobId && slot.jobName === mission.name)))
}

function hasAssignment(assigned: ScheduleSlot[]): boolean {
  return assigned.some((slot) => Boolean(slot.memberId || slot.memberName))
}

function missionTone(filled: boolean, selected: boolean): string {
  if (filled) return selected ? 'bg-emerald-600 text-white' : 'bg-emerald-200 text-emerald-900'
  return selected ? 'bg-red-600 text-white' : 'bg-red-200 text-red-900'
}

function missionStartDay(mission: MissionRecord, day: string): string {
  return (mission.plannedStartAt || mission.startDate === mission.endDate) ? mission.startDate : scheduledDays(mission).includes(day) ? day : shiftDate(day, -1)
}

function choiceClass(selected: boolean): string {
  return `shrink-0 rounded-2xl border px-3 py-2 text-start text-sm ${selected ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-emerald-200 text-emerald-950'}`
}

function memberClass(selected: boolean, blocked: boolean, grey: boolean): string {
  if (blocked) return 'shrink-0 rounded-2xl border border-red-300 bg-red-200 px-3 py-2 text-start text-sm text-red-950'
  if (grey) return 'shrink-0 rounded-2xl border border-stone-200 bg-stone-200 px-3 py-2 text-start text-sm text-stone-500'
  return `shrink-0 rounded-2xl border px-3 py-2 text-start text-sm ${selected ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-emerald-200 text-emerald-950'}`
}

function assignedNames(assigned: ScheduleSlot[]): string[] {
  return assigned.map((slot) => slot.memberId || slot.memberName || '').filter((name) => name.length > 0)
}

function localMidnight(day: string): number | null {
  const [year, month, date] = day.split('-').map(Number)
  if (!year || !month || !date) return null
  return new Date(year, month - 1, date).getTime()
}

function presenceSpans(person: DirectoryUser): { start: number, end: number }[] {
  if (!person.statusTimestamp) return []
  const stamp = new Date(person.statusTimestamp)
  if (Number.isNaN(stamp.getTime())) return []
  const first = dateKey(stamp)
  const days = [
    { day: first, status: person.status, hour: person.statusHours },
    { day: shiftDate(first, 1), status: person.statusTomorrow, hour: person.statusTomorrowHours },
    { day: shiftDate(first, 2), status: person.statusDayAfter, hour: person.statusDayAfterHours },
  ]
  return days.flatMap(item => {
    const span = attendanceSpan(item.day, item.status, item.hour)
    return span ? [span] : []
  })
}

function missionSpan(mission: MissionRecord, day: string): { start: number, end: number } | null {
  const startDay = localMidnight(day)
  if (startDay === null) return null
  const start = startDay + clockMinutes(mission.startHour) * 60_000
  let end = startDay + clockMinutes(mission.endHour) * 60_000
  if (end <= start) end += DAY_MINUTES * 60_000
  return { start, end }
}

function coversSpan(spans: { start: number, end: number }[], range: { start: number, end: number }): boolean {
  let cursor = range.start
  const intervals = [...spans].sort((left, right) => left.start - right.start)
  for (const interval of intervals) {
    if (interval.end <= cursor) continue
    if (interval.start > cursor) return false
    cursor = interval.end
    if (cursor >= range.end) return true
  }
  return cursor >= range.end
}

function blockedByPresence(person: DirectoryUser, mission: MissionRecord | undefined, day: string): boolean {
  if (!mission) return false
  const range = missionSpan(mission, day)
  if (!range) return true
  return !coversSpan(presenceSpans(person), range)
}

function ChoiceList({ label, children, tall = false }: { label: string, children: ReactNode, tall?: boolean }) {
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <p className="m-0 text-sm font-medium text-emerald-900">{label}</p>
      <div className={`flex ${tall ? 'max-h-[min(18rem,36dvh)]' : 'max-h-[min(11rem,22dvh)]'} flex-col gap-1 overflow-y-auto overscroll-contain`}>
        {children}
      </div>
    </div>
  )
}

function MemberChoices({
  people,
  blockedNames,
  picked,
  limit,
  needed,
  onToggle,
}: {
  people: DirectoryUser[]
  blockedNames: string[]
  picked: string[]
  limit: number
  needed: number | null
  onToggle: (name: string) => void
}) {
  const [query, setQuery] = useState('')
  const terms = query.trim().toLocaleLowerCase('he').split(/\s+/).filter(Boolean)
  const shown = people.filter((person) => terms.every((term) => person.name.toLocaleLowerCase('he').includes(term)))
  const full = needed !== null && picked.length >= limit
  return (
    <div className="flex min-h-0 flex-col gap-2">
      {needed !== null && <p className="m-0 text-sm font-medium text-emerald-900">נדרשים {needed} · נבחרו {picked.length}</p>}
      <SearchBar value={query} onChange={setQuery} placeholder="חיפוש לפי שם" />
      <ChoiceList label="משתמש" tall>
        {people.length === 0 ? (
          <p className="m-0 text-sm text-emerald-800">אין משתמשים</p>
        ) : shown.length === 0 ? (
          <p className="m-0 text-sm text-emerald-800">לא נמצאו משתמשים מתאימים</p>
        ) : shown.map((person) => {
          const selected = picked.includes(person.name)
          const blocked = blockedNames.includes(person.name) && !selected
          const grey = !blocked && !selected && full
          return (
            <button
              key={person.name}
              type="button"
              aria-pressed={selected}
              aria-disabled={blocked || grey}
              disabled={blocked}
              onClick={() => {
                if (blocked || grey) return
                onToggle(person.name)
              }}
              className={memberClass(selected, blocked, grey)}
            >
              {person.name}
            </button>
          )
        })}
      </ChoiceList>
    </div>
  )
}

function RestMetricCard({metric}:{metric:RestCategorySummary}) {
  if(metric.requiredBefore===0&&metric.requiredAfter===0)return <div className="rounded-xl border border-emerald-200 p-3"><p className="mb-1 font-semibold">{metric.label} · {metric.durationHours.toFixed(1)} שעות</p><p className="text-emerald-800 font-medium">נספרת כמנוחה לצורך שיבוץ</p><p className="text-xs text-stone-600">{metric.assignments} שיבוצים · אין דרישת מנוחה לפני או אחרי. הזמן עדיין תפוס ונכלל בחישוב שעות העבודה והצדק.</p></div>
  const hours=(value:number|null|undefined)=>value==null?'לא ידוע':value.toFixed(1)+' שעות'
  const minimum=(met:number|null|undefined,samples:number,required:number|null|undefined)=>
    required==null?'לא הוגדרה דרישה': samples===0?'אין מדידות זמינות':`${met??0}/${samples} עומדים במינימום`
  return (
    <div className="rounded-xl border border-emerald-200 p-3">
      <p className="mb-1 font-semibold">{metric.label} · {metric.durationHours.toFixed(1)} שעות</p>
      <p className="text-lg font-semibold">יחס מנוחה: {metric.ratio===null?'לא ידוע':metric.ratio.toFixed(2)+'×'}</p>
      <p className="text-xs text-stone-600">{metric.bothSamples}/{metric.assignments} משמרות עם נתון מלא לפני ואחרי</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-emerald-50 p-2">
          <p className="font-medium">לפני</p>
          <p>ממוצע: {hours(metric.averageBefore)}</p>
          <p>נמוך ביותר: {hours(metric.minBefore)}</p>
          <p className="text-xs">נדרש: {hours(metric.requiredBefore)}</p>
          <p className="text-xs">{minimum(metric.beforeMeetingMinimum,metric.beforeSamples,metric.requiredBefore)}</p>
        </div>
        <div className="rounded-lg bg-emerald-50 p-2">
          <p className="font-medium">אחרי</p>
          <p>ממוצע: {hours(metric.averageAfter)}</p>
          <p>נמוך ביותר: {hours(metric.minAfter)}</p>
          <p className="text-xs">נדרש: {hours(metric.requiredAfter)}</p>
          <p className="text-xs">{minimum(metric.afterMeetingMinimum,metric.afterSamples,metric.requiredAfter)}</p>
        </div>
      </div>
    </div>
  )
}

export function Assignments() {
  const [slots, setSlots] = useState<ScheduleSlot[] | null>(null)
  const [people, setPeople] = useState<DirectoryUser[]>([])
  const [blockedNames, setBlockedNames] = useState<string[]>([])
  const [templates, setJobs] = useState<MissionRecord[]>([])
  const [occurrences,setOccurrences]=useState<MissionOccurrenceRecord[]>([])
  const [now, setNow] = useState(() => new Date())
  const [windowOffset, setWindowOffset] = useState(1)
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null)
  const [editor, setEditor] = useState<'insert' | 'change' | 'delete' | 'available' | 'live' | 'liveSelect' | 'import' | 'oneOff' | null>(null)
  const [liveAction,setLiveAction]=useState<'add'|'replace'|'cancel'>('add')
  const [pickedJob, setPickedJob] = useState('')
  const [pickedUsers, setPickedUsers] = useState<string[]>([])
  const [startHour, setStartHour] = useState('08:00')
  const [endHour, setEndHour] = useState('16:00')
  const [availableMembers, setAvailableMembers] = useState<AvailableMember[]>([])
  const [exportPhase, setExportPhase] = useState<ExportPhase>('idle')
  const [deleteStep, setDeleteStep] = useState<0 | 1>(0)
  const [pending, setPending] = useState(false)
  const [analysisReport,setAnalysisReport]=useState<AnalysisSource|null>(null)
  const [analysisBusy,setAnalysisBusy]=useState(false)
  const [runReport, setRunReport] = useState<ScheduleRunReport | null>(null)
  const [reportPreview, setReportPreview] = useState(false)
  const [notice, setNotice] = useState<{ text: string, tone: 'ok' | 'error' } | null>(null)
  const exportLock = useRef(false)
  const exportTimer = useRef<number | null>(null)
  const today = startOfToday()
  const todayKey = dateKey(today)
  const windowStart = shiftDate(todayKey, windowOffset)
  const selectedDay = windowStart
  const windowDays = [windowStart]
  const jobs=useMemo(()=>{
    const keys=new Set(occurrences.map(o=>o.missionId+'|'+o.day));
    const untouched=templates.flatMap(m=>scheduledDays(m,undefined,shiftDate(windowStart,1)>shiftDate(todayKey,7)?shiftDate(windowStart,1):shiftDate(todayKey,7)).filter(day=>!keys.has(m.id+'|'+day)).map(day=>({...m,startDate:day,endDate:day,weekdays:[new Date(day+'T12:00:00').getDay() as Weekday]})));
    return [...untouched,...occurrences.filter(o=>!o.cancelled).map(o=>({...o,id:o.missionId,jobId:o.fairnessJobId,startDate:o.day,endDate:o.day,weekdays:[new Date(o.day+'T12:00:00').getDay() as Weekday]}))];
  },[templates,occurrences,windowStart,todayKey])
  const bars = missionBars(jobs, windowStart)
  const laneCount = bars.reduce((count, bar) => Math.max(count, bar.lane + 1), 0)
  const nowMinutes = dayDistance(dateKey(now), windowStart) * DAY_MINUTES + now.getHours() * 60 + now.getMinutes() - START_MINUTES
  const nowInWindow = nowMinutes >= 0 && nowMinutes <= WINDOW_MINUTES

  useEffect(() => {
    let active = true
    void getSchedule().then((schedule) => {
      if (!active) return
      setSlots((schedule?.slots ?? []).filter(slot=>!slot.cancelled))
      setOccurrences(schedule?.occurrences ?? [])
    }).catch(() => {
      if (!active) return
      setSlots([])
      setNotice({ text: 'טעינת השיבוץ נכשלה', tone: 'error' })
    })
    void Promise.all([listUsers(), listJobs()]).then(([directory, catalog]) => {
      if (!active) return
      setPeople(directory.users)
      setJobs(catalog)
    }).catch(() => {
      if (active) setNotice({ text: 'טעינת המשימות או המשתמשים נכשלה', tone: 'error' })
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => () => {
    if (exportTimer.current !== null) window.clearTimeout(exportTimer.current)
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const selectedMission = missionByBarKey(jobs, expandedKey)
  const missionAssignments = selectedMission ? missionSlots(selectedMission.mission, selectedMission.day, slots ?? []) : []
  const chosen = missionAssignments.find((slot) => slotKey(slot) === selectedSlot)
    ?? (missionAssignments.length === 1 ? missionAssignments[0] : null)
  const dayMissions = missionsOnDay(selectedDay, jobs)
  const roster = [...people].sort((left, right) => left.name.localeCompare(right.name, 'he'))
  const pickedMission = dayMissions.find((item) => barKeyFor(item, selectedDay) === pickedJob) ?? null
  const insertAssigned = pickedMission ? assignedNames(missionSlots(pickedMission, selectedDay, slots ?? [])).length : 0
  const insertLimit = pickedMission ? Math.max(0, pickedMission.maxMembers - insertAssigned) : 0
  const changeLimit = selectedMission ? Math.max(0, selectedMission.mission.maxMembers) : 0
  const togglePicked = (name: string, limit: number) => {
    setPickedUsers((current) => {
      if (current.includes(name)) return current.filter((item) => item !== name)
      if (current.length >= limit) return current
      return [...current, name]
    })
  }
  useEffect(() => {
    let active = true
    const load = async () => {
      if (editor === 'insert') {
        const mission = missionsOnDay(selectedDay, jobs).find((item) => barKeyFor(item, selectedDay) === pickedJob)
        if (!mission) {
          setBlockedNames([])
          return
        }
        try {
          const result = await listBlockedAssignments({ jobId: mission.id, day: missionStartDay(mission, selectedDay) })
          if (active) setBlockedNames(result.blocked)
        } catch {
          if (active) setBlockedNames(people.filter((person) => blockedByPresence(person, mission, missionStartDay(mission, selectedDay))).map((person) => person.name))
        }
        return
      }
      if (editor === 'change' && selectedMission) {
        const mission = selectedMission.mission
        const day = missionStartDay(mission, selectedMission.day)
        try {
          const result = await listBlockedAssignments({ jobId: mission.id, day, roster: true })
          if (active) setBlockedNames(result.blocked)
        } catch {
          if (active) setBlockedNames(people.filter((person) => blockedByPresence(person, mission, day)).map((person) => person.name))
        }
        return
      }
      setBlockedNames([])
    }
    void load()
    return () => {
      active = false
    }
  }, [editor, pickedJob, selectedDay, jobs, people, slots, selectedMission?.mission.id, selectedMission?.day])
  const openDay = () => {
    setExpandedKey(null)
  }
  const openMission = (mission: MissionRecord, day: string) => {
    const key = barKeyFor(mission, day)
    setExpandedKey((current) => current === key ? null : key)
  }
  const shiftWindow = (amount: number) => {
    const next = windowOffset + amount
    setWindowOffset(next)
    openDay()
  }
  const chooseSlot = (key: string) => {
    const next = selectedSlot === key ? null : key
    setSelectedSlot(next)
  }
  const applySchedule = (schedule: ScheduleData | null) => {
    const next = (schedule?.slots ?? []).filter(slot=>!slot.cancelled)
    setOccurrences(schedule?.occurrences ?? [])
    setSlots(next)
    setSelectedSlot(null)
    setAvailableMembers([])
    setEditor(null)
    return next
  }
  const reload = async () => applySchedule(await getSchedule())
  const closeEditor = () => {
    if (pending) return
    setEditor(null)
    setAvailableMembers([])
    setNotice(null)
  }

  const openAvailable = async () => {
    if (pending) return
    setDeleteStep(0)
    setNotice(null)
    setPending(true)
    try {
      const members = await getAvailableMembers()
      setAvailableMembers(members)
      setEditor('available')
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'טעינת הפנויים נכשלה', tone: 'error' })
    } finally {
      setPending(false)
    }
  }

  const saveInsert = async () => {
    const mission = dayMissions.find((item) => barKeyFor(item, selectedDay) === pickedJob)
    if (pending || !mission || pickedUsers.length < 1) return
    const assigned = assignedNames(missionSlots(mission, selectedDay, slots ?? [])).length
    if (assigned + pickedUsers.length > mission.maxMembers) return
    setPending(true)
    setNotice(null)
    try {
      const day = missionStartDay(mission, selectedDay)
      let schedule = await getSchedule()
      for (const memberId of pickedUsers) {
        schedule = await createAssignment(mission.id, day, memberId)
      }
      applySchedule(schedule)
      setNotice({ text: 'השיבוץ נוסף', tone: 'ok' })
    } catch (error) {
      try {
        setSlots((await getSchedule())?.slots ?? [])
      } catch {
        // The last schedule stays on screen when the reload fails.
      }
      setNotice({ text: error instanceof Error ? error.message : 'הוספת השיבוץ נכשלה', tone: 'error' })
    } finally {
      setPending(false)
    }
  }

  const saveChange = async () => {
    if (pending || !selectedMission) return
    setPending(true)
    setNotice(null)
    try {
      const mission = selectedMission.mission
      const day = missionStartDay(mission, selectedMission.day)
      const assigned = missionSlots(mission, selectedMission.day, slots ?? []).filter((slot) => slot.id && (slot.memberId || slot.memberName))
      const selected = new Set(pickedUsers)
      const staying = new Set(assigned.filter((slot) => selected.has(slot.memberId || slot.memberName || '')).map((slot) => slot.memberId || slot.memberName || ''))
      const leaving = assigned.filter((slot) => !selected.has(slot.memberId || slot.memberName || ''))
      const arriving = pickedUsers.filter((name) => !staying.has(name))
      const replacements = Math.min(leaving.length, arriving.length)
      let schedule = await getSchedule()
      const hoursChanged = Boolean(chosen?.id && (startHour !== chosen.startHour || endHour !== chosen.endHour))
      const retimeId = chosen?.id ?? null
      for (let index = 0; index < replacements; index += 1) {
        const slot = leaving[index]
        const memberId = arriving[index]
        if (!slot?.id || !memberId) continue
        schedule = await changeAssignment(slot.id, memberId)
      }
      for (const slot of leaving.slice(replacements)) {
        if (!slot.id) continue
        schedule = await deleteAssignment(slot.id)
      }
      for (const memberId of arriving.slice(replacements)) {
        schedule = await createAssignment(mission.id, day, memberId)
      }
      const removed = leaving.slice(replacements).some((slot) => slot.id === retimeId)
      if (hoursChanged && retimeId && !removed) schedule = await retimeAssignment(retimeId, startHour, endHour)
      applySchedule(schedule)
      setNotice({ text: 'השיבוץ עודכן', tone: 'ok' })
    } catch (error) {
      try {
        setSlots((await getSchedule())?.slots ?? [])
      } catch {
        // The last schedule stays on screen when the reload fails.
      }
      setNotice({ text: error instanceof Error ? error.message : 'שינוי השיבוץ נכשל', tone: 'error' })
    } finally {
      setPending(false)
    }
  }

  const confirmDelete = async () => {
    if (pending || !chosen?.id) return
    setPending(true)
    setNotice(null)
    try {
      applySchedule(await deleteAssignment(chosen.id))
      setNotice({ text: 'השיבוץ נמחק', tone: 'ok' })
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'מחיקת השיבוץ נכשלה', tone: 'error' })
    } finally {
      setPending(false)
    }
  }

  const createSchedule = async (preview = false) => {
    if (pending) return
    setPending(true)
    setNotice(null)
    try {
      const result = await runSchedule(preview, windowStart)
      setReportPreview(preview)
      setRunReport(result.report ?? null)
      if (preview) {
        setNotice({text: 'הבדיקה הסתיימה ללא שמירה', tone: 'ok'})
        return
      }
      await reload()
      if (result.day) {
        const distance = dayDistance(result.day, todayKey)
        setWindowOffset((current) => {
          if (distance < current) return distance
          if (distance > current + WINDOW_DAYS - 1) return distance - (WINDOW_DAYS - 1)
          return current
        })
        openDay()
      }
      setNotice({
        text: result.assignmentCount > 0
          ? `נוצרו ${result.assignmentCount} שיבוצים`
          : 'לא נוצרו שיבוצים חדשים',
        tone: 'ok',
      })
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'יצירת השיבוץ נכשלה', tone: 'error' })
    } finally {
      setPending(false)
    }
  }

  const clearSchedule = async () => {
    if (pending) return
    setPending(true)
    setNotice(null)
    try {
      applySchedule(await deleteSchedule())
      setDeleteStep(0)
      setNotice({ text: 'השיבוצים של מחר ויומיים אחריו נמחקו', tone: 'ok' })
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'מחיקת השיבוץ נכשלה', tone: 'error' })
    } finally {
      setPending(false)
    }
  }

  const startExport = () => {
    if (exportLock.current || pending) return
    exportLock.current = true
    const exportDay=selectedDay
    setNotice(null)
    setDeleteStep(0)
    setExportPhase('downloading')
    void (async () => {
      try {
        const schedule = await getSchedule()
        const count=exportAssignmentsExcel(schedule?.slots ?? [],exportDay)
        setSlots((schedule?.slots ?? []).filter(slot=>!slot.cancelled))
        setOccurrences(schedule?.occurrences ?? [])
        setNotice({text:count?`יוצאו ${count} שיבוצים ל־${shortDate(exportDay)}`:`לא נמצאו שיבוצים שמורים ל־${shortDate(exportDay)}`,tone:'ok'})
        setExportPhase('done')
        if (exportTimer.current !== null) window.clearTimeout(exportTimer.current)
        exportTimer.current = window.setTimeout(() => {
          exportTimer.current = null
          exportLock.current = false
          setExportPhase('idle')
        }, 900)
      } catch (error) {
        exportLock.current = false
        setExportPhase('idle')
        setNotice({ text: error instanceof Error ? error.message : 'הייצוא נכשל', tone: 'error' })
      }
    })()
  }

  const startAnalysis=async()=>{
    if(pending||analysisBusy||exportLock.current)return
    const day=selectedDay
    setAnalysisBusy(true)
    setNotice(null);setEditor(null);setRunReport(null)
    try{
      const [schedule,directory]=await Promise.all([getSchedule(),listUsers()])
      setAnalysisReport({slots:schedule.slots,roster:directory.users,occurrences:schedule.occurrences??[],selectedDay:day})
      applySchedule(schedule)
      setPeople(directory.users)
    }catch(error){setNotice({text:error instanceof Error?error.message:'טעינת הניתוח נכשלה',tone:'error'})}
    finally{setAnalysisBusy(false)}
  }

  const busy = pending || analysisBusy || exportPhase === 'downloading'

  const actions: BarAction[] = [
    {key:'import',label:'ייבוא שיבוצים',icon:faFileImport,tone:'primary',disabled:busy,pressed:editor==='import',onClick:()=>setEditor('import')},
    {
      key: 'available',
      label: 'מי פנוי?',
      icon: faUsers,
      tone: 'primary',
      disabled: busy,
      pressed: editor === 'available',
      onClick: () => { void openAvailable() },
    },
    {
      key: 'add',
      label: 'הוספה',
      icon: faPlus,
      tone: 'primary',
      disabled: busy,
      pressed: editor === 'insert',
      onClick: () => {
        setDeleteStep(0)
        setPickedJob(selectedMission ? barKeyFor(selectedMission.mission, selectedMission.day) : '')
        setPickedUsers([])
        setNotice(null)
        setLiveAction('add');setEditor(selectedMission?'live':'liveSelect')
      },
    },
    {
      key: 'change',
      label: 'שינוי',
      icon: faPen,
      tone: selectedMission ? 'primary' : 'muted',
      disabled: busy || selectedMission === null,
      pressed: editor === 'change',
      onClick: () => {
        if (!selectedMission) return
        setDeleteStep(0)
        const assigned = missionSlots(selectedMission.mission, selectedMission.day, slots ?? [])
        const current = assigned.find((slot) => slotKey(slot) === selectedSlot) ?? (assigned.length === 1 ? assigned[0] : null)
        setPickedUsers(assignedNames(assigned))
        setStartHour(current?.startHour || selectedMission.mission.startHour)
        setEndHour(current?.endHour || selectedMission.mission.endHour)
        setNotice(null)
        setLiveAction('replace');setEditor('live')
      },
    },
    {
      key: 'delete',
      label: 'מחיקה',
      icon: faTrash,
      tone: selectedMission ? 'danger' : 'muted',
      disabled: busy || selectedMission === null,
      pressed: editor === 'delete',
      onClick: () => {
        if (!selectedMission) return
        setDeleteStep(0)
        setNotice(null)
        setLiveAction('cancel');setEditor('live')
      },
    },
    {
      key: 'export',
      label: exportPhase === 'downloading' ? 'מוריד' : exportPhase === 'done' ? 'בוצע' : 'ייצוא '+shortDate(selectedDay),
      icon: exportPhase === 'done' ? faCheck : exportPhase === 'downloading' ? faDownload : faFileExport,
      tone: 'primary',
      disabled: busy,
      pressed: exportPhase !== 'idle',
      busy: exportPhase === 'downloading',
      onClick: () => {
        setEditor(null)
        startExport()
      },
    },
    {
      key: 'preview',
      label: 'בדיקת שיבוץ',
      icon: faCheck,
      tone: 'primary',
      disabled: busy,
      onClick: () => {
        setEditor(null)
        setDeleteStep(0)
        void createSchedule(true)
      },
    },
    {
      key: 'run',
      label: 'יצירת שיבוץ',
      icon: faCalendarPlus,
      tone: 'primary',
      disabled: busy,
      onClick: () => {
        setEditor(null)
        setDeleteStep(0)
        setNotice(null)
        void createSchedule()
      },
    },
    {
      key: 'clear',
      label: pending && deleteStep > 0 ? 'מוחק...' : 'מחיקת השיבוץ',
      icon: faCalendarXmark,
      tone: 'danger',
      disabled: busy,
      pressed: deleteStep > 0,
      onClick: () => {
        setEditor(null)
        setNotice(null)
        setDeleteStep(1)
      },
    },
  ]

  const barNotice = (
    <>
      {deleteStep === 1 && (
        <div className="mb-2 flex flex-col gap-2 px-2">
          <p className="m-0 text-center text-[11px] font-medium text-red-700">למחוק את השיבוצים של מחר ויומיים אחריו? היום ומקודם נשארים</p>
          <div className="flex gap-2">
            <button type="button" disabled={pending} onClick={() => { void clearSchedule() }} className="flex-1 rounded-xl bg-red-600 px-2 py-1.5 text-xs font-medium text-white disabled:opacity-50">{pending ? 'מוחק...' : 'אישור מחיקה'}</button>
            <button type="button" disabled={pending} onClick={() => setDeleteStep(0)} className="flex-1 rounded-xl bg-stone-200 px-2 py-1.5 text-xs font-medium text-stone-700 disabled:opacity-50">ביטול</button>
          </div>
        </div>
      )}
      {notice && <p className={`m-0 mb-2 px-2 text-center text-[11px] font-medium ${notice.tone === 'error' ? 'text-red-700' : 'text-emerald-800'}`}>{notice.text}</p>}
    </>
  )
  useBarActions(slots ? actions : [], barNotice, `${selectedDay}-${deleteStep}-${exportPhase}-${pending}-${editor ?? ''}-${expandedKey ?? ''}-${notice?.text ?? ''}`)
  if (!slots) {
    return <div className="flex min-h-0 flex-1 items-center justify-center"><Loader /></div>
  }

  return (
    <div dir="ltr" className="flex min-h-0 flex-1 gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="יום קודם"
            onClick={() => shiftWindow(-1)}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-stone-400 hover:bg-stone-100"
          >
            <FontAwesomeIcon icon={faChevronLeft} />
          </button>
          <div className="grid min-w-0 flex-1 grid-cols-1">
            {windowDays.map((day) => (
              <button
                key={day}
                type="button"
                aria-pressed={selectedDay === day}
                onClick={openDay}
                className={`flex flex-col items-center gap-0.5 border-b-2 py-1 ${selectedDay === day ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-stone-400'}`}
              >
                <span className="text-xs font-semibold">{dayLabel(day, todayKey)}</span>
                <span className="text-[10px]">{shortDate(day)} 05:00 – {shortDate(shiftDate(day, 1))} 05:00</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label="יום הבא"
            onClick={() => shiftWindow(1)}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-stone-400 hover:bg-stone-100"
          >
            <FontAwesomeIcon icon={faChevronRight} />
          </button>
        </div>

        <button type="button" dir="rtl" className="shrink-0 self-center rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 disabled:opacity-50" disabled={busy} onClick={()=>void startAnalysis()}>
          {analysisBusy?'מנתח...':'ניתוח שיבוצים'}
        </button>

        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="relative min-h-full" style={{ height: Math.max(laneCount * LANE_HEIGHT + 8, 120) }}>
            {Array.from({ length: WINDOW_DAYS * 24 - 1 }, (_, index) => {
              const hour = index + 1
              const dayChange = (hour + PLANNING_START_HOUR) % 24 === 0
              return (
                <span
                  key={hour}
                  aria-hidden
                  className={`pointer-events-none absolute inset-y-0 ${dayChange ? 'z-20 w-0.5 bg-black' : 'z-0 w-px bg-stone-300'}`}
                  style={{ left: `${(hour / (WINDOW_DAYS * 24)) * 100}%` }}
                />
              )
            })}
            {Array.from({ length: WINDOW_DAYS }, (_, dayIndex) => [0, 7, 13, 19].map((hour) => (
              <span
                key={`${dayIndex}-${hour}`}
                aria-hidden
                className="pointer-events-none absolute top-0 z-20 text-[9px] leading-none text-stone-300"
                style={{ left: `calc(${((dayIndex * 24 + hour) / (WINDOW_DAYS * 24)) * 100}% + 2px)` }}
              >
                {String((hour + PLANNING_START_HOUR) % 24).padStart(2, '0')}
              </span>
            )))}
            {bars.map((bar) => {
              const selected = bar.key === expandedKey
              const filled = hasAssignment(missionSlots(bar.mission, bar.day, slots ?? []))
              return (
                <button
                  key={`${bar.key}-${bar.start}-${bar.end}`}
                  type="button"
                  title={bar.mission.name}
                  aria-pressed={selected}
                  onClick={() => openMission(bar.mission, bar.day)}
                  className={`absolute z-10 flex items-center overflow-hidden rounded-md px-1.5 text-start text-xs font-medium ${missionTone(filled, selected)}`}
                  style={barFrame(bar)}
                >
                  <span className="truncate">{bar.mission.name}</span>
                </button>
              )
            })}
            {nowInWindow && (
              <>
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-red-600"
                  style={{ left: `${(nowMinutes / WINDOW_MINUTES) * 100}%` }}
                />
                <span
                  className="pointer-events-none absolute z-30 -translate-x-1/2 rounded bg-red-600 px-1 text-[9px] leading-4 text-white"
                  style={{ left: `${(nowMinutes / WINDOW_MINUTES) * 100}%`, top: 12 }}
                >
                  {`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      <aside dir="rtl" className="flex w-[36%] min-w-32 max-w-72 shrink-0 flex-col gap-0.5 overflow-y-auto overscroll-contain border-l border-stone-200 pl-2">
        <p className={`m-0 text-xs font-semibold ${selectedDay === todayKey ? 'text-emerald-700' : 'text-stone-400'}`}>{dayLabel(selectedDay, todayKey)} · {shortDate(selectedDay)}</p>
        <button type="button" className="my-1 rounded-lg border border-emerald-600 px-1 py-2 text-xs font-medium text-emerald-800 disabled:opacity-40" disabled={busy} onClick={()=>setEditor('oneOff')}>＋ מופע חד-פעמי</button>
        {dayMissions.length === 0 ? (
          <p className="m-0 text-xs text-stone-400">אין משימות</p>
        ) : dayMissions.map((mission) => {
          const key = barKeyFor(mission, selectedDay)
          const open = expandedKey === key
          const assigned = missionSlots(mission, selectedDay, slots ?? [])
          const filled = hasAssignment(assigned)
          return (
            <div key={key} className="flex flex-col gap-px">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => openMission(mission, selectedDay)}
                className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-start text-xs font-medium ${missionTone(filled, open)}`}
              >
                <span className="truncate">{mission.name}</span>
                <span className="shrink-0 text-[10px] opacity-80" dir="ltr">{clockLabel(mission, assigned)}</span>
              </button>
              {open && (
                <div
                  ref={(node) => node?.scrollIntoView({ block: 'nearest' })}
                  className="flex flex-col gap-1 rounded-lg bg-white px-1.5 py-1 text-[10px] leading-none text-stone-600 ring-1 ring-stone-200"
                >
                  <div className="flex flex-wrap items-center gap-1">
                    {([0, 1, 2, 3, 4, 5, 6] as const).map((weekday) => {
                      const active = mission.weekdays.includes(weekday)
                      return (
                        <span
                          key={weekday}
                          className={`flex h-4 min-w-4 items-center justify-center rounded px-0.5 ${active ? 'bg-stone-700 text-white' : 'bg-stone-100 text-stone-300'}`}
                        >
                          {WEEKDAY_LABELS[weekday]}
                        </span>
                      )
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="rounded-full bg-stone-100 px-1.5 py-0.5">נדרשים {mission.minMembers === mission.maxMembers ? mission.minMembers : `${mission.minMembers}–${mission.maxMembers}`}</span>
                    <span className="rounded-full bg-stone-100 px-1.5 py-0.5">{mission.minRank}–{mission.maxRank}</span>
                    <span className="rounded-full bg-stone-100 px-1.5 py-0.5">{mission.requireBreak ? 'הפסקה' : 'בלי הפסקה'}</span>
                    {mission.preferLastPatrol ? <span className="rounded-full bg-stone-100 px-1.5 py-0.5">על בסיס סיור שירד</span> : null}
                    {mission.qualifications.length === 0 ? (
                      <span className="rounded-full bg-stone-100 px-1.5 py-0.5">בלי הכשרה</span>
                    ) : mission.qualifications.map((qualification) => (
                      <span key={qualification} className="rounded-full bg-stone-100 px-1.5 py-0.5">{qualification}</span>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {assigned.length === 0 ? (
                      <span className="rounded-full bg-stone-100 px-1.5 py-0.5 text-stone-400">אין משובצים</span>
                    ) : assigned.map((slot) => (
                      <button
                        key={slotKey(slot)}
                        type="button"
                        aria-pressed={selectedSlot === slotKey(slot)}
                        onClick={() => chooseSlot(slotKey(slot))}
                        className={`rounded-full px-1.5 py-0.5 ${selectedSlot === slotKey(slot) ? 'bg-emerald-600 text-white' : 'bg-stone-100 text-stone-600'}`}
                      >
                        {slot.memberName || 'ללא משתמש'} {slot.startHour}–{slot.endHour}{slot.locked?' 🔒':''}{slot.actualEndAt?' ✓':''}{slot.overrideReason?' ⚠':''}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </aside>

      {editor === 'oneOff' && <DailyOneOffEditor day={selectedDay} people={people} onClose={closeEditor} onSaved={(mission,schedule)=>{setJobs(old=>[...old.filter(m=>m.id!==mission.id),mission]);applySchedule(schedule);setNotice({text:'המופע החד-פעמי נשמר',tone:'ok'})}}/>}
      {editor === 'import' && <ScheduleImportEditor people={people} missions={templates} occurrences={occurrences} day={selectedDay} onClose={closeEditor} onPersonUpdated={person=>setPeople(old=>old.map(p=>p.name===person.name?person:p))} onMissionCreated={mission=>setJobs(old=>[...old.filter(m=>m.id!==mission.id),mission])} onSaved={s=>{applySchedule(s);setNotice({text:'שיבוצים יובאו בהצלחה',tone:'ok'})}}/>}
      {editor === 'liveSelect' && (
        <PopupComponent title="בחירת משימה" onClose={closeEditor}>
          <div className="flex flex-col gap-2"><button className="rounded-xl border border-emerald-600 p-2 text-emerald-800" onClick={()=>setEditor('oneOff')}>＋ מופע חד-פעמי</button>{dayMissions.map(mission=>(
            <button key={barKeyFor(mission,selectedDay)} className="rounded-xl border p-2" onClick={()=>{setExpandedKey(barKeyFor(mission,selectedDay));setEditor('live')}}>{mission.name} · {mission.startHour}–{mission.endHour}</button>
          ))}{dayMissions.length===0&&<p>אין משימות ביום זה. ניתן ליצור משימה בניהול משימות.</p>}</div>
        </PopupComponent>
      )}
      {editor === 'live' && selectedMission && (
        <LiveAssignmentEditor mission={selectedMission.mission} day={selectedMission.day}
          occurrence={occurrences.find(o=>o.missionId===selectedMission.mission.id&&o.day===selectedMission.day)}
          slots={missionAssignments} people={people} selectedId={chosen?.id} initialAction={liveAction}
          onClose={closeEditor} onSaved={(schedule)=>{applySchedule(schedule);setNotice({text:'השינוי נשמר',tone:'ok'})}} />
      )}
      {editor === 'available' && (
        <PopupComponent title="מי פנוי?" onClose={closeEditor}>
          <div dir="rtl" className="flex flex-col gap-4">
            <h2 className="m-0 text-base font-semibold text-emerald-950">מי פנוי?</h2>
            {availableMembers.length === 0 ? (
              <p className="m-0 text-sm text-emerald-800">אין פנויים כרגע</p>
            ) : (
              <>
                <p className="m-0 text-sm font-medium text-emerald-900">{availableMembers.length} פנויים</p>
                <div className="grid max-h-[min(22rem,50dvh)] grid-cols-2 gap-2 overflow-y-auto overscroll-contain">
                  {availableMembers.map((member) => (
                    <div key={member.name} className="rounded-2xl border border-emerald-100 bg-emerald-50/60 px-3 py-2">
                      <p className="m-0 text-sm font-medium text-emerald-950">{member.name}</p>
                      {member.rank ? <p className="m-0 mt-0.5 text-xs text-emerald-800">{member.rank}</p> : null}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </PopupComponent>
      )}

      {editor === 'insert' && (
        <PopupComponent title="הוספה" onClose={closeEditor}>
          <div dir="rtl" className="flex flex-col gap-4">
            <h2 className="m-0 text-base font-semibold text-emerald-950">הוספה</h2>
            <p className="m-0 text-sm text-emerald-800">{hebrewDate(selectedDay)}</p>
            <ChoiceList label="משימה">
              {dayMissions.length === 0 ? (
                <p className="m-0 text-sm text-emerald-800">אין משימות ביום זה</p>
              ) : dayMissions.map((job) => (
                <button
                  key={barKeyFor(job, selectedDay)}
                  type="button"
                  aria-pressed={pickedJob === barKeyFor(job, selectedDay)}
                  onClick={() => {
                    setPickedJob(barKeyFor(job, selectedDay))
                    setPickedUsers([])
                  }}
                  className={choiceClass(pickedJob === barKeyFor(job, selectedDay))}
                >
                  {job.name}
                  <span className="mt-1 block text-xs" dir="ltr">{job.startHour}–{job.endHour}</span>
                </button>
              ))}
            </ChoiceList>
            <MemberChoices
              people={roster}
              blockedNames={blockedNames}
              picked={pickedUsers}
              limit={insertLimit}
              needed={pickedMission?.maxMembers ?? null}
              onToggle={(name) => togglePicked(name, insertLimit)}
            />
            {notice && <p className={`m-0 text-sm font-medium ${notice.tone === 'error' ? 'text-red-700' : 'text-emerald-800'}`}>{notice.text}</p>}
            <button type="button" disabled={pending || !pickedMission || pickedUsers.length < 1 || insertAssigned + pickedUsers.length > pickedMission.maxMembers} onClick={() => { void saveInsert() }} className="rounded-2xl bg-emerald-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
              {pending ? 'מוסיף...' : 'הוספה'}
            </button>
          </div>
        </PopupComponent>
      )}

      {editor === 'change' && selectedMission && (
        <PopupComponent title="שינוי" onClose={closeEditor}>
          <div dir="rtl" className="flex flex-col gap-4">
            <h2 className="m-0 text-base font-semibold text-emerald-950">שינוי</h2>
            <p className="m-0 text-sm text-emerald-800">{hebrewDate(selectedMission.day)}</p>
            <p className="m-0 text-sm font-medium text-emerald-900">{selectedMission.mission.name}</p>
            <MemberChoices
              people={roster}
              blockedNames={blockedNames}
              picked={pickedUsers}
              limit={changeLimit}
              needed={selectedMission.mission.maxMembers}
              onToggle={(name) => togglePicked(name, changeLimit)}
            />
            {missionAssignments.length > 1 && (
              <ChoiceList label="שעות">
                {missionAssignments.map((slot) => (
                  <button
                    key={slotKey(slot)}
                    type="button"
                    onClick={() => {
                      setSelectedSlot(slotKey(slot))
                      setStartHour(slot.startHour || selectedMission.mission.startHour)
                      setEndHour(slot.endHour || selectedMission.mission.endHour)
                    }}
                    className={choiceClass(slotKey(slot) === (chosen ? slotKey(chosen) : ''))}
                  >
                    {slot.memberName || 'ללא משתמש'} {slot.startHour}–{slot.endHour}{slot.locked?' 🔒':''}{slot.actualEndAt?' ✓':''}{slot.overrideReason?' ⚠':''}
                    <span className="mt-1 block text-xs" dir="ltr">{slot.startHour}–{slot.endHour}</span>
                  </button>
                ))}
              </ChoiceList>
            )}
            {chosen?.id && (
              <div className="grid grid-cols-2 gap-2">
                <div className="flex min-w-0 flex-col gap-2 text-sm font-medium text-emerald-900">
                  התחלה
                  <TimeSwipe compact value={startHour} disabled={pending} onChange={setStartHour} />
                </div>
                <div className="flex min-w-0 flex-col gap-2 text-sm font-medium text-emerald-900">
                  סיום
                  <TimeSwipe compact value={endHour} disabled={pending} onChange={setEndHour} />
                </div>
              </div>
            )}
            {notice && <p className={`m-0 text-sm font-medium ${notice.tone === 'error' ? 'text-red-700' : 'text-emerald-800'}`}>{notice.text}</p>}
            <button type="button" disabled={pending} onClick={() => { void saveChange() }} className="rounded-2xl bg-emerald-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
              {pending ? 'שומר...' : 'שמירה'}
            </button>
          </div>
        </PopupComponent>
      )}

      {analysisReport&&<TwoDayAnalysisPanel source={analysisReport} onClose={()=>setAnalysisReport(null)}/>}

      {runReport && (
        <PopupComponent title="תוצאות השיבוץ" onClose={() => setRunReport(null)}>
          <div dir="rtl" className="flex flex-col gap-3 text-sm text-emerald-950">
            <h2 className="text-lg font-semibold">{reportPreview ? 'בדיקת שיבוץ – ללא שמירה' : 'תוצאות השיבוץ'}</h2>
            {runReport.planningDay && <p>{hebrewDate(runReport.planningDay)} · 05:00 – 05:00 למחרת</p>}
            <p>{reportPreview ? 'ניתן לאייש' : 'אוישו'} {runReport.filled} מתוך {runReport.required} המקומות הפתוחים.</p>
            {runReport.unfilled.length > 0 && <p className="text-amber-800">{runReport.exhaustive ? 'לא נמצא פתרון מלא בחיפוש שמוצה.' : 'לא נמצא פתרון מלא במסגרת החיפוש. אין זו הוכחה שאין פתרון.'}</p>}
            {runReport.dependenciesPreserved && <p className="text-xs">שיבוצים תלויי־משימות נשמרו ולא הוזזו בחיפוש.</p>}
            {runReport.filled > 0 && (
              <dl className="grid grid-cols-2 gap-2 rounded-xl bg-emerald-50 p-3">
                <dt>איזון שעות</dt><dd>{Math.round((1-runReport.quality.hours)*100)}%</dd>
                <dt>איזון משימות</dt><dd>{Math.round((1-runReport.quality.count)*100)}%</dd>
              </dl>
            )}
            <p className="text-xs text-stone-600">מדדי האיזון הם ציונים יחסיים של הפיזור, ולא אחוז האנשים ששובצו.</p>
            {runReport.optimizationWeights && <div className="rounded-xl border border-emerald-200 p-3 text-xs">
              <p className="font-semibold">משקל האופטימיזציה עבור השיבוץ הזה</p>
              <dl className="mt-2 grid grid-cols-2 gap-1">
                <dt>מנוחה מעבר למינימום</dt><dd>{Math.round(runReport.optimizationWeights.rest*100)}%</dd>
                <dt>איזון שעות עבודה</dt><dd>{Math.round(runReport.optimizationWeights.hours*100)}%</dd>
                <dt>איזון מספר משימות</dt><dd>{Math.round(runReport.optimizationWeights.count*100)}%</dd>
              </dl>
              <p className="mt-2 text-stone-600">המשקל נקבע לפי הפערים לפני השיבוץ. דרישות מנוחה מחייבות אינן חלק מהפשרה.</p>
            </div>}
            <h3 className="font-semibold">מנוחה במשמרות מלאות</h3>
            <p className="text-xs text-stone-600">משמרות שבהן נדרשת מנוחה לפני ואחרי באורך השווה למשמרת עצמה. יחס המנוחה הוא סך המנוחה חלקי משך המשמרת; 2× הוא ערך ייחוס בלבד.</p>
            {!runReport.restByCategory?.some(metric=>metric.focus) && <p>אין משמרות מתאימות במדגם.</p>}
            {runReport.restByCategory?.filter(metric=>metric.focus).map(metric=>(
              <RestMetricCard key={[metric.categoryId,metric.durationHours,metric.requiredBefore,metric.requiredAfter].join('|')} metric={metric}/>
            ))}
            <details className="rounded-xl border border-emerald-200 p-3">
              <summary className="cursor-pointer font-medium">משימות נוספות ונתוני תכנון</summary>
              <div className="mt-3 flex flex-col gap-3">
                <p>יחס מנוחה תכנוני למשימות הדורשות מנוחה: {runReport.planningRestRatio==null?'אין נתונים':runReport.planningRestRatio.toFixed(2)+'×'}</p>
                <p className="text-xs text-stone-600">זהו אומדן חישובי המשתמש גם בגבולות תקופת התכנון, ואינו מדידה של מנוחה בפועל.</p>
                {runReport.restByCategory?.filter(metric=>!metric.focus).map(metric=>(
                  <RestMetricCard key={[metric.categoryId,metric.durationHours,metric.requiredBefore,metric.requiredAfter].join('|')} metric={metric}/>
                ))}
              </div>
            </details>
            <p className="text-xs text-stone-600">הממוצעים ומדדי המינימום מתייחסים רק לפערים בין שיבוצים מתועדים. נתון חסר אינו נחשב למנוחה.</p>
            <p className="text-xs text-emerald-800">אזור זמן שרת: {runReport.timezone}</p>
            {runReport.unfilled.map((hole,index)=>(
              <div key={index} className="rounded-xl border border-amber-200 p-3">
                <p className="font-semibold">{hole.jobName} · {hole.day} · {hole.startHour}–{hole.endHour}</p>
                <p>{({qualification:'אין התאמה לדרגה או להכשרות',presence:'אין נוכחות לאורך כל המשימה',overlap:'התנגשות עם שיבוצים אחרים',rest:'מגבלת מנוחה או יציאה מוקדמת',search:'נמצאו מועמדים מתאימים במצב הנוכחי, אך החיפוש לא השלים את כל האיוש'} as Record<string,string>)[hole.reason] ?? 'נדרשת בדיקה'}</p>
                {hole.candidates.map(candidate=>(
                  <div key={candidate.name} className="mt-2 border-t border-amber-100 pt-2">
                    <p>{candidate.name} · {candidate.hoursSincePrevious === null ? 'אין משימה קודמת שאינה נחשבת מנוחה ומתועדת' : `${candidate.hoursSincePrevious.toFixed(1)} שעות מאז משימה שאינה נחשבת מנוחה`}</p>
                    {candidate.missingBefore > 0 && <p>חסרות {candidate.missingBefore.toFixed(1)} שעות מנוחה לפני</p>}
                    {candidate.missingAfter > 0 && <p>חסרות {candidate.missingAfter.toFixed(1)} שעות מנוחה אחרי</p>}
                    {candidate.earlyDeparture && <p>יציאה מוקדמת</p>}
                    {!candidate.earlyDeparture&&candidate.missingBefore===0&&candidate.missingAfter===0&&<p className="text-emerald-800">עומד במגבלות המנוחה והזמינות למקום זה</p>}
                  </div>
                ))}
              </div>
            ))}
            <button type="button" onClick={()=>setRunReport(null)} className="rounded-xl bg-emerald-700 px-3 py-2 text-white">סגירה</button>
          </div>
        </PopupComponent>
      )}

      {editor === 'delete' && selectedMission && (
        <PopupComponent title="מחיקה" onClose={closeEditor}>
          <div dir="rtl" className="flex flex-col gap-4">
            <h2 className="m-0 text-base font-semibold text-emerald-950">מחיקה</h2>
            {missionAssignments.length === 0 ? (
              <p className="m-0 text-sm text-emerald-800">אין משובצים</p>
            ) : !chosen ? (
              <ChoiceList label="שיבוץ">
                {missionAssignments.map((slot) => (
                  <button
                    key={slotKey(slot)}
                    type="button"
                    onClick={() => setSelectedSlot(slotKey(slot))}
                    className={choiceClass(false)}
                  >
                    {slot.memberName || 'ללא משתמש'} {slot.startHour}–{slot.endHour}{slot.locked?' 🔒':''}{slot.actualEndAt?' ✓':''}{slot.overrideReason?' ⚠':''}
                  </button>
                ))}
              </ChoiceList>
            ) : (
              <>
                <p className="m-0 text-sm text-emerald-900">למחוק את השיבוץ של {chosen.memberName || 'המשתמש'} במשימה {selectedMission.mission.name}?</p>
                <div className="flex gap-2">
                  <button type="button" disabled={pending || !chosen.id} onClick={() => { void confirmDelete() }} className="flex-1 rounded-2xl bg-red-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">{pending ? 'מוחק...' : 'אישור מחיקה'}</button>
                  <button type="button" disabled={pending} onClick={closeEditor} className="flex-1 rounded-2xl bg-stone-200 px-3 py-2 text-sm font-medium text-stone-700 disabled:opacity-50">ביטול</button>
                </div>
              </>
            )}
            {notice && <p className={`m-0 text-sm font-medium ${notice.tone === 'error' ? 'text-red-700' : 'text-emerald-800'}`}>{notice.text}</p>}
          </div>
        </PopupComponent>
      )}
    </div>
  )
}






