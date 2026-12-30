export type ScheduleImportRow = {
  missionId: string
  day: string
  memberId: string
  startAt: string
  endAt: string
  inProgress?: boolean
}
export type ImportRowResult = {
  index: number
  action: 'create' | 'duplicate' | 'confirm' | 'error'
  message: string
}
export type ScheduleImportResult = { rows: ImportRowResult[]; saved: boolean }

