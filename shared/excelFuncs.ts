import * as XLSX from 'xlsx'
import type { ScheduleSlot, FairnessTable } from './systemTypes.tsx'
import { dailyScheduleExport, dailyTimetable, exportDateTime, type DailyScheduleExport, type ExportMerge } from './scheduleExport.ts'

export type UserExcelRow = {
  name: string
  rank: string | null
  qualifications: readonly string[]
  days?: Readonly<Record<string, string>> | ReadonlyMap<string, string>
}

const HEBREW_WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']

function hebrewWeekday(day: string): string {
  const [year, month, date] = day.split('-').map(Number)
  if (!year || !month || !date) return ''
  return HEBREW_WEEKDAYS[new Date(year, month - 1, date).getDay()] ?? ''
}

function sheetDate(day: string): string {
  const [year, month, date] = day.split('-')
  if (!year || !month || !date) return day
  return `${date.padStart(2, '0')}.${month.padStart(2, '0')}.${year}`
}

const HEADER_FILLS = [3, 2, 4, 3, 3, 2, 4]

function headerFill(day: string): number {
  const [year, month, date] = day.split('-').map(Number)
  if (!year || !month || !date) return HEADER_FILLS[0]
  return HEADER_FILLS[new Date(year, month - 1, date).getDay()] ?? HEADER_FILLS[0]
}

function xmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function columnLetter(index: number): string {
  let n = index + 1
  let label = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    label = String.fromCharCode(65 + rem) + label
    n = Math.floor((n - 1) / 26)
  }
  return label
}

function richRun(text: string, underline: boolean, heading=false): string {
  return `<r><rPr>${underline ? '<u/>' : ''}${heading?'<b/>':''}<sz val="${heading?12:14}"/><color theme="1"/><rFont val="Calibri"/></rPr><t xml:space="preserve">${xmlText(text)}</t></r>`
}

function richText(value: string, extra=false): string {
  const lines = value.split('\n')
  const runs: string[] = []
  lines.forEach((line, index) => {
    if (index > 0) runs.push(richRun('\n', false))
    if ((extra&&index===0)||line==='מאתמול'||line==='להיום') {
      runs.push(richRun(line,false,true))
      return
    }
    if (index === 0 && /\d/.test(line)) {
      runs.push(richRun(line, true))
      return
    }
    if (line.startsWith('מפקד')) {
      runs.push(richRun('מפקד', true))
      runs.push(richRun(line.slice('מפקד'.length), false))
      return
    }
    runs.push(richRun(line, false))
  })
  return `<is>${runs.join('')}</is>`
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function zipStore(files: { name: string, text: string }[]): Uint8Array {
  const encoder = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const file of files) {
    const name = encoder.encode(file.name)
    const data = encoder.encode(file.text)
    const crc = crc32(data)
    const local = new Uint8Array(30 + name.length + data.length)
    const view = new DataView(local.buffer)
    view.setUint32(0, 0x04034b50, true)
    view.setUint16(4, 20, true)
    view.setUint32(14, crc, true)
    view.setUint32(18, data.length, true)
    view.setUint32(22, data.length, true)
    view.setUint16(26, name.length, true)
    local.set(name, 30)
    local.set(data, 30 + name.length)
    locals.push(local)
    const central = new Uint8Array(46 + name.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true)
    centralView.setUint16(6, 20, true)
    centralView.setUint32(16, crc, true)
    centralView.setUint32(20, data.length, true)
    centralView.setUint32(24, data.length, true)
    centralView.setUint16(28, name.length, true)
    centralView.setUint32(42, offset, true)
    central.set(name, 46)
    centrals.push(central)
    offset += local.length
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, files.length, true)
  endView.setUint16(10, files.length, true)
  endView.setUint32(12, centralSize, true)
  endView.setUint32(16, offset, true)
  const out = new Uint8Array(offset + centralSize + end.length)
  let cursor = 0
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, cursor)
    cursor += part.length
  }
  return out
}

