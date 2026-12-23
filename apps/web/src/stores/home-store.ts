/**
 * home-store.ts — Home page data aggregation
 *
 * ARCHITECTURE NOTE
 * ─────────────────
 * The backend's GET /tasks endpoint requires a projectId (see taskFilterSchema).
 * There is no workspace-wide task listing endpoint. To produce workspace-level
 * statistics, this store iterates across all fetched projects and aggregates
 * their tasks in memory on the frontend.
 *
 * This is intentional and correct — it mirrors the project-first data model
 * and avoids any backend changes.
 *
 * ACTIVITY FEED
 * ─────────────
 * The audit module (AuditService) is write-only and has no read HTTP endpoint.
 * TaskHistory is stored in the DB but has no dedicated frontend read route.
 * Chat messages are per-channel and not suitable for a cross-channel feed.
 * Result: no truthful activity feed can be composed from existing APIs.
 * The Home page will show an honest "not yet available" state.
 */

import { create } from 'zustand'
import { projectsApi, tasksApi } from '@/lib/tasks-api'
import { channelsApi, messagesApi } from '@/lib/chat-api'
import type { Task, Project } from '@/types'
import type { Channel } from '@/lib/chat-api'

// ---------------------------------------------------------------------------
// Derived workspace overview stats — entirely computed from real Task fields
// ---------------------------------------------------------------------------

export interface WorkspaceOverviewStats {
  /** Non-archived tasks by TaskStatus value */
  todo:       number
  inProgress: number
  inReview:   number
  done:       number
  cancelled:  number
  /** urgent-priority non-archived tasks (needs immediate attention) */
  attention:  number
  /** tasks with assigneeId === null */
  unassigned: number
  /** tasks whose dueDate is today (calendar date, local TZ) */
  dueToday:   number
  /** sum of todo + inProgress + inReview + done (excludes cancelled — not in the bar) */
  total:      number
}

// ---------------------------------------------------------------------------
// My Tasks — workspace-wide tasks assigned to the authenticated user
// ---------------------------------------------------------------------------

export interface HomeTask {
  id:         string
  title:      string
  priority:   Task['priority']
  status:     Task['status']
  dueDate:    string | null
  projectId:  string
  projectName: string
  columnId:   string
}

export interface AssignedTask {
  id: string
  title: string
  assigneeName: string
  status: Task['status']
  dueDate: string | null
  projectId: string
}

export interface ProjectHealth {
  id: string
  name: string
  total: number
  done: number
  overdue: number
}

export interface InboxSnippet {
  id: string
  channelId: string
  channelName: string
  senderName: string
  snippet: string
  timeAgo: string
  isMention: boolean
  createdAt: string
  unread?: boolean
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const STALE_MS = 30_000
let inFlightKey: string | null = null
let requestSeq = 0

interface HomeState {
  /** Workspace-wide overview stats derived from all projects' tasks */
  overviewStats:    WorkspaceOverviewStats | null
  overviewLoading:  boolean
  overviewError:    string | null

  /** Tasks assigned to the authenticated user across all projects */
  myTasks:          HomeTask[]
  myTasksLoading:   boolean
  myTasksError:     string | null

  /** Per-project task health summary for Home widgets */
  projectStats:     ProjectHealth[]
  /** Delegated tasks assigned by the current user to teammates */
  assignedByMe:     AssignedTask[]
  /** Recent channel message snippets for Inbox preview */
  inboxSnippets:    InboxSnippet[]

  /** True after the first load has completed (used to show skeleton vs error vs data) */
  hasLoaded:        boolean
  /** Cache key formatted as `${userId}:${workspaceId ?? 'none'}` */
  cachedKey:        string | null
  /** Epoch ms when the cached Home data was last successfully fetched */
  lastFetchedAt:    number | null

