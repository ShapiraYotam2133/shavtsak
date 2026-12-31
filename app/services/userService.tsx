import { type DirectoryUser, type StatusImportResult, type UserDirectory, type UserImportResult, type UserUpdate } from '@shared/systemTypes.tsx'
import { request } from './api.ts'

export type UserDraft = UserUpdate

function withoutPersonalNumber(rows: readonly (readonly unknown[])[]) {
  const keep=(rows[0]??[]).map((v,i)=>String(v).trim().startsWith('מספר אישי')?-1:i).filter(i=>i>=0)
  return rows.map(row=>keep.map(i=>row[i]??''))
}

// List all users. No sign-in is required.
export const listUsers = (): Promise<UserDirectory> => {
  return request<UserDirectory>('/users')
}

// Import users from import_users. A v marks a job the person holds.
export const importUsers = (rows: readonly (readonly unknown[])[]): Promise<UserImportResult> => {
  return request<UserImportResult>('/users/import', { method: 'POST', body: JSON.stringify({ rows: withoutPersonalNumber(rows), createQualifications: true }) })
}

// Import דוח 1: statuses from an Excel sheet
export const importStatuses = (rows: readonly (readonly unknown[])[]): Promise<StatusImportResult> => {
  return request<StatusImportResult>('/users/statuses', { method: 'POST', body: JSON.stringify({ rows: withoutPersonalNumber(rows), createMissing: true }) })
}

// Create a user
export const createUser = (draft: UserDraft): Promise<DirectoryUser> => {
  return request<DirectoryUser>('/users', { method: 'POST', body: JSON.stringify(draft) })
}

// Update a user by name
export const updateUser = (name: string, update: UserUpdate): Promise<DirectoryUser> => {
  return request<DirectoryUser>(`/users/${encodeURIComponent(name)}`, { method: 'PUT', body: JSON.stringify(update) })
}

// Delete a user by name
export const deleteUser = (name: string): Promise<void> => {
  return request<void>(`/users/${encodeURIComponent(name)}`, { method: 'DELETE' })
}


export const addUserAlias = (name:string,alias:string):Promise<DirectoryUser> =>
  request<DirectoryUser>('/users/'+encodeURIComponent(name)+'/aliases',{method:'POST',body:JSON.stringify({alias})})