function stylesXml(): string {
  const fonts = [
    '<font><sz val="12"/><color theme="1"/><name val="Calibri"/></font>',
    '<font><sz val="25"/><color theme="1"/><name val="Calibri"/></font>',
    '<font><b/><sz val="25"/><color theme="1"/><name val="Calibri"/></font>',
    '<font><color theme="1"/><name val="Calibri"/></font>',
    '<font><b/><sz val="21"/><color theme="1"/><name val="Calibri"/></font>',
    '<font><b/><color theme="1"/><name val="Calibri"/></font>',
    '<font><sz val="14"/><color theme="1"/><name val="Calibri"/></font>',
    '<font><u/><sz val="14"/><color theme="1"/><name val="Calibri"/></font>',
    '<font><b/><sz val="28"/><color theme="1"/><name val="Calibri"/></font>',
    '<font><sz val="28"/><color theme="1"/><name val="Calibri"/></font>',
  ]
  const fills = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="lightGray"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor rgb="FFFFF2CC"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFF9CB9C"/><bgColor rgb="FFF9CB9C"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFC9DAF8"/><bgColor rgb="FFC9DAF8"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF000000"/><bgColor rgb="FF000000"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFD9D9D9"/><bgColor rgb="FFD9D9D9"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/><bgColor rgb="FFFFFFFF"/></patternFill></fill>',
  ]
  const borders = [
    '<border/>',
    '<border><left style="thick"><color rgb="FF000000"/></left><right style="thick"><color rgb="FF000000"/></right><top style="thick"><color rgb="FF000000"/></top><bottom style="thick"><color rgb="FF000000"/></bottom></border>',
    '<border><right style="thin"><color rgb="FF000000"/></right><top style="thick"><color rgb="FF000000"/></top><bottom style="thick"><color rgb="FF000000"/></bottom></border>',
    '<border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right><top style="thick"><color rgb="FF000000"/></top><bottom style="thick"><color rgb="FF000000"/></bottom></border>',
    '<border><left style="thin"><color rgb="FF000000"/></left><right style="thick"><color rgb="FF000000"/></right><top style="thick"><color rgb="FF000000"/></top><bottom style="thick"><color rgb="FF000000"/></bottom></border>',
    '<border><left style="thick"><color rgb="FF000000"/></left><right style="thick"><color rgb="FF000000"/></right><bottom style="thin"><color rgb="FF000000"/></bottom></border>',
    '<border><right style="thin"><color rgb="FF000000"/></right><bottom style="thin"><color rgb="FF000000"/></bottom></border>',
    '<border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right><bottom style="thin"><color rgb="FF000000"/></bottom></border>',
    '<border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right></border>',
    '<border><left style="thick"><color rgb="FF000000"/></left><right style="thick"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top><bottom style="thin"><color rgb="FF000000"/></bottom></border>',
    '<border><right style="thin"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top><bottom style="thin"><color rgb="FF000000"/></bottom></border>',
    '<border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top><bottom style="thin"><color rgb="FF000000"/></bottom></border>',
    '<border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top></border>',
    '<border><left style="thick"><color rgb="FF000000"/></left><right style="thick"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top><bottom style="thick"><color rgb="FF000000"/></bottom></border>',
    '<border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top><bottom style="thin"><color rgb="FF000000"/></bottom></border>',
  ]
  const xf = (font: number, fill: number, border: number, align: string) => (
    `<xf fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`
  )
  const center = '<alignment horizontal="center" vertical="center" wrapText="1"/>'
  const right = '<alignment horizontal="right" vertical="top" wrapText="1"/>'
  const styles = [
    xf(0, 0, 0, center),
    xf(1, 2, 0, center),
    xf(1, 3, 0, center),
    xf(1, 4, 0, center),
    xf(2, 2, 0, center),
    xf(2, 3, 0, center),
    xf(2, 4, 0, center),
    xf(3, 2, 0, center),
    xf(3, 3, 0, center),
    xf(3, 4, 0, center),
    xf(3, 5, 0, center),
    xf(3, 6, 1, center),
    xf(4, 3, 2, center),
    xf(4, 3, 3, center),
    xf(4, 3, 4, center),
    xf(5, 7, 5, center),
    xf(6, 0, 6, right),
    xf(6, 0, 7, right),
    xf(7, 0, 8, right),
    xf(5, 7, 9, center),
    xf(6, 0, 10, right),
    xf(6, 0, 11, right),
    xf(3, 0, 7, right),
    xf(3, 0, 8, right),
    xf(7, 0, 12, right),
    xf(5, 7, 13, center),
    xf(3, 0, 0, center),
    xf(7, 0, 7, right),
    xf(7, 0, 11, right),
    xf(8, 2, 0, center),
    xf(8, 3, 0, center),
    xf(8, 4, 0, center),
    xf(9, 2, 0, center),
    xf(9, 3, 0, center),
    xf(9, 4, 0, center),
    xf(3, 6, 14, center),
    xf(4, 3, 14, center),
    xf(5, 7, 14, center),
    xf(6, 0, 14, right),
  ]
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders><cellStyleXfs count="1"><xf fontId="0" fillId="0" borderId="0" xfId="0"/></cellStyleXfs><cellXfs count="${styles.length}">${styles.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
}

