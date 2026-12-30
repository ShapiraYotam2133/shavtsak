import { type MissionRecord, type QualificationRecord, type RankRecord } from '@shared/systemTypes.tsx'
import { request } from './api.ts'

// List all missions. No sign-in is required.
export const listJobs = (): Promise<MissionRecord[]> => {
  return request<MissionRecord[]>('/missions')
}

// List all qualifications. No sign-in is required.
export const listQualifications = (): Promise<QualificationRecord[]> => {
  return request<QualificationRecord[]>('/qualifications')
}

// List all military ranks. No sign-in is required.
export const listRanks = (): Promise<RankRecord[]> => {
  return request<RankRecord[]>('/ranks')
}

// Create a new job
export const createJob = (job: Omit<MissionRecord, 'id' | 'jobId'> & {jobId?:string}): Promise<MissionRecord> => {
  return request<MissionRecord>('/missions', { method: 'POST', body: JSON.stringify(job) })
}

// Update a job by id
export const updateJob = (id: string, job: Omit<MissionRecord, 'id' | 'jobId'> & {jobId?:string}): Promise<MissionRecord> => {
  return request<MissionRecord>(`/missions/${id}`, { method: 'PUT', body: JSON.stringify(job) })
}

// Delete a job by id
export const deleteJob = (id: string): Promise<void> => {
  return request<void>(`/missions/${id}`, { method: 'DELETE' })
}

export const createJobCategory = (name:string):Promise<import('@shared/systemTypes.tsx').JobRecord> => request('/missions/categories',{method:'POST',body:JSON.stringify({name})})

export const createMissionSeries = (job: Omit<MissionRecord, 'id' | 'jobId'> & {jobId?:string}): Promise<MissionRecord[]> => request('/missions/series',{method:'POST',body:JSON.stringify(job)})

export const stopJobSeries = (id:string):Promise<{stopped:number}> => request('/missions/'+encodeURIComponent(id)+'/stop',{method:'POST'})
