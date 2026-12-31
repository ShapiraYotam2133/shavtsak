export type ScheduleImportRow = {
  missionId: string
  day: string
  memberId: string
  startAt: string
  endAt: string
  inProgress?: boolean
  historicalOccurrence?: {startAt:string;endAt:string}
}
export type ImportRowResult = {
  index: number
  action: 'create' | 'duplicate' | 'confirm' | 'error'
  message: string
  warning?: string
}
export type ScheduleImportResult = { rows: ImportRowResult[]; saved: boolean }