function headerStyle(fill: number, bold: boolean): number {
  if (bold) return fill === 2 ? 4 : fill === 4 ? 6 : 5
  return fill === 2 ? 1 : fill === 4 ? 3 : 2
}

type ExportSheet = {
  name:string; day:string; rows:string[][]; merges:ExportMerge[]; widths:number[]; timetable:boolean
}

function sheetXml(sheet:ExportSheet):string {
  const {day,rows,merges,widths,timetable}=sheet
  const fill=headerFill(day)
  const total=Math.max(4,...rows.map(row=>row.length))
  const width=(col:number)=>widths[col]??23
  const heights:number[]=rows.map((_,i)=>i===0?42:i===1?34:i===2?40:i===rows.length-1?24:35)
  for(let r=3;r<rows.length-1;r++){
    for(let c=0;c<total;c++){
      const value=rows[r][c]??''
      if(!value)continue
      const merged=merges.find(m=>m.first===r-3&&m.column===c)
      const rowsUsed=merged?merged.last-merged.first+1:1
      const lines=value.split('\n').reduce((sum,line)=>sum+Math.max(1,Math.ceil(line.length/Math.max(10,width(c)-3))),0)
      const needed=Math.min(409,Math.max(35,Math.ceil((lines*20+8)/rowsUsed)))
      for(let n=0;n<rowsUsed;n++)heights[r+n]=Math.max(heights[r+n],needed)
    }
  }
  if(timetable){
    // Equal visual height for each of the six time bands, even if the extra
    // column needs internal subdivisions. Keep enough height for cell text.
    const starts=rows.flatMap((row,i)=>i>=3&&i<rows.length-1&&row[0]?[i]:[])
    const ranges=starts.map((first,i)=>({first,end:starts[i+1]??rows.length-1}))
    const total=(first:number,end:number)=>heights.slice(first,end).reduce((sum,h)=>sum+h,0)
    const target=Math.max(80,...ranges.map(r=>total(r.first,r.end)))
    for(const {first,end} of ranges){
      const extra=(target-total(first,end))/(end-first)
      for(let i=first;i<end;i++)heights[i]=Math.min(409,heights[i]+extra)
    }
  }
  const lines=rows.map((row,i)=>{
    const excelRow=i+1
    const cellCount=i===0||i===1||i===rows.length-1?row.length:rows[2].length
    const cells=Array.from({length:cellCount},(_,col)=>{
      const value=row[col]??''
      const style=i===0?headerStyle(fill,col===1||col===3):i===1||i===rows.length-1?26:i===2?(col===0?35:36):timetable&&col===0?37:38
      const rich=Boolean(value)&&timetable&&i>=3&&i<rows.length-1&&col>0
      const content=value?(rich?richText(value,col===rows[2].length-1):`<is><t xml:space="preserve">${xmlText(value)}</t></is>`):''
      return `<c r="${columnLetter(col)}${excelRow}" s="${style}"${value?' t="inlineStr"':''}>${content}</c>`
    })
    return `<row r="${excelRow}" ht="${heights[i]}" customHeight="1">${cells.join('')}</row>`
  })
  const refs=merges.map(m=>`${columnLetter(m.column)}${m.first+4}:${columnLetter(m.column)}${m.last+4}`)
  const cols=Array.from({length:total},(_,i)=>`<col min="${i+1}" max="${i+1}" width="${width(i)}" customWidth="1"/>`).join('')
  const mergeXml=refs.length?`<mergeCells count="${refs.length}">${refs.map(ref=>`<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`:''
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${lines.join('')}</sheetData>${mergeXml}</worksheet>`
}