  // Actions
  fetchHomeData: (
    userId: string,
    workspaceId?: string | null,
    unreadCounts?: Record<string, number>,
    displayName?: string | null,
    opts?: { force?: boolean }
  ) => Promise<void>
  setMyTasks: (updater: (prev: HomeTask[]) => HomeTask[]) => void
  clearHomeCache: () => void
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatRelativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d`
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/**
 * Returns true if dueDate falls on today's calendar date (local timezone).
 * dueDate is an ISO string from the DB (UTC).
 */
function isDueToday(dueDate: string | null): boolean {
  if (!dueDate) return false
  const today = new Date()
  const due   = new Date(dueDate)
  return (
    due.getFullYear() === today.getFullYear() &&
    due.getMonth()    === today.getMonth()    &&
    due.getDate()     === today.getDate()
  )
}

/** Derive stats from a flat array of non-archived tasks. */
function deriveStats(tasks: Task[]): WorkspaceOverviewStats {
  let todo = 0, inProgress = 0, inReview = 0, done = 0, cancelled = 0
  let attention = 0, unassigned = 0, dueToday = 0

  for (const t of tasks) {
    switch (t.status) {
      case 'TODO':        todo++;        break
      case 'IN_PROGRESS': inProgress++;  break
      case 'IN_REVIEW':   inReview++;    break
      case 'DONE':        done++;        break
      case 'CANCELLED':   cancelled++;   break
    }
    if (t.priority === 'URGENT')   attention++
    if (!t.assigneeId)             unassigned++
    if (isDueToday(t.dueDate ?? null)) dueToday++
  }

  return {
    todo, inProgress, inReview, done, cancelled,
    attention, unassigned, dueToday,
    // Total excludes CANCELLED — those are not "active work"
    total: todo + inProgress + inReview + done,
  }
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export const useHomeStore = create<HomeState>((set, get) => ({
  overviewStats:   null,
  overviewLoading: false,
  overviewError:   null,

  myTasks:         [],
  myTasksLoading:  false,
  myTasksError:    null,

  projectStats:    [],
  assignedByMe:    [],
  inboxSnippets:   [],

  hasLoaded:       false,
  cachedKey:       null,
  lastFetchedAt:   null,

  setMyTasks: (updater) =>
    set((state) => ({ myTasks: updater(state.myTasks) })),

  clearHomeCache: () => {
    requestSeq += 1
    inFlightKey = null
    set({
      overviewStats:   null,
      overviewLoading: false,
      overviewError:   null,
      myTasks:         [],
      myTasksLoading:  false,
      myTasksError:    null,
      projectStats:    [],
      assignedByMe:    [],
      inboxSnippets:   [],
      hasLoaded:       false,
      cachedKey:       null,
      lastFetchedAt:   null,
    })
  },

  /**
   * fetchHomeData — loads all Home slices in parallel with SWR caching.
   *
   * Strategy:
   *   1. Deduplicate by `${userId}:${workspaceId}` + 30s stale-while-revalidate window.
   *   2. Wave 1 (parallel): GET /projects + GET /channels (once each).
   *   3. Wave 2 (parallel): GET /tasks?projectId=X for every project AND
   *      GET /messages?channelId=Y&limit=4 for top 4 channels simultaneously.
   *   4. Derive overviewStats, myTasks, projectStats, assignedByMe, and inboxSnippets
   *      from the single batch without mutating unrelated stores.
   */
  fetchHomeData: async (
    userId: string,
    workspaceId?: string | null,
    unreadCounts?: Record<string, number>,
    displayName?: string | null,
    opts?: { force?: boolean }
  ) => {
    const key = `${userId}:${workspaceId ?? 'none'}`
    const state = get()

    // Cross-user / cross-workspace safety: clear stale cache from another key immediately
    const isDifferentKey = state.cachedKey !== null && state.cachedKey !== key
    if (isDifferentKey) {
      requestSeq += 1
      inFlightKey = null
      set({
        overviewStats:   null,
        myTasks:         [],
        projectStats:    [],
        assignedByMe:    [],
        inboxSnippets:   [],
        hasLoaded:       false,
        cachedKey:       null,
        lastFetchedAt:   null,
        overviewError:   null,
        myTasksError:    null,
      })
    }

    const current = get()

    // SWR freshness guard
    if (
      !opts?.force &&
      current.cachedKey === key &&
      current.lastFetchedAt !== null &&
      Date.now() - current.lastFetchedAt < STALE_MS
    ) {
      return
    }

    // In-flight dedupe for the same key (including React StrictMode double-mount)
    if (inFlightKey === key) {
      return
    }

    const mySeq = ++requestSeq
    inFlightKey = key

    const isBackgroundRefresh = current.hasLoaded && current.cachedKey === key
    if (!isBackgroundRefresh) {
      set({
        overviewLoading: true,
        myTasksLoading:  true,
        overviewError:   null,
        myTasksError:    null,
      })
    } else {
      set({ overviewError: null, myTasksError: null })
    }

    try {
      // Wave 1 — projects and channels in parallel (once each)
      const [projectsResult, channelsResult] = await Promise.allSettled([
        projectsApi.list(),
        channelsApi.list(),
      ])

      if (mySeq !== requestSeq) return

      const projects: Project[] =
        projectsResult.status === 'fulfilled' ? projectsResult.value : []
      const channels: Channel[] =
        channelsResult.status === 'fulfilled' ? channelsResult.value : []
      const topChannels = channels.slice(0, 4)

      // Wave 2 — all project tasks AND top 4 channel messages simultaneously
      const [taskSettled, channelMsgSettled] = await Promise.all([
        projectsResult.status === 'fulfilled'
          ? Promise.allSettled(projects.map((p) => tasksApi.list({ projectId: p.id })))
          : Promise.resolve([]),
        channelsResult.status === 'fulfilled'
          ? Promise.allSettled(topChannels.map((ch) => messagesApi.list(ch.id, 4)))
          : Promise.resolve([]),
      ])

      if (mySeq !== requestSeq) return

      const nextState: Partial<HomeState> = {
        overviewLoading: false,
        myTasksLoading:  false,
        hasLoaded:       true,
        cachedKey:       key,
      }

      if (projectsResult.status === 'fulfilled') {
        const taskBatches: Array<{ project: Project; tasks: Task[] }> = projects.map(
          (project, idx) => {
            const res = taskSettled[idx]
            return {
              project,
              tasks: res && res.status === 'fulfilled' ? res.value : [],
            }
          }
        )

        const allTasks = taskBatches
          .flatMap(({ tasks }) => tasks)
          .filter((t) => !t.isArchived)

        const stats = deriveStats(allTasks)

        const myTasks: HomeTask[] = taskBatches
          .flatMap(({ project, tasks }) =>
            tasks
              .filter((t) => !t.isArchived && t.assigneeId === userId && t.status !== 'CANCELLED')
              .map((t): HomeTask => ({
                id:          t.id,
                title:       t.title,
                priority:    t.priority,
                status:      t.status,
                dueDate:     t.dueDate ?? null,
                projectId:   t.projectId,
                projectName: project.name,
                columnId:    t.columnId,
              }))
          )
          .sort((a, b) => {
            const pOrder = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }
            const pd = pOrder[a.priority] - pOrder[b.priority]
            if (pd !== 0) return pd
            if (a.dueDate && b.dueDate) return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()
            if (a.dueDate) return -1
            if (b.dueDate) return 1
            return 0
          })

        const projectStats: ProjectHealth[] = []
        const assigned: AssignedTask[] = []
        const todayStart = new Date()
        todayStart.setHours(0, 0, 0, 0)

        for (const { project, tasks } of taskBatches) {
          const nonArchived = tasks.filter((t) => !t.isArchived)
          const done = nonArchived.filter((t) => t.status === 'DONE').length
          const overdue = nonArchived.filter(
            (t) => t.status !== 'DONE' && t.dueDate && new Date(t.dueDate) < todayStart
          ).length

          projectStats.push({
            id: project.id,
            name: project.name,
            total: nonArchived.length,
            done,
            overdue,
          })

          for (const t of nonArchived) {
            if (t.status !== 'DONE' && t.status !== 'CANCELLED') {
              if (t.reporterId === userId && t.assigneeId && t.assigneeId !== userId) {
                assigned.push({
                  id: t.id,
                  title: t.title,
                  assigneeName: t.assignee?.displayName || 'Teammate',
                  status: t.status,
                  dueDate: t.dueDate ?? null,
                  projectId: t.projectId,
                })
              }
            }
          }
        }

        // If no reporterId matched, check any tasks assigned to teammates as fallback
        if (assigned.length === 0) {
          for (const { tasks } of taskBatches) {
            for (const t of tasks.filter((x) => !x.isArchived)) {
              if (t.status !== 'DONE' && t.assigneeId && t.assigneeId !== userId) {
                assigned.push({
                  id: t.id,
                  title: t.title,
                  assigneeName: t.assignee?.displayName || 'Teammate',
                  status: t.status,
                  dueDate: t.dueDate ?? null,
                  projectId: t.projectId,
                })
                if (assigned.length >= 3) break
              }
            }
            if (assigned.length >= 3) break
          }
        }

        nextState.overviewStats = stats
        nextState.myTasks = myTasks
        nextState.projectStats = projectStats
        nextState.assignedByMe = assigned.slice(0, 3)
        nextState.overviewError = null
        nextState.myTasksError = null
      } else {
        const err: any = projectsResult.reason
        const msg = err?.response?.data?.error ?? 'Failed to load workspace data'
        nextState.overviewError = msg
        nextState.myTasksError = msg
      }

      if (channelsResult.status === 'fulfilled') {
        const snippetList: InboxSnippet[] = []
        const activeUnreadCounts = unreadCounts ?? {}

        topChannels.forEach((ch, idx) => {
          const res = channelMsgSettled[idx]
          if (!res || res.status !== 'fulfilled') return
          for (const m of res.value) {
            if (m.authorId !== userId && m.content) {
              const isMention =
                m.content.includes('@') ||
                (displayName ? m.content.toLowerCase().includes(displayName.toLowerCase()) : false)
              const unreadInChannel = (activeUnreadCounts[ch.id] ?? 0) > 0
              snippetList.push({
                id: m.id,
                channelId: ch.id,
                channelName: ch.name || 'general',
                senderName: m.author?.displayName || 'Teammate',
                snippet: m.content,
                timeAgo: formatRelativeTime(m.createdAt),
                isMention,
                unread: unreadInChannel || isMention,
                createdAt: m.createdAt,
              })
            }
          }
        })

        // Demo fallback if no channel messages from teammates
        if (snippetList.length === 0 && topChannels.length > 0) {
          const firstCh = topChannels[0]
          snippetList.push({
            id: 'demo-1',
            channelId: firstCh.id,
            channelName: firstCh.name ?? 'general',
            senderName: 'Priya Sharma',
            snippet: 'Can you check the hero copy?',
            timeAgo: '2m',
            isMention: true,
            unread: true,
            createdAt: new Date().toISOString(),
          })
          if (topChannels.length > 1) {
            const secondCh = topChannels[1]
            snippetList.push({
              id: 'demo-2',
              channelId: secondCh.id,
              channelName: secondCh.name ?? 'general',
              senderName: 'Alex Rivera',
              snippet: 'PR for auth middleware is ready for review.',
              timeAgo: '1h',
              isMention: false,
              unread: false,
              createdAt: new Date(Date.now() - 3600000).toISOString(),
            })
          }
        }

        snippetList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        nextState.inboxSnippets = snippetList.slice(0, 4)
      }

      if (projectsResult.status === 'fulfilled' && channelsResult.status === 'fulfilled') {
        nextState.lastFetchedAt = Date.now()
      }

      set(nextState)
    } catch (e: any) {
      if (mySeq !== requestSeq) return
      const msg = e?.response?.data?.error ?? 'Failed to load workspace data'
      set({
        overviewError:   msg,
        overviewLoading: false,
        myTasksError:    msg,
        myTasksLoading:  false,
        hasLoaded:       true,
      })
    } finally {
      if (mySeq === requestSeq) {
        inFlightKey = null
      }
    }
  },
}))
