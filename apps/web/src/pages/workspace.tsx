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
import type { Task } from '@/types'
import { getAvatarColor, getInitials } from '@/lib/avatar'
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Folder,
  Hash,
  Plus,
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
// Helpers for Daily Command Center
// ---------------------------------------------------------------------------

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

const HOME_CARD_IDS = ['my-tasks', 'jump-back-in', 'inbox', 'project-health', 'assigned-by-me'] as const
type HomeCardId = (typeof HOME_CARD_IDS)[number]

function readCollapsedHomeCards(storageKey: string): Set<HomeCardId> {
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    const valid = new Set<string>(HOME_CARD_IDS)
    return new Set(parsed.filter((id): id is HomeCardId => typeof id === 'string' && valid.has(id)))
  } catch {
    return new Set()
  }
}

function writeCollapsedHomeCards(storageKey: string, collapsed: Set<HomeCardId>) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(Array.from(collapsed)))
  } catch {
    // ignore storage errors
  }
}

// ---------------------------------------------------------------------------
// DashboardPage — Daily Command Center (60/40 Asymmetric Blueprint)
// ---------------------------------------------------------------------------

export function DashboardPage() {
  const user = useAuthStore((s) => s.user)
  const workspaceId = useAuthStore((s) => s.tenant?.workspaceId ?? null)
  const navigate = useNavigate()

  // Stores
  const myTasks = useHomeStore((s) => s.myTasks)
  const projectStats = useHomeStore((s) => s.projectStats)
  const assignedByMe = useHomeStore((s) => s.assignedByMe)
  const inboxSnippets = useHomeStore((s) => s.inboxSnippets)
  const setMyTasks = useHomeStore((s) => s.setMyTasks)
  const fetchHomeData = useHomeStore((s) => s.fetchHomeData)

  const projects = useTaskStore((s) => s.projects)
  const fetchProjects = useTaskStore((s) => s.fetchProjects)
  const setActiveProject = useTaskStore((s) => s.setActiveProject)

  const channels = useChatStore((s) => s.channels)
  const unreadCounts = useChatStore((s) => s.unreadCounts)
  const setActiveChannel = useChatStore((s) => s.setActiveChannel)

  // Local UI state for inline task creation & per-workspace card collapse
  const collapsedStorageKey = `syncra_home_collapsed_${user?.id ?? 'anon'}_${workspaceId ?? 'none'}`
  const [collapsedCards, setCollapsedCards] = useState<Set<HomeCardId>>(() =>
    readCollapsedHomeCards(collapsedStorageKey)
  )
  const [isAddingTask, setIsAddingTask] = useState(false)
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [isSubmittingTask, setIsSubmittingTask] = useState(false)

  useEffect(() => {
    setCollapsedCards(readCollapsedHomeCards(collapsedStorageKey))
  }, [collapsedStorageKey])

  const toggleCard = (id: HomeCardId) => {
    const willCollapse = !collapsedCards.has(id)
    const next = new Set(collapsedCards)
    if (willCollapse) {
      next.add(id)
    } else {
      next.delete(id)
    }
    setCollapsedCards(next)
    writeCollapsedHomeCards(collapsedStorageKey, next)
    if (id === 'my-tasks' && willCollapse && isAddingTask) {
      setIsAddingTask(false)
      setNewTaskTitle('')
    }
  }

  // Load Home slices via SWR-cached store (deduped & parallelized)
  useEffect(() => {
    if (user?.id) {
      void fetchHomeData(
        user.id,
        workspaceId,
        useChatStore.getState().unreadCounts,
        user.displayName
      )
    }
    if (useTaskStore.getState().projects.length === 0) {
      void fetchProjects()
    }
  }, [user?.id, workspaceId, user?.displayName, fetchHomeData, fetchProjects])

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
  const overdueTasks = myTasks.filter((t) => {
    if (!t.dueDate) return false
    const d = new Date(t.dueDate)
    return !isNaN(d.getTime()) && d < todayStart
  })

  // 2. today: dueDate exists and falls on today's date
  const todayTasks = myTasks.filter((t) => {
    if (!t.dueDate) return false
    const d = new Date(t.dueDate)
    return !isNaN(d.getTime()) && d >= todayStart && d <= todayEnd
  })

  // 3. thisWeek: dueDate exists and is within the next 7 days (but not today)
  // + noDueDate: no dueDate — show under This week as lowest priority
  const thisWeekTasksWithDate = myTasks.filter((t) => {
    if (!t.dueDate) return false
    const d = new Date(t.dueDate)
    return !isNaN(d.getTime()) && d > todayEnd && d <= next7DaysEnd
  })

  const thisWeekTasksFurther = myTasks.filter((t) => {
    if (!t.dueDate) return false
    const d = new Date(t.dueDate)
    return !isNaN(d.getTime()) && d > next7DaysEnd
  })

  const noDueDateTasks = myTasks.filter((t) => !t.dueDate)

  const thisWeekTasks = [
    ...thisWeekTasksWithDate.sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime()),
    ...thisWeekTasksFurther.sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime()),
    ...noDueDateTasks,
  ]

  const openTasks = myTasks.filter((t) => t.status !== 'DONE' && t.status !== 'CANCELLED')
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
    setMyTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)))

    try {
      await tasksApi.update(task.id, { status: nextStatus })
    } catch {
      // Revert on failure
      setMyTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: task.status } : t)))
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

      setMyTasks((prev) => [newTaskItem, ...prev])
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

  const namedChannels = channels.filter(
    (c) => c.type !== 'DIRECT' && Boolean(c.name?.trim()) && !c.isArchived
  )
  const jumpMaxProjects = Math.min(projectStats.length, 2)
  const jumpMaxChannels = Math.min(namedChannels.length, 4 - jumpMaxProjects)
  const quickChannels = namedChannels.slice(jumpMaxChannels, jumpMaxChannels + 3)

  const myTasksCollapsed = collapsedCards.has('my-tasks')
  const jumpCollapsed = collapsedCards.has('jump-back-in')
  const inboxCollapsed = collapsedCards.has('inbox')
  const healthCollapsed = collapsedCards.has('project-health')
  const assignedCollapsed = collapsedCards.has('assigned-by-me')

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
      </div>

      {/* ── 2. 60/40 Asymmetric Command Grid ─────────────────────────────── */}
      <div className="home-command-grid">
        {/* ── Left Column (60% Width) — Execution & Continuity ─────────────── */}
        <div className="home-col-left">
          {/* A. MY TASKS (Hero Card) */}
          <div className={`home-card home-card--hero${myTasksCollapsed ? ' is-collapsed' : ''}`}>
            <div className="home-card-header">
              <button
                type="button"
                className="home-card-toggle home-card-title"
                aria-expanded={!myTasksCollapsed}
                aria-controls="home-card-body-my-tasks"
                onClick={() => toggleCard('my-tasks')}
              >
                <span>My tasks</span>
                <span className="home-card-badge">{openCount}</span>
                <ChevronDown size={15} strokeWidth={2} className="home-card-chevron" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="home-card-action"
                onClick={() => navigate('/workspace/tasks?view=my-tasks')}
              >
                View all →
              </button>
            </div>

            <div
              id="home-card-body-my-tasks"
              className="home-card-body"
              aria-hidden={myTasksCollapsed}
              inert={myTasksCollapsed || undefined}
            >
              <div className="home-card-body-inner">
                {/* Task list body */}
                {myTasks.length === 0 ? (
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
            </div>
          </div>

          {/* B. JUMP BACK IN */}
          <div className={`home-card${jumpCollapsed ? ' is-collapsed' : ''}`}>
            <div className="home-card-header">
              <button
                type="button"
                className="home-card-toggle home-card-title"
                aria-expanded={!jumpCollapsed}
                aria-controls="home-card-body-jump-back-in"
                onClick={() => toggleCard('jump-back-in')}
              >
                <span>Jump back in</span>
                <ChevronDown size={15} strokeWidth={2} className="home-card-chevron" aria-hidden="true" />
              </button>
            </div>

            <div
              id="home-card-body-jump-back-in"
              className="home-card-body"
              aria-hidden={jumpCollapsed}
              inert={jumpCollapsed || undefined}
            >
              <div className="home-card-body-inner">
                <div className="home-jump-grid">
                  {projectStats.slice(0, jumpMaxProjects).map((p) => (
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
                  {namedChannels.slice(0, jumpMaxChannels).map((c) => (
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
                  {projectStats.length === 0 && namedChannels.length === 0 && (
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', padding: '0.5rem 0' }}>
                      No active projects or channels yet.
                    </div>
                  )}
                </div>

                {/* Jump footer pills */}
                {quickChannels.length > 0 && (
                  <div className="home-jump-footer">
                    <span className="home-jump-footer-label">Quick channels:</span>
                    {quickChannels.map((c) => (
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
          </div>
        </div>

        {/* ── Right Column (40% Width) — Collaboration & Context ─────────────── */}
        <div className="home-col-right">
          {/* A. INBOX (Unread & Mentions) */}
          <div className={`home-card${inboxCollapsed ? ' is-collapsed' : ''}`}>
            <div className="home-card-header">
              <button
                type="button"
                className="home-card-toggle home-card-title"
                aria-expanded={!inboxCollapsed}
                aria-controls="home-card-body-inbox"
                onClick={() => toggleCard('inbox')}
              >
                <span>Inbox</span>
                {totalUnread > 0 && <span className="home-card-badge">{totalUnread} unread</span>}
                <ChevronDown size={15} strokeWidth={2} className="home-card-chevron" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="home-card-action"
                onClick={() => navigate('/workspace/chat')}
              >
                Open inbox →
              </button>
            </div>

            <div
              id="home-card-body-inbox"
              className="home-card-body"
              aria-hidden={inboxCollapsed}
              inert={inboxCollapsed || undefined}
            >
              <div className="home-card-body-inner">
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
                        : ''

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
                            {quotePreview && (
                              <div className="home-inbox-item-line2" title={item.snippet}>
                                {quotePreview}
                              </div>
                            )}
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
            </div>
          </div>

          {/* B. PROJECT HEALTH */}
          <div className={`home-card${healthCollapsed ? ' is-collapsed' : ''}`}>
            <div className="home-card-header">
              <button
                type="button"
                className="home-card-toggle home-card-title"
                aria-expanded={!healthCollapsed}
                aria-controls="home-card-body-project-health"
                onClick={() => toggleCard('project-health')}
              >
                <span>Project health</span>
                <ChevronDown size={15} strokeWidth={2} className="home-card-chevron" aria-hidden="true" />
              </button>
            </div>

            <div
              id="home-card-body-project-health"
              className="home-card-body"
              aria-hidden={healthCollapsed}
              inert={healthCollapsed || undefined}
            >
              <div className="home-card-body-inner">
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
                        const activeOpen = Math.max(0, p.total - p.done - p.overdue)
                        const overdueRatio = p.total > 0 ? p.overdue / p.total : 0

                        let statusText = 'On track'
                        let statusClass = 'on-track'
                        let reasonText = `${activeOpen} open ${activeOpen === 1 ? 'task' : 'tasks'}`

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
            </div>
          </div>

          {/* C. ASSIGNED BY ME */}
          <div className={`home-card home-card--quiet${assignedCollapsed ? ' is-collapsed' : ''}`}>
            <div className="home-card-header">
              <button
                type="button"
                className="home-card-toggle home-card-title"
                aria-expanded={!assignedCollapsed}
                aria-controls="home-card-body-assigned-by-me"
                onClick={() => toggleCard('assigned-by-me')}
              >
                <span>Assigned by me</span>
                <ChevronDown size={15} strokeWidth={2} className="home-card-chevron" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="home-card-action"
                onClick={() => navigate('/workspace/tasks?view=assigned-by-me')}
              >
                View all →
              </button>
            </div>

            <div
              id="home-card-body-assigned-by-me"
              className="home-card-body"
              aria-hidden={assignedCollapsed}
              inert={assignedCollapsed || undefined}
            >
              <div className="home-card-body-inner">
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