function createdStamp(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

function exportSheets(data:DailyScheduleExport):ExportSheet[]{
  const {day,assignments}=data
  const table=dailyTimetable(data)
  const title=['יום:',hebrewWeekday(day),'תאריך:',sheetDate(day)]
  const scope=['05:00–05:00 למחרת','שיבוצים שמורים',String(assignments.length)]
  const footer=['זמן יצירה:',createdStamp()]
  return [
    {name:sheetDate(day),day,timetable:true,widths:[19,22,22,26,26,26,30],merges:table.merges,rows:[
      title,scope,table.columns,...table.rows,footer
    ]},
    {name:'פירוט שיבוצים',day,timetable:false,widths:[28,28,26,26],merges:[],rows:[
      title,scope,['משימה','משובץ','התחלה','סיום'],
      ...assignments.map(a=>[a.task,a.person,exportDateTime(a.start),exportDateTime(a.end)]),footer
    ]}
  ]
}

function buildAssignmentsWorkbook(data:DailyScheduleExport):Uint8Array {
  const sheets=exportSheets(data)
  const files = [
    { name: '[Content_Types].xml', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet, index) => `<sheet name="${xmlText(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}</Relationships>` },
    { name: 'xl/styles.xml', text: stylesXml() },
    ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, text: sheetXml(sheet) })),
  ]
  return zipStore(files)
}

// Export just the operational day selected in the schedule arrows.
export function assignmentsWorkbookBytes(slots:readonly ScheduleSlot[],day:string):Uint8Array {
  return buildAssignmentsWorkbook(dailyScheduleExport(slots,day))
}

export function exportAssignmentsExcel(slots:readonly ScheduleSlot[],day:string):number {
  const data=dailyScheduleExport(slots,day)
  const bytes=buildAssignmentsWorkbook(data)
  const blob=new Blob([new Uint8Array(bytes)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
  const url=URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.href=url
  link.download='שיבוצים_'+day+'.xlsx'
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
  return data.assignments.length
}

// Read the first sheet of an Excel file as rows.
export async function readFirstSheet(file: File): Promise<unknown[][]> {
  try {
    const book = XLSX.read(await file.arrayBuffer(), { type: 'array' })
    const sheetName = book.SheetNames[0]
    if (!sheetName) throw new Error('הקובץ אינו תקין')
    const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheetName], { header: 1, defval: '', raw: true })
    if (rows.length === 0) throw new Error('הקובץ אינו תקין')
    return rows
  } catch (error) {
    if (error instanceof Error && error.message === 'הקובץ אינו תקין') throw error
    throw new Error('הקובץ אינו תקין')
  }
}

// Download every user: name, rank, qualifications, and each day.
export function exportUsersExcel(users: readonly UserExcelRow[]): void {
  const people = [...users].sort((left, right) => left.name.localeCompare(right.name, 'he'))
  const qualifications: string[] = []
  for (const person of people) {
    for (const name of person.qualifications) {
      if (!qualifications.includes(name)) qualifications.push(name)
    }
  }
  qualifications.sort((left, right) => left.localeCompare(right, 'he'))
  const header = ['חייל', 'תפקיד', ...qualifications]
  const rows = people.map((person) => {
    const held = new Set(person.qualifications)
    return [
      person.name,
      person.rank ?? '',
      ...qualifications.map((name) => held.has(name) ? 'v' : ''),
    ]
  })
  const sheet = XLSX.utils.aoa_to_sheet([header, ...rows])
  sheet['!cols'] = header.map((label, index) => ({ wch: index < 2 ? 18 : Math.max(12, label.length + 2) }))
  const book = XLSX.utils.book_new()
  book.Workbook = { Views: [{ RTL: true }] }
  XLSX.utils.book_append_sheet(book, sheet, 'משתמשים')
  XLSX.writeFile(book, 'משתמשים.xlsx')
}

