import { create } from 'zustand'
import { projectsApi, tasksApi, boardsApi, subtasksApi, commentsApi } from '@/lib/tasks-api'
import { getSocket, connectSocket } from '@/lib/socket'
import { useAuthStore } from '@/stores/auth-store'
import { useHomeStore } from './home-store'
import type { Project, Task, Board, Column, TaskStatus, CreateTaskInput, UpdateTaskInput } from '@/types'

// ---------------------------------------------------------------------------
// Subtask & Comment types
// ---------------------------------------------------------------------------

export interface TaskSubtask {
  id: string
  title: string
  done: boolean
}

export interface TaskComment {
  id: string
  authorId: string
  authorName: string
  content: string
  createdAt: string
  isSystem?: boolean
}

// ---------------------------------------------------------------------------
// Local storage helpers
// ---------------------------------------------------------------------------

function loadSubtasksFromStorage(taskId: string): TaskSubtask[] {
  try {
    const raw = localStorage.getItem(`task_subtasks_${taskId}`)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function saveSubtasksToStorage(taskId: string, subtasks: TaskSubtask[]) {
  try {
    localStorage.setItem(`task_subtasks_${taskId}`, JSON.stringify(subtasks))
  } catch {}
}

function loadCommentsFromStorage(taskId: string, fallback?: TaskComment): TaskComment[] {
  try {
    const raw = localStorage.getItem(`task_comments_${taskId}`)
    if (raw) return JSON.parse(raw)
  } catch {}
  return fallback ? [fallback] : []
}

function saveCommentsToStorage(taskId: string, comments: TaskComment[]) {
  try {
    localStorage.setItem(`task_comments_${taskId}`, JSON.stringify(comments))
  } catch {}
}

// ---------------------------------------------------------------------------
// State shape
// ---------------------------------------------------------------------------

interface ProjectCacheEntry {
  board: Board | null
  columns: Column[]
  tasksByColumn: Record<string, Task[]>
  fetchedAt: number
}

const PROJECTS_STALE_MS = 60_000
const PROJECT_DATA_STALE_MS = 30_000
let projectsInFlightKey: string | null = null
let projectDataInFlightKey: string | null = null
let projectsReqSeq = 0
let taskReqSeq = 0

function getCurrentWorkspaceId(): string | null {
  return useAuthStore.getState().tenant?.workspaceId ?? null
}

function mirrorProjectCache(
  projectCache: Record<string, ProjectCacheEntry>,
  projectId: string | null,
  tasksByColumn: Record<string, Task[]>
): Record<string, ProjectCacheEntry> {
  if (!projectId || !projectCache[projectId]) return projectCache
  return {
    ...projectCache,
    [projectId]: {
      ...projectCache[projectId],
      tasksByColumn,
    },
  }
}

interface TaskState {
  // Workspace-scoped cache metadata
  cachedWorkspaceId:     string | null
  projectsLastFetchedAt: number | null
  projectCache:          Record<string, ProjectCacheEntry>

  // Projects
  projects:         Project[]
  projectsLoading:  boolean
  projectsError:    string | null

  // Active project + board
  activeProjectId:  string | null
  activeBoard:      Board | null
  columns:          Column[]
  columnsLoading:   boolean

  // Tasks (keyed by columnId for quick lookup)
  tasksByColumn:    Record<string, Task[]>
  tasksLoading:     boolean
  tasksError:       string | null

  // Task detail panel / drawer
  selectedTask:     Task | null

  // Local subtasks and comments map
  subtasksByTask:   Record<string, TaskSubtask[]>
  commentsByTask:   Record<string, TaskComment[]>

  // Actions
  connectRealtime:  () => void
  clearTaskCache:   () => void
  fetchProjects:    (opts?: { force?: boolean }) => Promise<void>
  setActiveProject: (projectId: string, opts?: { force?: boolean }) => Promise<void>
  fetchTasks:       (projectId: string, filters?: { assigneeId?: string; priority?: string; status?: string }) => Promise<void>
  fetchTaskById:    (taskId: string) => Promise<Task | null>

  createTask:       (data: CreateTaskInput) => Promise<Task>
  updateTask:       (taskId: string, data: UpdateTaskInput) => Promise<Task>
  moveTask:         (taskId: string, fromColumnId: string, toColumnId: string, position: number) => Promise<void>
  deleteTask:       (taskId: string, columnId: string) => Promise<void>

  selectTask:       (task: Task | null) => void
  createProject:    (data: { name: string; description?: string }) => Promise<Project>

  // Subtasks actions
  getSubtasks:      (taskId: string) => TaskSubtask[]
  addSubtask:       (taskId: string, title: string) => TaskSubtask
  toggleSubtask:    (taskId: string, subtaskId: string) => void
  deleteSubtask:    (taskId: string, subtaskId: string) => void

  // Comments actions
  getComments:      (taskId: string, initialSysComment?: { authorId: string; authorName: string; createdAt: string }) => TaskComment[]
  addComment:       (taskId: string, comment: { authorId: string; authorName: string; content: string; isSystem?: boolean }) => TaskComment
}

// ---------------------------------------------------------------------------
// Helper: group tasks by columnId
// ---------------------------------------------------------------------------
function groupByColumn(tasks: Task[]): Record<string, Task[]> {
  const map: Record<string, Task[]> = {}
  for (const task of tasks) {
    if (!map[task.columnId]) map[task.columnId] = []
    map[task.columnId].push(task)
  }
  // Sort each column by position
  for (const colId in map) {
    map[colId].sort((a, b) => a.position - b.position)
  }
  return map
}

function upsertTaskInColumns(
  tasksByColumn: Record<string, Task[]>,
  task: Task
): Record<string, Task[]> {
  const next: Record<string, Task[]> = {}
  for (const [colId, list] of Object.entries(tasksByColumn)) {
    const filtered = list.filter((t) => t.id !== task.id)
    next[colId] =
      colId === task.columnId
        ? [...filtered, task].sort((a, b) => a.position - b.position)
        : filtered
  }
  if (!next[task.columnId]) {
    next[task.columnId] = [task]
  }
  return next
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------
export const useTaskStore = create<TaskState>((set, get) => {
  const ensureWorkspace = (workspaceId: string | null) => {
    const s = get()
    if (s.cachedWorkspaceId !== null && s.cachedWorkspaceId !== workspaceId) {
      projectsReqSeq += 1
      taskReqSeq += 1
      projectsInFlightKey = null
      projectDataInFlightKey = null
      set({
        cachedWorkspaceId: workspaceId,
        projectsLastFetchedAt: null,
        projectCache: {},
        projects: [],
        projectsLoading: false,
        projectsError: null,
        activeProjectId: null,
        activeBoard: null,
        columns: [],
        columnsLoading: false,
        tasksByColumn: {},
        tasksLoading: false,
        tasksError: null,
        selectedTask: null,
      })
    } else if (s.cachedWorkspaceId === null && workspaceId !== null) {
      set({ cachedWorkspaceId: workspaceId })
    }
  }

  return {
  cachedWorkspaceId:     null,
  projectsLastFetchedAt: null,
  projectCache:          {},

  projects:        [],
  projectsLoading: false,
  projectsError:   null,

  activeProjectId: null,
  activeBoard:     null,
  columns:         [],
  columnsLoading:  false,

  tasksByColumn:   {},
  tasksLoading:    false,
  tasksError:      null,

  selectedTask:    null,

  subtasksByTask:  {},
  commentsByTask:  {},

  clearTaskCache: () => {
    projectsReqSeq += 1
    taskReqSeq += 1
    projectsInFlightKey = null
    projectDataInFlightKey = null
    set({
      cachedWorkspaceId: null,
      projectsLastFetchedAt: null,
      projectCache: {},
      projects: [],
      projectsLoading: false,
      projectsError: null,
      activeProjectId: null,
      activeBoard: null,
      columns: [],
      columnsLoading: false,
      tasksByColumn: {},
      tasksLoading: false,
      tasksError: null,
      selectedTask: null,
    })
  },

  // ── Realtime ──────────────────────────────────────────────────────────────

  connectRealtime: () => {
    const socket = getSocket()
    connectSocket()

    socket.off('task:created')
    socket.off('task:updated')
    socket.off('task:moved')
    socket.off('task:deleted')

    socket.on('task:created', (payload: any) => {
      const task = (payload?.data ?? payload) as Task | undefined
      if (!task?.id || !task.columnId) return
      if (task.projectId !== get().activeProjectId) return

      set((s) => {
        const existing = s.tasksByColumn[task.columnId] ?? []
        if (existing.some((t) => t.id === task.id)) return s
        const nextTasksByColumn = {
          ...s.tasksByColumn,
          [task.columnId]: [...existing, task].sort((a, b) => a.position - b.position),
        }
        return {
          tasksByColumn: nextTasksByColumn,
          projectCache: mirrorProjectCache(s.projectCache, s.activeProjectId, nextTasksByColumn),
        }
      })
    })

    const handleTaskUpsert = (payload: any) => {
      const task = (payload?.data ?? payload) as Task | undefined
      if (!task?.id || !task.columnId) return
      if (task.projectId !== get().activeProjectId) return

      set((s) => {
        const nextTasksByColumn = upsertTaskInColumns(s.tasksByColumn, task)
        return {
          tasksByColumn: nextTasksByColumn,
          projectCache: mirrorProjectCache(s.projectCache, s.activeProjectId, nextTasksByColumn),
          selectedTask: s.selectedTask?.id === task.id ? task : s.selectedTask,
        }
      })
    }

    socket.on('task:updated', handleTaskUpsert)
    socket.on('task:moved', handleTaskUpsert)

    socket.on('task:deleted', (payload: any) => {
      const raw = payload?.data ?? payload
      const targetId: string | undefined = raw?.taskId ?? raw?.id
      if (!targetId) return

      set((s) => {
        let found = s.selectedTask?.id === targetId
        const next: Record<string, Task[]> = {}
        for (const [colId, list] of Object.entries(s.tasksByColumn)) {
          const filtered = list.filter((t) => t.id !== targetId)
          if (filtered.length !== list.length) found = true
          next[colId] = filtered
        }
        if (!found) return s
        return {
          tasksByColumn: next,
          projectCache: mirrorProjectCache(s.projectCache, s.activeProjectId, next),
          selectedTask: s.selectedTask?.id === targetId ? null : s.selectedTask,
        }
      })
    })
  },

  // ── Projects ──────────────────────────────────────────────────────────────

  fetchProjects: async (opts) => {
    const workspaceId = getCurrentWorkspaceId()
    const workspaceKey = workspaceId ?? 'none'
    ensureWorkspace(workspaceId)

    const current = get()
    if (
      !opts?.force &&
      current.cachedWorkspaceId === workspaceId &&
      current.projectsLastFetchedAt !== null &&
      Date.now() - current.projectsLastFetchedAt < PROJECTS_STALE_MS
    ) {
      return
    }

    if (projectsInFlightKey === workspaceKey) return

    const mySeq = ++projectsReqSeq
    projectsInFlightKey = workspaceKey

    const shouldShowLoading =
      current.projects.length === 0 || current.cachedWorkspaceId !== workspaceId
    if (shouldShowLoading) {
      set({ projectsLoading: true, projectsError: null })
    } else {
      set({ projectsError: null })
    }

    try {
      const projects = await projectsApi.list()
      if (mySeq !== projectsReqSeq || get().cachedWorkspaceId !== workspaceId) return
      set({
        projects,
        cachedWorkspaceId: workspaceId,
        projectsLastFetchedAt: Date.now(),
        projectsLoading: false,
      })
    } catch (e: any) {
      if (mySeq !== projectsReqSeq || get().cachedWorkspaceId !== workspaceId) return
      set({
        projectsLoading: false,
        projectsError: e?.response?.data?.error ?? 'Failed to load projects',
      })
    } finally {
      if (mySeq === projectsReqSeq && projectsInFlightKey === workspaceKey) {
        projectsInFlightKey = null
      }
    }
  },

  setActiveProject: async (projectId: string, opts) => {
    const workspaceId = getCurrentWorkspaceId()
    const workspaceKey = workspaceId ?? 'none'
    ensureWorkspace(workspaceId)

    const cached = get().projectCache[projectId]
    if (cached) {
      set({
        activeProjectId: projectId,
        activeBoard: cached.board,
        columns: cached.columns,
        tasksByColumn: cached.tasksByColumn,
        columnsLoading: false,
        tasksLoading: false,
      })

      if (!opts?.force && Date.now() - cached.fetchedAt < PROJECT_DATA_STALE_MS) {
        return
      }
    } else {
      set({
        activeProjectId: projectId,
        columnsLoading: true,
        tasksLoading: true,
        tasksByColumn: {},
      })
    }

    const inFlightKey = `${workspaceKey}:${projectId}`
    if (projectDataInFlightKey === inFlightKey) return

    const mySeq = ++taskReqSeq
    projectDataInFlightKey = inFlightKey

    try {
      // Run project details (includes boards[].columns) and tasks in parallel
      const [project, tasks] = await Promise.all([
        projectsApi.getOne(projectId),
        tasksApi.list({ projectId }),
      ])

      if (mySeq !== taskReqSeq || get().cachedWorkspaceId !== workspaceId) return

      const board = project.boards?.[0] ?? null
      const embeddedColumns = (board as (Board & { columns?: Column[] }) | null)?.columns
      const columns = board
        ? Array.isArray(embeddedColumns)
          ? [...embeddedColumns].sort((a, b) => a.position - b.position)
          : (await boardsApi.listColumns(board.id)).sort((a, b) => a.position - b.position)
        : []

      if (mySeq !== taskReqSeq || get().cachedWorkspaceId !== workspaceId) return

      const tasksByColumn = groupByColumn(tasks)
      const entry: ProjectCacheEntry = {
        board,
        columns,
        tasksByColumn,
        fetchedAt: Date.now(),
      }

      set((s) => {
        const nextCache = { ...s.projectCache, [projectId]: entry }
        if (s.activeProjectId !== projectId) {
          return { projectCache: nextCache }
        }
        return {
          projectCache: nextCache,
          activeBoard: board,
          columns,
          tasksByColumn,
          columnsLoading: false,
          tasksLoading: false,
        }
      })
    } catch {
      if (mySeq !== taskReqSeq || get().cachedWorkspaceId !== workspaceId) return
      if (get().activeProjectId === projectId) {
        set({ columnsLoading: false, tasksLoading: false })
      }
    } finally {
      if (mySeq === taskReqSeq && projectDataInFlightKey === inFlightKey) {
        projectDataInFlightKey = null
      }
    }
  },

  fetchTasks: async (projectId, filters) => {
    const workspaceId = get().cachedWorkspaceId
    const hasFilters = Boolean(
      filters && Object.values(filters).some((v) => v !== undefined && v !== '')
    )
    set({ tasksLoading: true, tasksError: null })
    try {
      const tasks = await tasksApi.list({ projectId, ...filters })
      if (get().cachedWorkspaceId !== workspaceId) return
      const grouped = groupByColumn(tasks)
      set((s) => ({
        tasksByColumn: s.activeProjectId === projectId ? grouped : s.tasksByColumn,
        projectCache: !hasFilters
          ? mirrorProjectCache(s.projectCache, projectId, grouped)
          : s.projectCache,
        tasksLoading: false,
      }))
    } catch (e: any) {
      if (get().cachedWorkspaceId !== workspaceId) return
      set({ tasksLoading: false, tasksError: e?.response?.data?.error ?? 'Failed to load tasks' })
    }
  },

  fetchTaskById: async (taskId: string) => {
    try {
      const task = await tasksApi.getOne(taskId)
      // Check if task exists in current columns, if not update or set
      set((s) => {
        const col = task.columnId
        const existing = (s.tasksByColumn[col] ?? []).find((t) => t.id === taskId)
        if (existing) {
          const nextTasksByColumn = {
            ...s.tasksByColumn,
            [col]: (s.tasksByColumn[col] ?? []).map((t) => (t.id === taskId ? task : t)),
          }
          return {
            tasksByColumn: nextTasksByColumn,
            projectCache: mirrorProjectCache(s.projectCache, s.activeProjectId, nextTasksByColumn),
          }
        }
        return s
      })
      return task
    } catch {
      return null
    }
  },

  // ── Task CRUD ─────────────────────────────────────────────────────────────

  createTask: async (data) => {
    const task = await tasksApi.create(data)
    set((s) => {
      if (task.projectId !== s.activeProjectId) {
        const cached = s.projectCache[task.projectId]
        if (!cached) return s
        const cachedCol = cached.tasksByColumn[task.columnId] ?? []
        if (cachedCol.some((t) => t.id === task.id)) return s
        return {
          projectCache: mirrorProjectCache(s.projectCache, task.projectId, {
            ...cached.tasksByColumn,
            [task.columnId]: [...cachedCol, task].sort((a, b) => a.position - b.position),
          }),
        }
      }
      const colList = s.tasksByColumn[task.columnId] ?? []
      if (colList.some((t) => t.id === task.id)) return s
      const nextTasksByColumn = {
        ...s.tasksByColumn,
        [task.columnId]: [...colList, task].sort((a, b) => a.position - b.position),
      }
      return {
        tasksByColumn: nextTasksByColumn,
        projectCache: mirrorProjectCache(s.projectCache, s.activeProjectId, nextTasksByColumn),
      }
    })
    useHomeStore.getState().markHomeStale()
    return task
  },

  updateTask: async (taskId, data) => {
    const updated = await tasksApi.update(taskId, data)
    set((s) => {
      // Find where task was originally
      let oldColId = updated.columnId
      for (const [colId, list] of Object.entries(s.tasksByColumn)) {
        if (list.some((t) => t.id === taskId)) {
          oldColId = colId
          break
        }
      }
      const newColId = updated.columnId
      const nextTasksByColumn =
        oldColId !== newColId
          ? {
              ...s.tasksByColumn,
              [oldColId]: (s.tasksByColumn[oldColId] ?? []).filter((t) => t.id !== taskId),
              [newColId]: [...(s.tasksByColumn[newColId] ?? []), updated].sort((a, b) => a.position - b.position),
            }
          : {
              ...s.tasksByColumn,
              [newColId]: (s.tasksByColumn[newColId] ?? []).map((t) => (t.id === taskId ? updated : t)),
            }
      return {
        tasksByColumn: nextTasksByColumn,
        projectCache: mirrorProjectCache(s.projectCache, s.activeProjectId, nextTasksByColumn),
        selectedTask: s.selectedTask?.id === taskId ? updated : s.selectedTask,
      }
    })
    useHomeStore.getState().markHomeStale()
    return updated
  },

  moveTask: async (taskId, fromColumnId, toColumnId, position) => {
    const targetWorkspaceId = get().cachedWorkspaceId
    const targetProjectId = get().activeProjectId
    const prevTasksByColumn = get().tasksByColumn
    const prevSelectedTask = get().selectedTask

    // Optimistic update (also infer status if moving to a recognized workflow column)
    set((s) => {
      const task = (s.tasksByColumn[fromColumnId] ?? []).find((t) => t.id === taskId)
      if (!task) return s
      const toCol = s.columns.find((c) => c.id === toColumnId)
      let nextStatus: TaskStatus = task.status
      if (toCol && toColumnId !== fromColumnId) {
        const lower = toCol.name.toLowerCase()
        if (lower.includes('to do') || lower.includes('todo') || lower.includes('backlog')) nextStatus = 'TODO'
        else if (lower.includes('progress') || lower.includes('doing') || lower.includes('active')) nextStatus = 'IN_PROGRESS'
        else if (lower.includes('review') || lower.includes('testing') || lower.includes('qa')) nextStatus = 'IN_REVIEW'
        else if (lower.includes('done') || lower.includes('complete') || lower.includes('finish')) nextStatus = 'DONE'
      }
      const updated = { ...task, columnId: toColumnId, position, status: nextStatus }
      const fromList = (s.tasksByColumn[fromColumnId] ?? []).filter((t) => t.id !== taskId)
      const toList   = toColumnId === fromColumnId ? fromList : [...(s.tasksByColumn[toColumnId] ?? [])]
      toList.push(updated)
      toList.sort((a, b) => a.position - b.position)
      const nextTasksByColumn = {
        ...s.tasksByColumn,
        [fromColumnId]: fromList,
        [toColumnId]:   toList,
      }
      return {
        tasksByColumn: nextTasksByColumn,
        projectCache: mirrorProjectCache(s.projectCache, s.activeProjectId, nextTasksByColumn),
        selectedTask: s.selectedTask?.id === taskId ? updated : s.selectedTask,
      }
    })
    // Persist and reconcile server task (columnId, position, status, assignee)
    try {
      const serverTask = await tasksApi.move(taskId, { columnId: toColumnId !== fromColumnId ? toColumnId : undefined, position })
      set((s) => {
        if (s.cachedWorkspaceId !== targetWorkspaceId) return s
        if (s.activeProjectId !== targetProjectId) {
          const cached = targetProjectId ? s.projectCache[targetProjectId] : undefined
          if (!cached) return s
          const reconciled = {
            ...cached.tasksByColumn,
            [serverTask.columnId]: (cached.tasksByColumn[serverTask.columnId] ?? []).map((t) =>
              t.id === taskId ? serverTask : t
            ),
          }
          return {
            projectCache: mirrorProjectCache(s.projectCache, targetProjectId, reconciled),
          }
        }
        const nextTasksByColumn = {
          ...s.tasksByColumn,
          [serverTask.columnId]: (s.tasksByColumn[serverTask.columnId] ?? []).map((t) =>
            t.id === taskId ? serverTask : t
          ),
        }
        return {
          tasksByColumn: nextTasksByColumn,
          projectCache: mirrorProjectCache(s.projectCache, s.activeProjectId, nextTasksByColumn),
          selectedTask: s.selectedTask?.id === taskId ? serverTask : s.selectedTask,
        }
      })
      useHomeStore.getState().markHomeStale()
    } catch (err) {
      set((s) => {
        if (s.cachedWorkspaceId !== targetWorkspaceId) return s
        return {
          projectCache: mirrorProjectCache(s.projectCache, targetProjectId, prevTasksByColumn),
          ...(s.activeProjectId === targetProjectId
            ? { tasksByColumn: prevTasksByColumn, selectedTask: prevSelectedTask }
            : {}),
        }
      })
      throw err
    }
  },

  deleteTask: async (taskId, columnId) => {
    const targetWorkspaceId = get().cachedWorkspaceId
    const targetProjectId = get().activeProjectId
    const prevTasksByColumn = get().tasksByColumn
    const prevSelectedTask = get().selectedTask
    set((s) => {
      const nextTasksByColumn = {
        ...s.tasksByColumn,
        [columnId]: (s.tasksByColumn[columnId] ?? []).filter((t) => t.id !== taskId),
      }
      return {
        tasksByColumn: nextTasksByColumn,
        projectCache: mirrorProjectCache(s.projectCache, s.activeProjectId, nextTasksByColumn),
      }
    })
    try {
      await tasksApi.delete(taskId)
      set((s) => ({
        selectedTask: s.selectedTask?.id === taskId ? null : s.selectedTask,
      }))
      useHomeStore.getState().markHomeStale()
    } catch (err) {
      set((s) => {
        if (s.cachedWorkspaceId !== targetWorkspaceId) return s
        return {
          projectCache: mirrorProjectCache(s.projectCache, targetProjectId, prevTasksByColumn),
          ...(s.activeProjectId === targetProjectId
            ? { tasksByColumn: prevTasksByColumn, selectedTask: prevSelectedTask }
            : {}),
        }
      })
      throw err
    }
  },

  selectTask: (task) => set({ selectedTask: task }),

  createProject: async (data) => {
    const project = await projectsApi.create(data)
    set((s) => ({
      projects: [project, ...s.projects],
      projectsLastFetchedAt: null,
    }))
    return project
  },

  // ── Subtasks Support (Resilient Cache-First) ─────────────────────────────

  getSubtasks: (taskId) => {
    const current = get().subtasksByTask[taskId]
    if (current) return current
    const loaded = loadSubtasksFromStorage(taskId)
    set((s) => ({
      subtasksByTask: { ...s.subtasksByTask, [taskId]: loaded },
    }))

    // Background asynchronous sync from PostgreSQL
    subtasksApi.list(taskId).then((serverSubtasks) => {
      if (Array.isArray(serverSubtasks)) {
        const mapped: TaskSubtask[] = serverSubtasks.map((st: any) => ({
          id: st.id,
          title: st.title,
          done: Boolean(st.done),
        }))
        set((s) => ({
          subtasksByTask: { ...s.subtasksByTask, [taskId]: mapped },
        }))
        saveSubtasksToStorage(taskId, mapped)
      }
    }).catch(() => {})

    return loaded
  },

  addSubtask: (taskId, title) => {
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const newSubtask: TaskSubtask = {
      id: tempId,
      title: title.trim(),
      done: false,
    }
    const current = get().getSubtasks(taskId)
    const updated = [...current, newSubtask]
    saveSubtasksToStorage(taskId, updated)
    set((s) => ({
      subtasksByTask: { ...s.subtasksByTask, [taskId]: updated },
    }))

    // Background sync to PostgreSQL; updates temporary ID upon success
    subtasksApi.create(taskId, title.trim()).then((created) => {
      if (created?.id) {
        set((s) => {
          const list = s.subtasksByTask[taskId] ?? []
          const synced = list.map((item) => (item.id === tempId ? { ...item, id: created.id } : item))
          saveSubtasksToStorage(taskId, synced)
          return {
            subtasksByTask: { ...s.subtasksByTask, [taskId]: synced },
          }
        })
      }
    }).catch(() => {})

    return newSubtask
  },

  toggleSubtask: (taskId, subtaskId) => {
    const current = get().getSubtasks(taskId)
    let nextDone = false
    const updated = current.map((s) => {
      if (s.id === subtaskId) {
        nextDone = !s.done
        return { ...s, done: nextDone }
      }
      return s
    })
    saveSubtasksToStorage(taskId, updated)
    set((s) => ({
      subtasksByTask: { ...s.subtasksByTask, [taskId]: updated },
    }))

    // If ID is synced with backend, persist to PostgreSQL
    if (!subtaskId.startsWith('temp-')) {
      subtasksApi.toggle(subtaskId, nextDone).catch(() => {})
    }
  },

  deleteSubtask: (taskId, subtaskId) => {
    const current = get().getSubtasks(taskId)
    const updated = current.filter((s) => s.id !== subtaskId)
    saveSubtasksToStorage(taskId, updated)
    set((s) => ({
      subtasksByTask: { ...s.subtasksByTask, [taskId]: updated },
    }))

    if (!subtaskId.startsWith('temp-')) {
      subtasksApi.delete(subtaskId).catch(() => {})
    }
  },

  // ── Comments Support (Resilient Cache-First) ─────────────────────────────

  getComments: (taskId, initialSysComment) => {
    const current = get().commentsByTask[taskId]
    if (current) return current
    const fallbackComment = initialSysComment ? {
      id: 'sys-init',
      authorId: initialSysComment.authorId,
      authorName: initialSysComment.authorName,
      content: 'created this task',
      createdAt: initialSysComment.createdAt,
      isSystem: true,
    } : undefined
    const loaded = loadCommentsFromStorage(taskId, fallbackComment)
    set((s) => ({
      commentsByTask: { ...s.commentsByTask, [taskId]: loaded },
    }))

    // Background asynchronous sync from PostgreSQL
    commentsApi.list(taskId).then((serverComments) => {
      if (Array.isArray(serverComments) && serverComments.length > 0) {
        const mapped: TaskComment[] = serverComments.map((c: any) => ({
          id: c.id,
          authorId: c.authorId,
          authorName: c.author?.displayName ?? 'Member',
          content: c.content,
          createdAt: c.createdAt,
          isSystem: Boolean(c.isSystem),
        }))
        set((s) => ({
          commentsByTask: { ...s.commentsByTask, [taskId]: mapped },
        }))
        saveCommentsToStorage(taskId, mapped)
      }
    }).catch(() => {})

    return loaded
  },

  addComment: (taskId, comment) => {
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const newComment: TaskComment = {
      id: tempId,
      authorId: comment.authorId,
      authorName: comment.authorName,
      content: comment.content,
      createdAt: new Date().toISOString(),
      isSystem: comment.isSystem,
    }
    const current = get().commentsByTask[taskId] ?? loadCommentsFromStorage(taskId)
    const updated = [...current, newComment]
    saveCommentsToStorage(taskId, updated)
    set((s) => ({
      commentsByTask: { ...s.commentsByTask, [taskId]: updated },
    }))

    // Background sync to PostgreSQL; updates ID and author name upon success
    commentsApi.create(taskId, comment.content, comment.isSystem).then((created) => {
      if (created?.id) {
        set((s) => {
          const list = s.commentsByTask[taskId] ?? []
          const synced = list.map((item) => (item.id === tempId ? {
            ...item,
            id: created.id,
            authorName: created.author?.displayName ?? item.authorName,
          } : item))
          saveCommentsToStorage(taskId, synced)
          return {
            commentsByTask: { ...s.commentsByTask, [taskId]: synced },
          }
        })
      }
    }).catch(() => {})

    return newComment
  },
  }
})

