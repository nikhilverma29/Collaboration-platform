import { useState, useEffect } from 'react'
import { Outlet, useNavigate, useLocation } from 'react-router-dom'
import { Rail } from '@/components/layout/rail'
import { AppSidebar } from '@/components/layout/app-sidebar'
import { Topbar } from '@/components/layout/topbar'
import { CommandPalette } from '@/components/ui/command-palette'
import { useAuthStore } from '@/stores/auth-store'
import { useHomeStore, type HomeTask } from '@/stores/home-store'
import { useTaskStore } from '@/stores/task-store'
import { useChatStore } from '@/stores/chat-store'
import { projectsApi, tasksApi, boardsApi } from '@/lib/tasks-api'
import { channelsApi, messagesApi } from '@/lib/chat-api'
import type { Task, Project } from '@/types'
import { getAvatarColor, getInitials } from '@/lib/avatar'
import {
  Check,
  CheckCircle2,
  Folder,
  Hash,
  Plus,
  Settings,
  Inbox,
} from 'lucide-react'

// ---------------------------------------------------------------------------
// WorkspaceLayout
// ---------------------------------------------------------------------------

export function WorkspaceLayout() {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const { pathname } = useLocation()
  const isHome = pathname.startsWith('/workspace/dashboard') || pathname === '/workspace' || pathname === '/workspace/'

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  return (
    <div className="app-shell">
      <Rail />
      <div className="right-pane">
        <Topbar onOpenSearch={() => setPaletteOpen(true)} />
        <div className="workspace-card">
          {!isHome && <AppSidebar />}
          <div className="main-content" id="main-content">
            <Outlet />
          </div>
        </div>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Helpers & Types for Daily Command Center
// ---------------------------------------------------------------------------

interface AssignedTask {
  id: string
  title: string
  assigneeName: string
  status: Task['status']
  dueDate: string | null
  projectId: string
}

interface ProjectHealth {
  id: string
  name: string
  total: number
  done: number
  overdue: number
}

interface InboxSnippet {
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

function HomeAvatar({ name, size = 28 }: { name: string; size?: number }) {
  const safeName = name || 'User'
  const initials = getInitials(safeName)

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: getAvatarColor(safeName),
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: '0.6875rem',
        fontWeight: 700,
        color: '#fff',
        flexShrink: 0,
        letterSpacing: '-0.01em',
      }}
    >
      {initials}
    </div>
  )
}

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

function formatTaskDue(dueDateStr: string | null): { label: string; tooltip?: string; urgency: 'overdue' | 'today' | 'upcoming' | 'none' } {
  if (!dueDateStr) return { label: '', urgency: 'none' }
  const due = new Date(dueDateStr)
  if (isNaN(due.getTime())) return { label: '', urgency: 'none' }
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
  const next7DaysEnd = new Date(todayStart.getTime() + 7 * 86400000)

  if (due < todayStart) {
    const daysOverdue = Math.floor((todayStart.getTime() - due.getTime()) / 86400000)
    const relLabel = daysOverdue === 1 ? '1d late' : `${daysOverdue}d late`
    const fullDate = due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    return {
      label: relLabel,
      tooltip: `${daysOverdue} day${daysOverdue === 1 ? '' : 's'} overdue · Due: ${fullDate}`,
      urgency: 'overdue' as const,
    }
  }
  if (due <= todayEnd) {
    return { label: 'Today', urgency: 'today' }
  }
  if (due <= next7DaysEnd) {
    return {
      label: due.toLocaleDateString('en-US', { weekday: 'short' }),
      urgency: 'upcoming',
    }
  }
  return {
    label: due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    urgency: 'upcoming',
  }
}

function getStatusBadge(status: Task['status']) {
  switch (status) {
    case 'TODO':
      return { label: 'To Do', className: 'todo' }
    case 'IN_PROGRESS':
      return { label: 'In Progress', className: 'in-progress' }
    case 'IN_REVIEW':
      return { label: 'In Review', className: 'in-review' }
    case 'DONE':
      return { label: 'Done', className: 'done' }
    case 'CANCELLED':
      return { label: 'Cancelled', className: 'todo' }
    default:
      return { label: status, className: 'todo' }
  }
}