export type FairnessExportMission = {
  id: string
  name: string
  jobId: string
  startHour: string
}

export type FairnessExportPerson = {
  name: string
  rank: string | null
  counts: Readonly<Record<string, number>>
}

export type FairnessExportJob = {
  id: string
  name: string
}

const TOTAL = 'סה״כ'

function sheetTitle(name: string, used: Set<string>): string {
  const cleaned = name.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim() || 'גיליון'
  let title = cleaned.slice(0, 31)
  let extra = 2
  while (used.has(title)) {
    const suffix = ` ${extra}`
    title = `${cleaned.slice(0, 31 - suffix.length)}${suffix}`
    extra += 1
  }
  used.add(title)
  return title
}

function missionHeading(mission: FairnessExportMission, missions: readonly FairnessExportMission[]): string {
  const shared = missions.some((item) => item.id !== mission.id && item.name === mission.name)
  if (!shared) return mission.name
  return `${mission.name} ${mission.startHour}`
}

function countSheet(missions: readonly FairnessExportMission[], people: readonly FairnessExportPerson[]): XLSX.WorkSheet {
  const headings = missions.map((mission) => missionHeading(mission, missions))
  const header = ['שם', 'דרגה', ...headings, TOTAL]
  const body = people.map((person) => {
    const counts = missions.map((mission) => person.counts[mission.id] ?? 0)
    const sum = counts.reduce((total, count) => total + count, 0)
    return [person.name, person.rank ?? '', ...counts, sum]
  })
  const columnSums = missions.map((mission) => people.reduce((total, person) => total + (person.counts[mission.id] ?? 0), 0))
  const grand = columnSums.reduce((total, count) => total + count, 0)
  const sheet = XLSX.utils.aoa_to_sheet([header, ...body, [TOTAL, '', ...columnSums, grand]])
  sheet['!cols'] = header.map((label, index) => ({ wch: index === 0 ? 22 : Math.max(12, String(label).length + 2) }))
  return sheet
}

function byHourThenName(left: FairnessExportMission, right: FairnessExportMission): number {
  return left.startHour.localeCompare(right.startHour) || left.name.localeCompare(right.name, 'he') || left.id.localeCompare(right.id)
}

// Main sheet is every mission. Each other sheet is one תפקיד and the missions counted as that job.
export function exportFairnessExcel(
  people: readonly FairnessExportPerson[],
  missions: readonly FairnessExportMission[],
  jobs: readonly FairnessExportJob[],
  summary?: FairnessTable,
): void {
  const roster = [...people].sort((left, right) => left.name.localeCompare(right.name, 'he'))
  const roles = [...jobs].sort((left, right) => left.name.localeCompare(right.name, 'he') || left.id.localeCompare(right.id))
  const ordered = roles.flatMap((job) => missions.filter((mission) => mission.jobId === job.id).sort(byHourThenName))
  const listed = new Set(ordered.map((mission) => mission.id))
  ordered.push(...missions.filter((mission) => !listed.has(mission.id)).sort(byHourThenName))

  const book = XLSX.utils.book_new()
  book.Workbook = { Views: [{ RTL: true }] }
  const used = new Set<string>()
  XLSX.utils.book_append_sheet(book, countSheet(ordered, roster), sheetTitle('משימות', used))
  for (const job of roles) {
    const own = ordered.filter((mission) => mission.jobId === job.id)
    if (own.length === 0) continue
    XLSX.utils.book_append_sheet(book, countSheet(own, roster), sheetTitle(job.name, used))
  }
  if(summary){
    const header=['שם',...summary.jobs.flatMap(j=>[j.name+' – משימות',j.name+' – שעות מתוכננות',j.name+' – שעות מתועדות'])]
    const rows=summary.rows.map(r=>[r.name,...r.counts.flatMap((n,i)=>[n,r.hours?.[i]??0,r.confirmedHours?.[i]??0])])
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([header,...rows]),sheetTitle('סיכום שעות וצדק',used))
  }
  XLSX.writeFile(book, 'טבלת צדק.xlsx')
}

