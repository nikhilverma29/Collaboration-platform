import { create } from 'zustand'
import { projectsApi, tasksApi, boardsApi, subtasksApi, commentsApi } from '@/lib/tasks-api'
import { getSocket, connectSocket } from '@/lib/socket'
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

interface TaskState {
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
  fetchProjects:    () => Promise<void>
  setActiveProject: (projectId: string) => Promise<void>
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
export const useTaskStore = create<TaskState>((set, get) => ({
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
        return {
          tasksByColumn: {
            ...s.tasksByColumn,
            [task.columnId]: [...existing, task].sort((a, b) => a.position - b.position),
          },
        }
      })
    })

    const handleTaskUpsert = (payload: any) => {
      const task = (payload?.data ?? payload) as Task | undefined
      if (!task?.id || !task.columnId) return
      if (task.projectId !== get().activeProjectId) return

      set((s) => ({
        tasksByColumn: upsertTaskInColumns(s.tasksByColumn, task),
        selectedTask: s.selectedTask?.id === task.id ? task : s.selectedTask,
      }))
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
          selectedTask: s.selectedTask?.id === targetId ? null : s.selectedTask,
        }
      })
    })
  },

  // ── Projects ──────────────────────────────────────────────────────────────

  fetchProjects: async () => {
    set({ projectsLoading: true, projectsError: null })
    try {
      const projects = await projectsApi.list()
      set({ projects, projectsLoading: false })
    } catch (e: any) {
      set({ projectsLoading: false, projectsError: e?.response?.data?.error ?? 'Failed to load projects' })
    }
  },

  setActiveProject: async (projectId: string) => {
    set({ activeProjectId: projectId, columnsLoading: true, tasksByColumn: {} })
    try {
      const project = await projectsApi.getOne(projectId)
      const board   = project.boards?.[0] ?? null
      if (board) {
        const columns = await boardsApi.listColumns(board.id)
        const tasks   = await tasksApi.list({ projectId })
        set({
          activeBoard:    board,
          columns:        columns.sort((a, b) => a.position - b.position),
          tasksByColumn:  groupByColumn(tasks),
          columnsLoading: false,
          tasksLoading:   false,
        })
      } else {
        set({ activeBoard: null, columns: [], columnsLoading: false })
      }
    } catch {
      set({ columnsLoading: false })
    }
  },

  fetchTasks: async (projectId, filters) => {
    set({ tasksLoading: true, tasksError: null })
    try {
      const tasks = await tasksApi.list({ projectId, ...filters })
      set({ tasksByColumn: groupByColumn(tasks), tasksLoading: false })
    } catch (e: any) {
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
          return {
            tasksByColumn: {
              ...s.tasksByColumn,
              [col]: (s.tasksByColumn[col] ?? []).map((t) => (t.id === taskId ? task : t)),
            },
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
      const colList = s.tasksByColumn[task.columnId] ?? []
      if (colList.some((t) => t.id === task.id)) return s
      return {
        tasksByColumn: {
          ...s.tasksByColumn,
          [task.columnId]: [...colList, task].sort((a, b) => a.position - b.position),
        },
      }
    })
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
      if (oldColId !== newColId) {
        return {
          tasksByColumn: {
            ...s.tasksByColumn,
            [oldColId]: (s.tasksByColumn[oldColId] ?? []).filter((t) => t.id !== taskId),
            [newColId]: [...(s.tasksByColumn[newColId] ?? []), updated].sort((a, b) => a.position - b.position),
          },
          selectedTask: s.selectedTask?.id === taskId ? updated : s.selectedTask,
        }
      }
      return {
        tasksByColumn: {
          ...s.tasksByColumn,
          [newColId]: (s.tasksByColumn[newColId] ?? []).map((t) => (t.id === taskId ? updated : t)),
        },
        selectedTask: s.selectedTask?.id === taskId ? updated : s.selectedTask,
      }
    })
    return updated
  },

  moveTask: async (taskId, fromColumnId, toColumnId, position) => {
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
      return {
        tasksByColumn: {
          ...s.tasksByColumn,
          [fromColumnId]: fromList,
          [toColumnId]:   toList,
        },
        selectedTask: s.selectedTask?.id === taskId ? updated : s.selectedTask,
      }
    })
    // Persist and reconcile server task (columnId, position, status, assignee)
    try {
      const serverTask = await tasksApi.move(taskId, { columnId: toColumnId !== fromColumnId ? toColumnId : undefined, position })
      set((s) => ({
        tasksByColumn: {
          ...s.tasksByColumn,
          [serverTask.columnId]: (s.tasksByColumn[serverTask.columnId] ?? []).map((t) =>
            t.id === taskId ? serverTask : t
          ),
        },
        selectedTask: s.selectedTask?.id === taskId ? serverTask : s.selectedTask,
      }))
    } catch (err) {
      set({ tasksByColumn: prevTasksByColumn, selectedTask: prevSelectedTask })
      throw err
    }
  },

  deleteTask: async (taskId, columnId) => {
    const prevTasksByColumn = get().tasksByColumn
    const prevSelectedTask = get().selectedTask
    set((s) => ({
      tasksByColumn: {
        ...s.tasksByColumn,
        [columnId]: (s.tasksByColumn[columnId] ?? []).filter((t) => t.id !== taskId),
      },
    }))
    try {
      await tasksApi.delete(taskId)
      set((s) => ({
        selectedTask: s.selectedTask?.id === taskId ? null : s.selectedTask,
      }))
    } catch (err) {
      set({ tasksByColumn: prevTasksByColumn, selectedTask: prevSelectedTask })
      throw err
    }
  },

  selectTask: (task) => set({ selectedTask: task }),

  createProject: async (data) => {
    const project = await projectsApi.create(data)
    set((s) => ({ projects: [project, ...s.projects] }))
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
}))

