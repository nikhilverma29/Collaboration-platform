/**
 * workspace-data-store.ts — Workspace-scoped SWR cache for shared lookup lists
 *
 * Caches:
 *   1. workspaceMembers — shared by Tasks assignee chips and Chat @mention autocomplete
 *   2. allTasks — used by Chat #task autocomplete across workspace projects
 */

import { create } from 'zustand'
import { workspaceSettingsApi, type WorkspaceMember } from '@/lib/settings-api'
import { tasksApi } from '@/lib/tasks-api'
import type { Project, Task } from '@/types'

const MEMBERS_STALE_MS = 60_000
const ALL_TASKS_STALE_MS = 30_000

let membersInFlightKey: string | null = null
let allTasksInFlightKey: string | null = null
let membersReqSeq = 0
let allTasksReqSeq = 0

interface WorkspaceDataState {
  cachedWorkspaceId: string | null
  members: WorkspaceMember[]
  membersLastFetchedAt: number | null
  allTasks: Task[]
  allTasksProjectsKey: string | null
  allTasksLastFetchedAt: number | null

  fetchMembers: (workspaceId: string, opts?: { force?: boolean }) => Promise<void>
  fetchAllTasks: (workspaceId: string, projects: Project[], opts?: { force?: boolean }) => Promise<void>
  addAllTask: (workspaceId: string, task: Task) => void
  clearWorkspaceDataCache: () => void
}

export const useWorkspaceDataStore = create<WorkspaceDataState>((set, get) => {
  const ensureWorkspace = (workspaceId: string | null) => {
    const s = get()
    if (s.cachedWorkspaceId !== null && s.cachedWorkspaceId !== workspaceId) {
      membersReqSeq += 1
      allTasksReqSeq += 1
      membersInFlightKey = null
      allTasksInFlightKey = null
      set({
        cachedWorkspaceId: workspaceId,
        members: [],
        membersLastFetchedAt: null,
        allTasks: [],
        allTasksProjectsKey: null,
        allTasksLastFetchedAt: null,
      })
    } else if (s.cachedWorkspaceId === null && workspaceId !== null) {
      set({ cachedWorkspaceId: workspaceId })
    }
  }

  return {
    cachedWorkspaceId: null,
    members: [],
    membersLastFetchedAt: null,
    allTasks: [],
    allTasksProjectsKey: null,
    allTasksLastFetchedAt: null,

    fetchMembers: async (workspaceId, opts) => {
      ensureWorkspace(workspaceId)

      const current = get()
      if (
        !opts?.force &&
        current.cachedWorkspaceId === workspaceId &&
        current.membersLastFetchedAt !== null &&
        Date.now() - current.membersLastFetchedAt < MEMBERS_STALE_MS
      ) {
        return
      }

      if (membersInFlightKey === workspaceId) return

      const mySeq = ++membersReqSeq
      membersInFlightKey = workspaceId

      try {
        const members = await workspaceSettingsApi.getMembers(workspaceId)
        if (mySeq !== membersReqSeq || get().cachedWorkspaceId !== workspaceId) return
        set({
          members,
          cachedWorkspaceId: workspaceId,
          membersLastFetchedAt: Date.now(),
        })
      } catch {
        // Keep existing cached members and leave membersLastFetchedAt untouched for retry
      } finally {
        if (mySeq === membersReqSeq && membersInFlightKey === workspaceId) {
          membersInFlightKey = null
        }
      }
    },

    fetchAllTasks: async (workspaceId, projects, opts) => {
      ensureWorkspace(workspaceId)
      if (projects.length === 0) return

      const projectsKey = projects.map((p) => p.id).sort().join(',')
      const current = get()
      if (
        !opts?.force &&
        current.cachedWorkspaceId === workspaceId &&
        current.allTasksProjectsKey === projectsKey &&
        current.allTasksLastFetchedAt !== null &&
        Date.now() - current.allTasksLastFetchedAt < ALL_TASKS_STALE_MS
      ) {
        return
      }

      const inFlightKey = `${workspaceId}:${projectsKey}`
      if (allTasksInFlightKey === inFlightKey) return

      const mySeq = ++allTasksReqSeq
      allTasksInFlightKey = inFlightKey

      try {
        const results = await Promise.allSettled(
          projects.map((p) => tasksApi.list({ projectId: p.id }))
        )
        if (mySeq !== allTasksReqSeq || get().cachedWorkspaceId !== workspaceId) return

        const combined: Task[] = []
        let anyFulfilled = false
        let allFulfilled = true
        for (const res of results) {
          if (res.status === 'fulfilled') {
            anyFulfilled = true
            combined.push(...res.value)
          } else {
            allFulfilled = false
          }
        }

        if (anyFulfilled) {
          set({
            cachedWorkspaceId: workspaceId,
            allTasks: combined,
            allTasksProjectsKey: projectsKey,
            ...(allFulfilled ? { allTasksLastFetchedAt: Date.now() } : {}),
          })
        }
      } catch {
        // Keep existing cached tasks on error
      } finally {
        if (mySeq === allTasksReqSeq && allTasksInFlightKey === inFlightKey) {
          allTasksInFlightKey = null
        }
      }
    },

    addAllTask: (workspaceId, task) => {
      set((s) => {
        if (s.cachedWorkspaceId !== workspaceId) return s
        if (s.allTasks.some((t) => t.id === task.id)) return s
        return { allTasks: [task, ...s.allTasks] }
      })
    },

    clearWorkspaceDataCache: () => {
      membersReqSeq += 1
      allTasksReqSeq += 1
      membersInFlightKey = null
      allTasksInFlightKey = null
      set({
        cachedWorkspaceId: null,
        members: [],
        membersLastFetchedAt: null,
        allTasks: [],
        allTasksProjectsKey: null,
        allTasksLastFetchedAt: null,
      })
    },
  }
})