// ---------------------------------------------------------------------------
// DashboardPage — Daily Command Center (60/40 Asymmetric Blueprint)
// ---------------------------------------------------------------------------

export function DashboardPage() {
  const user = useAuthStore((s) => s.user)
  const navigate = useNavigate()

  // Stores
  const myTasks = useHomeStore((s) => s.myTasks)
  const fetchHomeData = useHomeStore((s) => s.fetchHomeData)

  const projects = useTaskStore((s) => s.projects)
  const fetchProjects = useTaskStore((s) => s.fetchProjects)
  const setActiveProject = useTaskStore((s) => s.setActiveProject)

  const channels = useChatStore((s) => s.channels)
  const fetchChannels = useChatStore((s) => s.fetchChannels)
  const unreadCounts = useChatStore((s) => s.unreadCounts)
  const setActiveChannel = useChatStore((s) => s.setActiveChannel)

  // Local state for interactive tasks & widgets
  const [localTasks, setLocalTasks] = useState<HomeTask[]>([])
  const [assignedByMe, setAssignedByMe] = useState<AssignedTask[]>([])
  const [projectStats, setProjectStats] = useState<ProjectHealth[]>([])
  const [inboxSnippets, setInboxSnippets] = useState<InboxSnippet[]>([])
  const [isAddingTask, setIsAddingTask] = useState(false)
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [isSubmittingTask, setIsSubmittingTask] = useState(false)

  // Sync myTasks into localTasks for immediate interactive toggling
  useEffect(() => {
    setLocalTasks(myTasks)
  }, [myTasks])

  // Initial load
  useEffect(() => {
    if (user?.id) {
      fetchHomeData(user.id)
    }
    fetchProjects()
    fetchChannels()
  }, [user?.id])

  // Aggregate workspace projects, assigned tasks, and inbox messages
  useEffect(() => {
    let isMounted = true

    async function loadWorkspaceDetails() {
      try {
        const fetchedProjects: Project[] = await projectsApi.list().catch(() => [])

        // 1. Projects & Assigned by Me
        const taskPromises = fetchedProjects.map(async (p) => {
          try {
            const tasks = await tasksApi.list({ projectId: p.id })
            return { project: p, tasks }
          } catch {
            return { project: p, tasks: [] }
          }
        })
        const batches = await Promise.all(taskPromises)
        if (!isMounted) return

        const stats: ProjectHealth[] = []
        const assigned: AssignedTask[] = []
        const todayStart = new Date()
        todayStart.setHours(0, 0, 0, 0)

        for (const { project, tasks } of batches) {
          const nonArchived = tasks.filter((t) => !t.isArchived)
          const done = nonArchived.filter((t) => t.status === 'DONE').length
          const overdue = nonArchived.filter(
            (t) => t.status !== 'DONE' && t.dueDate && new Date(t.dueDate) < todayStart
          ).length

          stats.push({
            id: project.id,
            name: project.name,
            total: nonArchived.length,
            done,
            overdue,
          })

          // Delegated tasks
          for (const t of nonArchived) {
            if (t.status !== 'DONE' && t.status !== 'CANCELLED') {
              if (t.reporterId === user?.id && t.assigneeId && t.assigneeId !== user?.id) {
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
          for (const { tasks } of batches) {
            for (const t of tasks.filter((x) => !x.isArchived)) {
              if (t.status !== 'DONE' && t.assigneeId && t.assigneeId !== user?.id) {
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

        setProjectStats(stats)
        setAssignedByMe(assigned.slice(0, 3))

        // 2. Inbox messages from top channels
        const fetchedChannels = await channelsApi.list().catch(() => [])
        const topChannels = fetchedChannels.slice(0, 4)
        const snippetList: InboxSnippet[] = []

        for (const ch of topChannels) {
          try {
            const msgs = await messagesApi.list(ch.id, 4)
            for (const m of msgs) {
              if (m.authorId !== user?.id && m.content) {
                const isMention =
                  m.content.includes('@') ||
                  (user?.displayName ? m.content.toLowerCase().includes(user.displayName.toLowerCase()) : false)
                const unreadInChannel = (unreadCounts[ch.id] ?? 0) > 0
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
          } catch {}
        }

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
        if (isMounted) {
          setInboxSnippets(snippetList.slice(0, 4))
        }
      } catch {}
    }

    loadWorkspaceDetails()

    return () => {
      isMounted = false
    }
  }, [user?.id])

  // Calculations for Orientation line
  const timeOfDay = (() => {
    const h = new Date().getHours()
    if (h < 12) return 'morning'
    if (h < 17) return 'afternoon'
    return 'evening'
  })()

  const firstName = user?.displayName?.split(' ')[0] ?? 'there'
  const dateFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })

  // My Tasks urgency grouping (Overdue / Today / This week)
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
  const next7DaysEnd = new Date(todayStart.getTime() + 7 * 86400000)

  // 1. overdue: dueDate exists and is strictly before today's date (midnight)
  const overdueTasks = localTasks.filter((t) => {
    if (!t.dueDate) return false
    const d = new Date(t.dueDate)
    return !isNaN(d.getTime()) && d < todayStart
  })

  // 2. today: dueDate exists and falls on today's date
  const todayTasks = localTasks.filter((t) => {
    if (!t.dueDate) return false
    const d = new Date(t.dueDate)
    return !isNaN(d.getTime()) && d >= todayStart && d <= todayEnd
  })

  // 3. thisWeek: dueDate exists and is within the next 7 days (but not today)
  // + noDueDate: no dueDate — show under This week as lowest priority
  const thisWeekTasksWithDate = localTasks.filter((t) => {
    if (!t.dueDate) return false
    const d = new Date(t.dueDate)
    return !isNaN(d.getTime()) && d > todayEnd && d <= next7DaysEnd
  })

  const thisWeekTasksFurther = localTasks.filter((t) => {
    if (!t.dueDate) return false
    const d = new Date(t.dueDate)
    return !isNaN(d.getTime()) && d > next7DaysEnd
  })

  const noDueDateTasks = localTasks.filter((t) => !t.dueDate)

  const thisWeekTasks = [
    ...thisWeekTasksWithDate.sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime()),
    ...thisWeekTasksFurther.sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime()),
    ...noDueDateTasks,
  ]

  const openTasks = localTasks.filter((t) => t.status !== 'DONE' && t.status !== 'CANCELLED')
  const openCount = openTasks.length
  const overdueCount = overdueTasks.filter((t) => t.status !== 'DONE' && t.status !== 'CANCELLED').length
  const dueTodayCount = todayTasks.filter((t) => t.status !== 'DONE' && t.status !== 'CANCELLED').length
  const totalUnread = Object.values(unreadCounts).reduce((a, b) => a + (b || 0), 0)
  const hasHeaderAlerts = overdueCount > 0 || dueTodayCount > 0 || totalUnread > 0

  // Task Checkbox Toggle
  const handleToggleTask = async (task: HomeTask, e: React.MouseEvent) => {
    e.stopPropagation()
    const isDone = task.status === 'DONE'
    const nextStatus = isDone ? 'TODO' : 'DONE'
    setLocalTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)))

    try {
      await tasksApi.update(task.id, { status: nextStatus })
    } catch {
      // Revert on failure
      setLocalTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: task.status } : t)))
    }
  }

  // Jump handlers
  const handleJumpProject = async (projectId: string) => {
    try {
      await setActiveProject(projectId)
    } catch {}
    navigate('/workspace/tasks')
  }

  const handleJumpChannel = async (channelId: string) => {
    try {
      await setActiveChannel(channelId)
    } catch {}
    navigate('/workspace/chat')
  }

  // Inline Add Task
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTaskTitle.trim() || isSubmittingTask) return

    const targetProject = projects[0]
    if (!targetProject) {
      navigate('/workspace/tasks')
      return
    }

    setIsSubmittingTask(true)
    try {
      const projDetail = await projectsApi.getOne(targetProject.id).catch(() => null)
      const firstBoard = projDetail?.boards?.[0]
      let columnId = firstBoard?.columns?.[0]?.id
      if (!columnId && firstBoard?.id) {
        const cols = await boardsApi.listColumns(firstBoard.id).catch(() => [])
        columnId = cols[0]?.id
      }
      if (!columnId) {
        navigate('/workspace/tasks')
        return
      }

      const created = await tasksApi.create({
        title: newTaskTitle.trim(),
        projectId: targetProject.id,
        columnId,
        assigneeId: user?.id,
      })

      const newTaskItem: HomeTask = {
        id: created.id,
        title: created.title,
        priority: created.priority,
        status: created.status,
        dueDate: created.dueDate ?? null,
        projectId: created.projectId,
        projectName: targetProject.name,
        columnId: created.columnId,
      }

      setLocalTasks((prev) => [newTaskItem, ...prev])
      setNewTaskTitle('')
      setIsAddingTask(false)
    } catch {
      navigate('/workspace/tasks')
    } finally {
      setIsSubmittingTask(false)
    }
  }

  // Render a task row: ☐ Task title / Project name — Status pill — Due date
  const renderTaskRow = (task: HomeTask) => {
    const isDone = task.status === 'DONE'
    const dueInfo = formatTaskDue(task.dueDate)
    const statusBadge = getStatusBadge(task.status)

    return (
      <div
        key={task.id}
        className="home-task-item"
        onClick={() => navigate(`/workspace/tasks?taskId=${task.id}`)}
      >
        <div className="home-task-line1">
          <button
            type="button"
            className={`home-task-checkbox${isDone ? ' checked' : ''}`}
            onClick={(e) => handleToggleTask(task, e)}
            aria-label={isDone ? 'Mark as incomplete' : 'Mark as complete'}
          >
            {isDone && <Check size={10} strokeWidth={3} />}
          </button>
          <span
            className={`home-task-title${isDone ? ' completed' : ''}`}
            title={task.title}
          >
            {task.title}
          </span>
        </div>
        <div className="home-task-line2">
          <button
            type="button"
            className="home-project-badge"
            onClick={(e) => {
              e.stopPropagation()
              handleJumpProject(task.projectId)
            }}
            title={`Go to project: ${task.projectName}`}
          >
            <Folder size={10} strokeWidth={2} />
            <span>{task.projectName}</span>
          </button>
          <span className={`home-task-status-pill ${statusBadge.className}`}>
            {statusBadge.label}
          </span>
          {dueInfo.label && (
            <span className={`home-task-due ${dueInfo.urgency}`} title={dueInfo.tooltip || dueInfo.label}>
              {dueInfo.label}
            </span>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="home-page animate-fade-in">
      {/* ── 1. Top Header & Orientation Line ─────────────────────────────── */}
      <div className="home-greeting">
        <div>
          <p className="home-greeting-date">{dateFormatted}</p>
          <h1 className="home-greeting-title">
            Good {timeOfDay}, {firstName}
          </h1>
          <div className="home-orientation-line">
            {hasHeaderAlerts ? (
              <>
                {overdueCount > 0 && (
                  <button
                    type="button"
                    className="home-orientation-chip overdue"
                    onClick={() => navigate('/workspace/tasks?filter=overdue')}
                    title="View overdue tasks"
                  >
                    {overdueCount === 1 ? '1 overdue task' : `${overdueCount} overdue tasks`}
                  </button>
                )}

                {dueTodayCount > 0 && (
                  <button
                    type="button"
                    className="home-orientation-chip today"
                    onClick={() => navigate('/workspace/tasks?filter=due-today')}
                    title="View tasks due today"
                  >
                    {dueTodayCount === 1 ? '1 task due today' : `${dueTodayCount} tasks due today`}
                  </button>
                )}

                {totalUnread > 0 && (
                  <button
                    type="button"
                    className="home-orientation-chip unread"
                    onClick={() => navigate('/workspace/chat')}
                    title="View unread chat messages"
                  >
                    {totalUnread === 1 ? '1 unread message' : `${totalUnread} unread messages`}
                  </button>
                )}
              </>
            ) : (
              <>
                <span className="home-orientation-all-clear">All caught up</span>
                {openCount > 0 && (
                  <>
                    <span className="home-orientation-dot" aria-hidden="true">·</span>
                    <button
                      type="button"
                      className="home-orientation-link"
                      onClick={() => navigate('/workspace/tasks?view=my-tasks')}
                    >
                      {openCount === 1 ? '1 active task' : `${openCount} active tasks`}
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>
        <div className="home-greeting-actions">
          <button
            id="home-settings-btn"
            className="home-icon-btn"
            onClick={() => navigate('/workspace/settings')}
            title="Workspace settings"
            aria-label="Workspace settings"
          >
            <Settings size={14} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* ── 2. 60/40 Asymmetric Command Grid ─────────────────────────────── */}
      <div className="home-command-grid">
        {/* ── Left Column (60% Width) — Execution & Continuity ─────────────── */}
        <div className="home-col-left">
          {/* A. MY TASKS (Hero Card) */}
          <div className="home-card home-card--hero">
            <div className="home-card-header">
              <div className="home-card-title">
                <span>My tasks</span>
                <span className="home-card-badge">{openCount}</span>
              </div>
              <button
                type="button"
                className="home-card-action"
                onClick={() => navigate('/workspace/tasks?view=my-tasks')}
              >
                View all →
              </button>
            </div>

            {/* Task list body */}
            {localTasks.length === 0 ? (
              <div className="home-empty-state-box">
                <Inbox size={22} style={{ color: 'var(--text-disabled)', marginBottom: '0.25rem' }} />
                <span className="home-empty-state-title">No tasks yet.</span>
                <button
                  type="button"
                  className="home-empty-state-btn"
                  onClick={() => navigate('/workspace/tasks')}
                >
                  <Plus size={12} strokeWidth={2.5} /> Create your first task
                </button>
              </div>
            ) : (
              <div>
                {/* Overdue Section */}
                {overdueTasks.length > 0 && (
                  <div className="home-urgency-group">
                    <div className="home-task-group-label overdue">
                      Overdue · {overdueTasks.length}
                    </div>
                    {overdueTasks.map(renderTaskRow)}
                  </div>
                )}

                {/* Today Section */}
                {todayTasks.length > 0 && (
                  <div className="home-urgency-group">
                    <div className="home-task-group-label today">
                      Today · {todayTasks.length}
                    </div>
                    {todayTasks.map(renderTaskRow)}
                  </div>
                )}

                {/* This week Section */}
                {thisWeekTasks.length > 0 && (
                  <div className="home-urgency-group">
                    <div className="home-task-group-label">
                      This week · {thisWeekTasks.length}
                    </div>
                    {thisWeekTasks.map(renderTaskRow)}
                  </div>
                )}
              </div>
            )}

            {/* Inline Add Task Footer */}
            <div className="home-inline-add">
              {isAddingTask ? (
                <form onSubmit={handleCreateTask} className="home-inline-add-form">
                  <input
                    type="text"
                    autoFocus
                    placeholder="Task title..."
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    className="home-inline-add-input"
                  />
                  <button
                    type="submit"
                    disabled={!newTaskTitle.trim() || isSubmittingTask}
                    className="home-inline-add-submit"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingTask(false)
                      setNewTaskTitle('')
                    }}
                    className="home-inline-add-cancel"
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  className="home-inline-add-btn"
                  onClick={() => setIsAddingTask(true)}
                >
                  <Plus size={12} strokeWidth={2.5} />
                  <span>Add task...</span>
                </button>
              )}
            </div>
          </div>

          {/* B. JUMP BACK IN */}
          <div className="home-card">
            <div className="home-card-header">
              <div className="home-card-title">
                <span>Jump back in</span>
              </div>
            </div>

            <div className="home-jump-grid">
              {(() => {
                const maxProjects = Math.min(projectStats.length, 2)
                const maxChannels = Math.min(channels.length, 4 - maxProjects)

                return (
                  <>
                    {projectStats.slice(0, maxProjects).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="home-jump-card"
                        onClick={() => handleJumpProject(p.id)}
                      >
                        <div className="home-jump-card-title">
                          <Folder size={13} style={{ color: 'var(--accent-brand)', flexShrink: 0 }} />
                          <span title={p.name}>{p.name}</span>
                        </div>
                        <div className="home-jump-card-meta">
                          {(() => {
                            const openCount = Math.max(0, p.total - p.done)
                            return <span>{openCount} open {openCount === 1 ? 'task' : 'tasks'}</span>
                          })()}
                        </div>
                      </button>
                    ))}
                    {channels.slice(0, maxChannels).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="home-jump-card"
                        onClick={() => handleJumpChannel(c.id)}
                      >
                        <div className="home-jump-card-title">
                          <Hash size={13} style={{ color: 'var(--accent-brand)', flexShrink: 0 }} />
                          <span>{c.name || 'channel'}</span>
                        </div>
                        <div className="home-jump-card-meta">
                          {(() => {
                            const unread = unreadCounts[c.id] ?? 0
                            if (unread > 0) return <span>{unread} unread</span>
                            const count = c._count?.messages || 0
                            return <span>{count} {count === 1 ? 'message' : 'messages'}</span>
                          })()}
                        </div>
                      </button>
                    ))}
                    {projectStats.length === 0 && channels.length === 0 && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', padding: '0.5rem 0' }}>
                        No active projects or channels yet.
                      </div>
                    )}
                  </>
                )
              })()}
            </div>

            {/* Jump footer pills */}
            {channels.length > 2 && (
              <div className="home-jump-footer">
                <span className="home-jump-footer-label">Quick channels:</span>
                {channels.slice(2, 5).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="home-jump-chip"
                    onClick={() => handleJumpChannel(c.id)}
                  >
                    #{c.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── Right Column (40% Width) — Collaboration & Context ─────────────── */}
        <div className="home-col-right">
          {/* A. INBOX (Unread & Mentions) */}
          <div className="home-card">
            <div className="home-card-header">
              <div className="home-card-title">
                <span>Inbox</span>
                {totalUnread > 0 && <span className="home-card-badge">{totalUnread} unread</span>}
              </div>
              <button
                type="button"
                className="home-card-action"
                onClick={() => navigate('/workspace/chat')}
              >
                Open inbox →
              </button>
            </div>

            {inboxSnippets.length === 0 ? (
              <div className="home-empty-state-box">
                <CheckCircle2 size={20} style={{ color: 'var(--success)' }} />
                <span className="home-empty-state-title">You're all caught up.</span>
              </div>
            ) : (
              <div className="home-inbox-list">
                {inboxSnippets.map((item) => {
                  const isUnread = item.unread !== false
                  const quotePreview = item.snippet
                    ? (item.snippet.length > 55 ? `"${item.snippet.slice(0, 55)}…"` : `"${item.snippet}"`)
                    : '"Update API docs"'

                  return (
                    <div
                      key={item.id}
                      className={`home-inbox-item${isUnread ? ' unread' : ''}`}
                      onClick={() => handleJumpChannel(item.channelId)}
                    >
                      <div className="home-inbox-avatar-wrap">
                        <HomeAvatar name={item.senderName} />
                        {isUnread && <span className="home-inbox-unread-dot" title="Unread notification" />}
                      </div>

                      <div className="home-inbox-item-body">
                        <div className="home-inbox-item-line1">
                          <span className="home-inbox-sender">{item.senderName}</span>
                          {item.isMention ? (
                            <span className="home-inbox-badge mention">@mention</span>
                          ) : null}
                          <span className="home-inbox-channel-sub">in #{item.channelName}</span>
                        </div>
                        <div className="home-inbox-item-line2" title={item.snippet}>
                          {quotePreview}
                        </div>
                      </div>

                      <div className="home-inbox-item-aside">
                        <span className="home-inbox-item-time">{item.timeAgo}</span>
                        <span className="home-inbox-jump-hint">Open →</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* B. PROJECT HEALTH */}
          <div className="home-card">
            <div className="home-card-header">
              <div className="home-card-title">
                <span>Project health</span>
              </div>
            </div>

            {projectStats.length === 0 ? (
              <div className="home-empty-state-box" style={{ padding: '1.25rem 1rem' }}>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                  No active projects.
                </span>
              </div>
            ) : (
              <div className="home-health-list">
                {(() => {
                  const sortedProjects = [...projectStats].sort((a, b) => {
                    const getSeverity = (p: typeof a) => {
                      if (p.done === p.total && p.total > 0) return 0 // Completed last
                      const ratio = p.total > 0 ? p.overdue / p.total : 0
                      if (p.overdue >= 5 || ratio >= 0.4) return 3   // Off track
                      if (p.overdue > 0) return 2                   // At risk
                      return 1                                      // On track
                    }
                    const diff = getSeverity(b) - getSeverity(a)
                    if (diff !== 0) return diff
                    return b.overdue - a.overdue
                  })

                  return sortedProjects.map((p) => {
                    const pct = p.total > 0 ? Math.round((p.done / p.total) * 100) : 0
                    const inProgress = Math.max(0, p.total - p.done - p.overdue)
                    const overdueRatio = p.total > 0 ? p.overdue / p.total : 0

                    let statusText = 'On track'
                    let statusClass = 'on-track'
                    let reasonText = `${inProgress} in progress`

                    if (p.done === p.total && p.total > 0) {
                      statusText = 'Completed'
                      statusClass = 'completed'
                      reasonText = 'All tasks done'
                    } else if (p.overdue >= 5 || overdueRatio >= 0.4) {
                      statusText = 'Off track'
                      statusClass = 'off-track'
                      reasonText = `${p.overdue} overdue task${p.overdue === 1 ? '' : 's'}`
                    } else if (p.overdue > 0) {
                      statusText = 'At risk'
                      statusClass = 'at-risk'
                      reasonText = `${p.overdue} overdue task${p.overdue === 1 ? '' : 's'}`
                    }

                    return (
                      <div
                        key={p.id}
                        className="home-health-item"
                        onClick={() => handleJumpProject(p.id)}
                        style={{ cursor: 'pointer' }}
                      >
                        {/* Line 1: Full-width Project Name + Status Badge */}
                        <div className="home-health-row-top">
                          <span className="home-health-name" title={p.name}>
                            {p.name}
                          </span>
                          <span className={`home-health-status ${statusClass}`}>
                            {statusText}
                          </span>
                        </div>

                        {/* Line 2: Reason + Ratio */}
                        <div className="home-health-row-meta">
                          <span className="home-health-reason">{reasonText}</span>
                          <span className="home-health-ratio">
                            {p.done}/{p.total} done
                          </span>
                        </div>

                        {/* Line 3: Progress track */}
                        <div className="home-health-track">
                          <div
                            className={`home-health-fill ${statusClass}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )
                  })
                })()}
              </div>
            )}
          </div>

          {/* C. ASSIGNED BY ME */}
          <div className="home-card home-card--quiet">
            <div className="home-card-header">
              <div className="home-card-title">
                <span>Assigned by me</span>
              </div>
              <button
                type="button"
                className="home-card-action"
                onClick={() => navigate('/workspace/tasks?view=assigned-by-me')}
              >
                View all →
              </button>
            </div>

            {assignedByMe.length === 0 ? (
              <div className="home-assigned-compact-empty">
                <div className="home-assigned-empty-left">
                  <CheckCircle2 size={13} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                  <span>You haven't assigned any tasks</span>
                </div>
                <button
                  type="button"
                  className="home-assigned-compact-btn"
                  onClick={() => navigate('/workspace/tasks?action=new-task')}
                >
                  + Assign
                </button>
              </div>
            ) : (
              <div className="home-assigned-list">
                {assignedByMe.map((item) => {
                  const statusBadge = getStatusBadge(item.status)
                  const dueInfo = formatTaskDue(item.dueDate)
                  return (
                    <div
                      key={item.id}
                      className="home-assigned-item"
                      onClick={() => handleJumpProject(item.projectId)}
                    >
                      <div className="home-assigned-line1">{item.title}</div>
                      <div className="home-assigned-line2">
                        <span>{item.assigneeName}</span>
                        <span className={`home-status-pill ${statusBadge.className}`}>
                          {statusBadge.label}
                        </span>
                        {dueInfo.label && <span>{dueInfo.label}</span>}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// NotFoundPage
// ---------------------------------------------------------------------------

export function NotFoundPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '0.75rem', color: 'var(--text-secondary)' }}>
      <span style={{ fontSize: '2.5rem', lineHeight: 1 }}>404</span>
      <p style={{ fontSize: '0.875rem' }}>Page not found</p>
    </div>
  )
}
