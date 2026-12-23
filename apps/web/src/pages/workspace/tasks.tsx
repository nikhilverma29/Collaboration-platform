import { useEffect, useState, useRef, useMemo } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import {
  Plus, ChevronDown, X, Circle,
  AlertCircle, ArrowUp, Minus, CheckCircle2, Clock,
  MoreHorizontal, Loader2, FolderOpen, MessageSquare,
  Search, SlidersHorizontal, ArrowUpDown, RotateCcw, Check, Flag,
  CheckSquare, Tag, Calendar, ChevronLeft, ChevronRight,
} from 'lucide-react'
import { useTaskStore } from '@/stores/task-store'
import { useChatStore } from '@/stores/chat-store'
import { useAuthStore } from '@/stores/auth-store'
import { useUIStore } from '@/stores/ui-store'
import { useBreadcrumbStore } from '@/stores/breadcrumb-store'
import { useWorkspaceDataStore } from '@/stores/workspace-data-store'
import type { WorkspaceMember } from '@/lib/settings-api'
import { TaskDetailDrawer } from '@/components/tasks/task-detail-drawer'
import { getAvatarColor, getInitials } from '@/lib/avatar'
import { formatTaskCode } from '@/lib/task-code'
import { getTagColor, getTaskTags, parseTags, type Task, type TaskPriority, type TaskStatus, type Column, type Project } from '@/types'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

type SortOption = 'default' | 'dueDate' | 'priority' | 'alphabetical' | 'createdAt'

const SORT_OPTIONS: { key: SortOption; label: string }[] = [
  { key: 'default', label: 'Default' },
  { key: 'dueDate', label: 'Due Date' },
  { key: 'priority', label: 'Priority' },
  { key: 'alphabetical', label: 'A-Z' },
  { key: 'createdAt', label: 'Recently Created' },
]

const PRIORITY_ORDER: TaskPriority[] = ['URGENT', 'HIGH', 'MEDIUM', 'LOW']
const EMPTY_MEMBERS: WorkspaceMember[] = []
const STATUS_ORDER: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE']

const PRIORITY_CONFIG: Record<TaskPriority, { label: string; color: string; icon: React.ElementType }> = {
  URGENT: { label: 'Urgent', color: 'var(--error)',           icon: AlertCircle },
  HIGH:   { label: 'High',   color: 'var(--priority-high)',   icon: ArrowUp },
  MEDIUM: { label: 'Medium', color: 'var(--priority-medium)', icon: Minus },
  LOW:    { label: 'Low',    color: 'var(--priority-low)',    icon: Flag },
}

const STATUS_CONFIG: Record<TaskStatus, { label: string; color: string; icon: React.ElementType }> = {
  TODO:        { label: 'To Do',       color: 'var(--text-tertiary)',    icon: Circle },
  IN_PROGRESS: { label: 'In Progress', color: 'var(--accent-brand)',     icon: Clock },
  IN_REVIEW:   { label: 'In Review',   color: '#6366f1',                 icon: Circle },
  DONE:        { label: 'Done',        color: 'var(--success)',          icon: CheckCircle2 },
  CANCELLED:   { label: 'Cancelled',   color: 'var(--text-disabled)',    icon: X },
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function inferStatusFromColumnName(name: string): TaskStatus | undefined {
  const lower = name.toLowerCase()
  if (lower.includes('to do') || lower.includes('todo') || lower.includes('backlog')) return 'TODO'
  if (lower.includes('progress') || lower.includes('doing') || lower.includes('active')) return 'IN_PROGRESS'
  if (lower.includes('review') || lower.includes('testing') || lower.includes('qa')) return 'IN_REVIEW'
  if (lower.includes('done') || lower.includes('complete') || lower.includes('finish')) return 'DONE'
  return undefined
}

function isDoneColumnName(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.includes('done') || lower.includes('complete') || lower.includes('finish')
}

function PriorityBadge({ priority }: { priority: TaskPriority }) {
  const cfg = PRIORITY_CONFIG[priority]
  const Icon = cfg.icon
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: '0.1875rem',
      fontSize: '11.5px', fontWeight: 600, letterSpacing: '0.01em',
      padding: 0, background: 'transparent', color: cfg.color,
      opacity: 0.9,
    }}>
      <Icon size={10} strokeWidth={2.5} />
      {cfg.label}
    </span>
  )
}

function DueDateBadge({ dueDate, done }: { dueDate: string; done: boolean }) {
  const d = new Date(dueDate)
  const now = new Date()
  const overdue = !done && d < now
  const today   = !done && d.toDateString() === now.toDateString()
  const color   = done
    ? 'var(--text-disabled)'
    : overdue
    ? 'var(--error)'
    : today
    ? 'var(--priority-high)'
    : 'var(--text-tertiary)'
  return (
    <span style={{ fontSize: '12px', fontWeight: 500, color, opacity: overdue ? 0.85 : 1 }}>
      {d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
    </span>
  )
}

function UserAvatar({ initials, name, size = 20 }: { initials?: string; name?: string; size?: number }) {
  const text = initials || getInitials(name)
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%',
      background: getAvatarColor(name),
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: Math.max(10, Math.round(size * 0.44)), fontWeight: 700, color: '#fff',
      flexShrink: 0, letterSpacing: '-0.01em', lineHeight: 1,
    }}>
      {text}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Task Card (Kanban)
// ---------------------------------------------------------------------------

function TaskCard({
  task,
  project,
  isDoneColumn,
  onSelect,
  onToggleComplete,
  isDragging,
  dropTargetEdge,
  onDragStart,
  onDragEnd,
  onDragOverCard,
  onDropCard,
}: {
  task: Task
  project?: Project | null
  isDoneColumn?: boolean
  onSelect: (t: Task) => void
  onToggleComplete: (task: Task, currentlyDone: boolean) => void
  isDragging?: boolean
  dropTargetEdge?: 'top' | 'bottom' | null
  onDragStart: (taskId: string) => void
  onDragEnd: () => void
  onDragOverCard: (taskId: string, edge: 'top' | 'bottom') => void
  onDropCard: (taskId: string) => void
}) {
  const done = task.status === 'DONE' || task.status === 'CANCELLED' || Boolean(isDoneColumn)
  const assigneeInitials = task.assignee?.displayName
    ?.split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase() ?? '?'
  const taskCode = formatTaskCode(task, project)

  const subtasks = useTaskStore((s) => s.subtasksByTask[task.id]) ?? []
  const subtaskDone = subtasks.filter((s) => s.done).length
  const subtaskTotal = subtasks.length

  const comments = useTaskStore((s) => s.commentsByTask[task.id]) ?? []
  const parsed = parseTags(task.labels)
  const tags = parsed.length > 0 ? parsed : getTaskTags(task)
  const visibleTags = tags.length > 3 ? tags.slice(0, 2) : tags
  const overflow = tags.length > 3 ? tags.slice(2) : []
  const showPriority = !done && (task.priority === 'URGENT' || task.priority === 'HIGH')
  const showMetaTagsRow = showPriority || tags.length > 0

  return (
    <div
      className={`task-card${done ? ' is-done' : ''}${isDragging ? ' is-dragging' : ''}${
        dropTargetEdge === 'top' ? ' drop-target-top' : dropTargetEdge === 'bottom' ? ' drop-target-bottom' : ''
      }`}
      onClick={() => onSelect(task)}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', task.id)
        e.dataTransfer.effectAllowed = 'move'
        onDragStart(task.id)
      }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const rect = e.currentTarget.getBoundingClientRect()
        const isTop = (e.clientY - rect.top) < (rect.height / 2)
        onDragOverCard(task.id, isTop ? 'top' : 'bottom')
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onDropCard(task.id)
      }}
    >
      {/* Row 1: completion checkbox + title + hover menu */}
      <div className="task-card-top">
        <button
          type="button"
          className={`task-status-btn${done ? ' checked' : ''}`}
          title={done ? 'Mark incomplete' : 'Mark complete'}
          aria-label={done ? 'Mark incomplete' : 'Mark complete'}
          onClick={(e) => {
            e.stopPropagation()
            onToggleComplete(task, done)
          }}
        >
          {done && <Check size={10} strokeWidth={3} />}
        </button>
        <p className={`task-card-title${done ? ' done' : ''}`}>{task.title}</p>
        <button
          type="button"
          className="task-card-menu-btn"
          onClick={(e) => { e.stopPropagation(); onSelect(task) }}
          title="Task details"
        >
          <MoreHorizontal size={13} strokeWidth={1.75} />
        </button>
      </div>

      {/* Row 2 (optional): inline priority + color-coded tags */}
      {showMetaTagsRow && (
        <div className="task-card-meta-tags">
          {showPriority && <PriorityBadge priority={task.priority} />}
          {visibleTags.map((tag) => {
            const color = getTagColor(tag)
            return (
              <span key={tag} className="task-tag-badge">
                <span className="task-tag-dot" style={{ backgroundColor: color.text }} />
                <span>{tag}</span>
              </span>
            )
          })}
          {overflow.length > 0 && (
            <span
              className="task-tag-badge overflow"
              title={overflow.join(', ')}
            >
              +{overflow.length}
            </span>
          )}
        </div>
      )}

      {/* Footer: assignee + due date */}
      <div className="task-card-footer">
        <span className="task-card-id">{taskCode}</span>
        <div style={{ flex: 1 }} />
        {subtaskTotal > 0 && (
          <span
            className="task-card-meta-badge"
            title={`${subtaskDone} of ${subtaskTotal} subtasks done`}
            style={{ color: subtaskDone === subtaskTotal ? 'var(--success)' : 'var(--text-tertiary)' }}
          >
            <CheckSquare size={9} strokeWidth={2.5} />
            {subtaskDone}/{subtaskTotal}
          </span>
        )}
        {comments.length > 0 && (
          <span
            className="task-card-meta-badge"
            title={`${comments.length} comment${comments.length === 1 ? '' : 's'}`}
            style={{ color: 'var(--text-tertiary)' }}
          >
            <MessageSquare size={9} strokeWidth={2} />
            {comments.length}
          </span>
        )}
        {task.assignee && (
          <UserAvatar initials={assigneeInitials} name={task.assignee.displayName} size={18} />
        )}
        {task.dueDate && <DueDateBadge dueDate={task.dueDate} done={done} />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Kanban Column
// ---------------------------------------------------------------------------

function KanbanColumn({
  column,
  project,
  tasks,
  onAddTask,
  onSelectTask,
  onToggleComplete,
  isFiltered,
  draggedTaskId,
  dragOverTarget,
  isDragOverCol,
  onDragStartTask,
  onDragEndTask,
  onDragOverCard,
  onDropOnCard,
  onDragOverCol,
  onDropOnCol,
}: {
  column: Column
  project?: Project | null
  tasks: Task[]
  onAddTask: (columnId: string) => void
  onSelectTask: (t: Task) => void
  onToggleComplete: (task: Task, currentlyDone: boolean) => void
  isFiltered?: boolean
  draggedTaskId: string | null
  dragOverTarget: { taskId: string; edge: 'top' | 'bottom' } | null
  isDragOverCol: boolean
  onDragStartTask: (taskId: string) => void
  onDragEndTask: () => void
  onDragOverCard: (colId: string, taskId: string, edge: 'top' | 'bottom') => void
  onDropOnCard: (colId: string, taskId: string) => void
  onDragOverCol: (colId: string) => void
  onDropOnCol: (colId: string) => void
}) {
  const isDoneColumn = isDoneColumnName(column.name)

  return (
    <div className={`kanban-column${isDragOverCol ? ' is-drag-over' : ''}`}>
      {/* Column header */}
      <div className="kanban-col-header">
        <span className="kanban-col-name">{column.name}</span>
        <span className="kanban-col-count">{tasks.length}</span>
        <div style={{ flex: 1 }} />
        <button
          type="button"
          className="kanban-col-add-btn"
          onClick={() => onAddTask(column.id)}
          title="Add task"
        >
          <Plus size={12} strokeWidth={2.5} />
        </button>
      </div>

      {/* Task cards */}
      <div
        className="kanban-col-body"
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          onDragOverCol(column.id)
        }}
        onDrop={(e) => {
          e.preventDefault()
          onDropOnCol(column.id)
        }}
      >
        {tasks.map(task => (
          <TaskCard
            key={task.id}
            task={task}
            project={project}
            isDoneColumn={isDoneColumn}
            onSelect={onSelectTask}
            onToggleComplete={onToggleComplete}
            isDragging={draggedTaskId === task.id}
            dropTargetEdge={dragOverTarget?.taskId === task.id ? dragOverTarget.edge : null}
            onDragStart={onDragStartTask}
            onDragEnd={onDragEndTask}
            onDragOverCard={(taskId, edge) => onDragOverCard(column.id, taskId, edge)}
            onDropCard={(taskId) => onDropOnCard(column.id, taskId)}
          />
        ))}
        {tasks.length === 0 && (
          <div className="kanban-col-empty">{isFiltered ? 'No matching tasks' : 'No tasks'}</div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Local-timezone date helpers (CreateTaskModal)
// ---------------------------------------------------------------------------

const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const

function toLocalDateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function parseLocalDateKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  const date = new Date(y, m - 1, d)
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    return null
  }
  return date
}

function formatDueDateTrigger(key: string): string {
  const d = parseLocalDateKey(key)
  if (!d) return 'No due date'
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function toLocalNoonIso(key: string): string | undefined {
  const d = parseLocalDateKey(key)
  if (!d) return undefined
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0).toISOString()
}

// ---------------------------------------------------------------------------
// Create Task Modal
// ---------------------------------------------------------------------------

function CreateTaskModal({ projectId, columnId, columns, onClose, onCreated }: {
  projectId: string
  columnId: string
  columns: Column[]
  onClose: () => void
  onCreated: () => void
}) {
  const { createTask } = useTaskStore()
  const [title,       setTitle]       = useState('')
  const [description, setDescription] = useState('')
  const [priority,    setPriority]    = useState<TaskPriority>('MEDIUM')
  const [colId,       setColId]       = useState(columnId)
  const [dueDate,     setDueDate]     = useState('')
  const [loading,     setLoading]     = useState(false)
  const [error,       setError]       = useState<string | null>(null)
  const [openPicker,  setOpenPicker]  = useState<'column' | 'priority' | 'dueDate' | null>(null)
  const [viewMonth,   setViewMonth]   = useState<{ year: number; month: number }>(() => {
    const today = new Date()
    return { year: today.getFullYear(), month: today.getMonth() }
  })
  const titleRef = useRef<HTMLInputElement>(null)
  const pickerRowRef = useRef<HTMLDivElement>(null)

  useEffect(() => { setTimeout(() => titleRef.current?.focus(), 50) }, [])

  useEffect(() => {
    if (!openPicker) return
    const handleMouseDown = (e: MouseEvent) => {
      if (pickerRowRef.current && !pickerRowRef.current.contains(e.target as Node)) {
        setOpenPicker(null)
      }
    }
    document.addEventListener('mousedown', handleMouseDown)
    return () => document.removeEventListener('mousedown', handleMouseDown)
  }, [openPicker])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (openPicker !== null) {
        e.preventDefault()
        e.stopPropagation()
        setOpenPicker(null)
      } else {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [openPicker, onClose])

  const selectedCol = columns.find(c => c.id === colId) ?? columns[0]
  const selectedPriority = PRIORITY_CONFIG[priority]
  const SelectedPriorityIcon = selectedPriority.icon
  const todayKey = toLocalDateKey(new Date())

  const calendarDays = useMemo(() => {
    const firstDayOfWeek = new Date(viewMonth.year, viewMonth.month, 1).getDay()
    const cells: Array<{ key: string; date: Date; day: number; inMonth: boolean }> = []
    for (let i = 0; i < 42; i++) {
      const date = new Date(viewMonth.year, viewMonth.month, 1 - firstDayOfWeek + i)
      cells.push({
        key: toLocalDateKey(date),
        date,
        day: date.getDate(),
        inMonth: date.getMonth() === viewMonth.month,
      })
    }
    return cells
  }, [viewMonth.year, viewMonth.month])

  const viewMonthLabel = new Date(viewMonth.year, viewMonth.month, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  })

  const shiftMonth = (delta: number) => {
    setViewMonth((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1)
      return { year: next.getFullYear(), month: next.getMonth() }
    })
  }

  const toggleDatePicker = () => {
    if (openPicker === 'dueDate') {
      setOpenPicker(null)
      return
    }
    const base = parseLocalDateKey(dueDate) ?? new Date()
    setViewMonth({ year: base.getFullYear(), month: base.getMonth() })
    setOpenPicker('dueDate')
  }

  const submit = async () => {
    if (!title.trim()) { setError('Title is required'); return }
    setLoading(true); setError(null)
    try {
      await createTask({
        projectId, columnId: colId, title: title.trim(),
        description: description || undefined,
        priority,
        dueDate: dueDate ? toLocalNoonIso(dueDate) : undefined,
      })
      onCreated()
      onClose()
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'Failed to create task')
      setLoading(false)
    }
  }

  return (
    <>
      <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim-backdrop)', zIndex: 300, backdropFilter: 'blur(3px)' }} onClick={onClose} />
      <div className="modal" role="dialog" aria-label="Create task" style={{ zIndex: 301 }}>
        <div className="modal-header">
          <span className="modal-title">New Task</span>
          <button type="button" className="modal-close" onClick={onClose}><X size={14} strokeWidth={2} /></button>
        </div>

        <div className="modal-body">
          <input
            ref={titleRef}
            className="modal-input"
            placeholder="Task title…"
            value={title}
            onChange={e => setTitle(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && submit()}
          />

          <textarea
            className="modal-textarea"
            placeholder="Description (optional)"
            value={description}
            onChange={e => setDescription(e.target.value)}
            rows={3}
          />

          <div className="modal-row" ref={pickerRowRef}>
            {/* Column picker */}
            <div className="modal-field">
              <label className="modal-label" htmlFor="create-task-col">Column</label>
              <button
                id="create-task-col"
                type="button"
                className={`modal-picker-trigger${openPicker === 'column' ? ' open' : ''}`}
                aria-haspopup="listbox"
                aria-expanded={openPicker === 'column'}
                onClick={() => setOpenPicker(p => (p === 'column' ? null : 'column'))}
              >
                <span className="modal-picker-value">
                  <span className="modal-picker-label">{selectedCol?.name ?? 'Select column'}</span>
                </span>
                <ChevronDown size={13} strokeWidth={1.75} className="modal-picker-chevron" />
              </button>

              {openPicker === 'column' && (
                <div
                  className="modal-picker-popover"
                  role="listbox"
                  aria-labelledby="create-task-col"
                >
                  {columns.map(c => {
                    const isSelected = c.id === colId
                    return (
                      <button
                        key={c.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`modal-picker-option${isSelected ? ' selected' : ''}`}
                        onClick={() => {
                          setColId(c.id)
                          setOpenPicker(null)
                        }}
                      >
                        <span className="modal-picker-option-label">{c.name}</span>
                        {isSelected && <Check size={12} strokeWidth={2.5} className="modal-picker-check" />}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Priority picker */}
            <div className="modal-field">
              <label className="modal-label" htmlFor="create-task-priority">Priority</label>
              <button
                id="create-task-priority"
                type="button"
                className={`modal-picker-trigger${openPicker === 'priority' ? ' open' : ''}`}
                aria-haspopup="listbox"
                aria-expanded={openPicker === 'priority'}
                onClick={() => setOpenPicker(p => (p === 'priority' ? null : 'priority'))}
              >
                <span className="modal-picker-value">
                  <SelectedPriorityIcon size={12} strokeWidth={2.25} style={{ color: selectedPriority.color, flexShrink: 0 }} />
                  <span className="modal-picker-label">{selectedPriority.label}</span>
                </span>
                <ChevronDown size={13} strokeWidth={1.75} className="modal-picker-chevron" />
              </button>

              {openPicker === 'priority' && (
                <div
                  className="modal-picker-popover"
                  role="listbox"
                  aria-labelledby="create-task-priority"
                >
                  {PRIORITY_ORDER.map(p => {
                    const cfg = PRIORITY_CONFIG[p]
                    const Icon = cfg.icon
                    const isSelected = p === priority
                    return (
                      <button
                        key={p}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`modal-picker-option${isSelected ? ' selected' : ''}`}
                        onClick={() => {
                          setPriority(p)
                          setOpenPicker(null)
                        }}
                      >
                        <span className="modal-picker-option-main">
                          <Icon size={12} strokeWidth={2.25} style={{ color: cfg.color, flexShrink: 0 }} />
                          <span className="modal-picker-option-label">{cfg.label}</span>
                        </span>
                        {isSelected && <Check size={12} strokeWidth={2.5} className="modal-picker-check" />}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Due date picker */}
            <div className="modal-field">
              <label className="modal-label" htmlFor="create-task-due">Due date</label>
              <button
                id="create-task-due"
                type="button"
                className={`modal-picker-trigger${openPicker === 'dueDate' ? ' open' : ''}`}
                aria-haspopup="dialog"
                aria-expanded={openPicker === 'dueDate'}
                onClick={toggleDatePicker}
              >
                <span className="modal-picker-value">
                  <Calendar
                    size={13}
                    strokeWidth={1.75}
                    style={{ color: dueDate ? 'var(--text-secondary)' : 'var(--text-tertiary)', flexShrink: 0 }}
                  />
                  <span className={`modal-picker-label${dueDate ? '' : ' placeholder'}`}>
                    {dueDate ? formatDueDateTrigger(dueDate) : 'No due date'}
                  </span>
                </span>
              </button>

              {openPicker === 'dueDate' && (
                <div
                  className="modal-picker-popover modal-date-popover"
                  role="dialog"
                  aria-label="Choose due date"
                >
                  <div className="modal-date-header">
                    <button
                      type="button"
                      className="modal-date-nav-btn"
                      aria-label="Previous month"
                      onClick={() => shiftMonth(-1)}
                    >
                      <ChevronLeft size={14} strokeWidth={2} />
                    </button>
                    <span className="modal-date-title">{viewMonthLabel}</span>
                    <button
                      type="button"
                      className="modal-date-nav-btn"
                      aria-label="Next month"
                      onClick={() => shiftMonth(1)}
                    >
                      <ChevronRight size={14} strokeWidth={2} />
                    </button>
                  </div>

                  <div className="modal-date-weekdays" aria-hidden="true">
                    {WEEKDAY_LABELS.map(label => (
                      <span key={label} className="modal-date-weekday">{label}</span>
                    ))}
                  </div>

                  <div className="modal-date-grid">
                    {calendarDays.map(cell => {
                      const isToday = cell.key === todayKey
                      const isSelected = cell.key === dueDate
                      return (
                        <button
                          key={cell.key}
                          type="button"
                          aria-label={cell.date.toLocaleDateString('en-US', {
                            weekday: 'long',
                            month: 'long',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                          aria-pressed={isSelected}
                          className={`modal-date-day${cell.inMonth ? '' : ' outside'}${isToday ? ' today' : ''}${isSelected ? ' selected' : ''}`}
                          onClick={() => {
                            setDueDate(cell.key)
                            setViewMonth({ year: cell.date.getFullYear(), month: cell.date.getMonth() })
                            setOpenPicker(null)
                          }}
                        >
                          {cell.day}
                        </button>
                      )
                    })}
                  </div>

                  <div className="modal-date-footer">
                    <button
                      type="button"
                      className="modal-date-action"
                      onClick={() => {
                        setDueDate(todayKey)
                        setOpenPicker(null)
                      }}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      className="modal-date-action"
                      disabled={!dueDate}
                      onClick={() => {
                        setDueDate('')
                        setOpenPicker(null)
                      }}
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {error && <p style={{ fontSize: '13px', color: 'var(--error)', marginTop: '0.5rem' }}>{error}</p>}
        </div>

        <div className="modal-footer">
          <button type="button" className="modal-btn secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="modal-btn primary" onClick={submit} disabled={loading}>
            {loading ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Plus size={13} strokeWidth={2.5} />}
            Create Task
          </button>
        </div>
      </div>
    </>
  )
}

// TaskDetailPanel removed — replaced by TaskDetailDrawer (see task-detail-drawer.tsx)

// ---------------------------------------------------------------------------
// Create Project Modal
// ---------------------------------------------------------------------------

function CreateProjectModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { createProject } = useTaskStore()
  const [name, setName]   = useState('')
  const [desc, setDesc]   = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { setTimeout(() => ref.current?.focus(), 50) }, [])

  const submit = async () => {
    if (!name.trim()) { setError('Project name is required'); return }
    setLoading(true); setError(null)
    try {
      const p = await createProject({ name: name.trim(), description: desc || undefined })
      onCreated(p.id)
      onClose()
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'Failed to create project')
      setLoading(false)
    }
  }

  return (
    <>
      <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim-backdrop)', zIndex: 300, backdropFilter: 'blur(3px)' }} onClick={onClose} />
      <div className="modal" role="dialog" aria-label="Create project" style={{ zIndex: 301, maxWidth: '26rem' }}>
        <div className="modal-header">
          <span className="modal-title">New Project</span>
          <button className="modal-close" onClick={onClose}><X size={14} strokeWidth={2} /></button>
        </div>
        <div className="modal-body">
          <input ref={ref} className="modal-input" placeholder="Project name…" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === 'Enter' && submit()} />
          <textarea className="modal-textarea" placeholder="Description (optional)" value={desc} onChange={e => setDesc(e.target.value)} rows={2} />
          {error && <p style={{ fontSize: '13px', color: 'var(--error)', marginTop: '0.5rem' }}>{error}</p>}
        </div>
        <div className="modal-footer">
          <button className="modal-btn secondary" onClick={onClose}>Cancel</button>
          <button className="modal-btn primary" onClick={submit} disabled={loading}>
            {loading ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Plus size={13} strokeWidth={2.5} />}
            Create Project
          </button>
        </div>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// TasksPage
// ---------------------------------------------------------------------------

export function TasksPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()

  const {
    projects, projectsLoading,
    activeProjectId, columns, tasksByColumn, columnsLoading,
    selectedTask,
    fetchProjects, setActiveProject, updateTask, moveTask, selectTask, fetchTaskById,
  } = useTaskStore()

  const channels = useChatStore((s) => s.channels)
  const sidebarCollapsed = useUIStore((s) => s.sidebarCollapsed)

  const [createTaskCol, setCreateTaskCol] = useState<string | null>(null)
  const [showCreateProject, setShowCreateProject] = useState(false)

  // ── Drag-and-drop state ──────────────────────────────────────────────
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null)
  const [dragOverColId, setDragOverColId] = useState<string | null>(null)
  const [dragOverTarget, setDragOverTarget] = useState<{ taskId: string; edge: 'top' | 'bottom' } | null>(null)

  const { setLabel } = useBreadcrumbStore()
  const tenant = useAuthStore((s) => s.tenant)
  const currentUser = useAuthStore((s) => s.user)
  const cachedWorkspaceId = useWorkspaceDataStore((s) => s.cachedWorkspaceId)
  const cachedMembers = useWorkspaceDataStore((s) => s.members)
  const fetchMembers = useWorkspaceDataStore((s) => s.fetchMembers)
  const workspaceMembers = cachedWorkspaceId === tenant?.workspaceId ? cachedMembers : EMPTY_MEMBERS

  // ── Filters & Sort state ──────────────────────────────────────────────
  const [searchQuery, setSearchQuery]       = useState('')
  const [assigneeFilter, setAssigneeFilter] = useState<string | null>(null)
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority[]>([])
  const [statusFilter, setStatusFilter]     = useState<TaskStatus[]>([])
  const [tagFilter, setTagFilter]           = useState<string[]>([])
  const [sortBy, setSortBy]                 = useState<SortOption>('default')

  const [filterOpen, setFilterOpen] = useState(false)
  const [sortOpen, setSortOpen]     = useState(false)
  const [projectSwitcherOpen, setProjectSwitcherOpen] = useState(false)
  const filterRef = useRef<HTMLDivElement>(null)
  const sortRef   = useRef<HTMLDivElement>(null)
  const projectSwitcherRef = useRef<HTMLDivElement>(null)

  // Close filter/sort/project popovers on outside click
  useEffect(() => {
    if (!filterOpen && !sortOpen && !projectSwitcherOpen) return
    const handleClick = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false)
      }
      if (sortRef.current && !sortRef.current.contains(e.target as Node)) {
        setSortOpen(false)
      }
      if (projectSwitcherRef.current && !projectSwitcherRef.current.contains(e.target as Node)) {
        setProjectSwitcherOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [filterOpen, sortOpen, projectSwitcherOpen])

  useEffect(() => {
    if (!sidebarCollapsed) setProjectSwitcherOpen(false)
  }, [sidebarCollapsed])

  // Fetch workspace members via shared SWR cache for assignee chips
  useEffect(() => {
    if (tenant?.workspaceId) {
      void fetchMembers(tenant.workspaceId)
    }
  }, [tenant?.workspaceId, fetchMembers])

  // Aggregate member chips (workspace members + task assignees)
  const memberChips = useMemo(() => {
    const map = new Map<string, { id: string; name: string; avatarUrl?: string | null }>()
    for (const m of workspaceMembers) {
      map.set(m.id, { id: m.id, name: m.displayName, avatarUrl: m.avatarUrl })
    }
    for (const tasks of Object.values(tasksByColumn)) {
      for (const t of tasks) {
        if (t.assignee) {
          map.set(t.assignee.id, { id: t.assignee.id, name: t.assignee.displayName, avatarUrl: t.assignee.avatarUrl })
        }
      }
    }
    if (currentUser && !map.has(currentUser.id)) {
      map.set(currentUser.id, { id: currentUser.id, name: currentUser.displayName })
    }
    return Array.from(map.values())
  }, [workspaceMembers, tasksByColumn, currentUser])

  // Aggregate unique tags across tasks for tag filter
  const availableTags = useMemo(() => {
    const set = new Set<string>()
    for (const tasks of Object.values(tasksByColumn)) {
      for (const t of tasks) {
        const parsed = parseTags(t.labels)
        const tags = parsed.length > 0 ? parsed : getTaskTags(t)
        for (const tag of tags) {
          set.add(tag)
        }
      }
    }
    return Array.from(set).sort()
  }, [tasksByColumn])

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId]
  )

  // Filtered & sorted tasks by column
  const filteredTasksByColumn = useMemo(() => {
    const result: Record<string, Task[]> = {}
    const query = searchQuery.trim().toLowerCase()

    for (const [colId, tasks] of Object.entries(tasksByColumn)) {
      let filtered = tasks.filter(task => {
        // Search filter (title, description & ticket code)
        if (query) {
          const taskProject = task.projectId
            ? (projects.find((p) => p.id === task.projectId) ?? activeProject)
            : activeProject
          const taskCode = formatTaskCode(task, taskProject).toLowerCase()
          const matchTitle = task.title.toLowerCase().includes(query)
          const matchDesc = task.description?.toLowerCase().includes(query)
          const matchCode = taskCode.includes(query) || (task.seqId != null && String(task.seqId) === query)
          if (!matchTitle && !matchDesc && !matchCode) return false
        }

        // Assignee filter
        if (assigneeFilter !== null) {
          if (task.assigneeId !== assigneeFilter) return false
        }

        // Scope view filter (?view=my-tasks | assigned-by-me | due-this-week)
        const viewScope = searchParams.get('view')
        if (viewScope === 'my-tasks') {
          if (currentUser?.id && task.assigneeId !== currentUser.id) return false
        } else if (viewScope === 'assigned-by-me') {
          if (currentUser?.id && (task.reporterId !== currentUser.id || !task.assigneeId || task.assigneeId === currentUser.id)) return false
        } else if (viewScope === 'due-this-week') {
          if (!task.dueDate) return false
          const due = new Date(task.dueDate)
          if (isNaN(due.getTime())) return false
          const now = new Date()
          const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
          const endOfWeek = startOfToday + 7 * 24 * 60 * 60 * 1000 // 7 days rolling window
          const dueTime = due.getTime()
          if (dueTime < startOfToday || dueTime > endOfWeek) return false
        }

        // Priority filter
        if (priorityFilter.length > 0) {
          if (!priorityFilter.includes(task.priority)) return false
        }

        // Status filter
        if (statusFilter.length > 0) {
          const col = columns.find(c => c.id === colId)
          const effectiveStatus = (col ? inferStatusFromColumnName(col.name) : undefined) ?? task.status
          if (!statusFilter.includes(effectiveStatus)) return false
        }

        // Tag filter
        if (tagFilter.length > 0) {
          const parsed = parseTags(task.labels)
          const taskTags = parsed.length > 0 ? parsed : getTaskTags(task)
          const matchTag = tagFilter.some((tf) =>
            taskTags.some((tt) => tt.toLowerCase() === tf.toLowerCase())
          )
          if (!matchTag) return false
        }

        return true
      })

      // Sorting
      if (sortBy !== 'default') {
        filtered = [...filtered].sort((a, b) => {
          if (sortBy === 'dueDate') {
            if (!a.dueDate && !b.dueDate) return 0
            if (!a.dueDate) return 1
            if (!b.dueDate) return -1
            return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()
          }
          if (sortBy === 'priority') {
            const PRIORITY_WEIGHT: Record<TaskPriority, number> = { URGENT: 4, HIGH: 3, MEDIUM: 2, LOW: 1 }
            return (PRIORITY_WEIGHT[b.priority] ?? 0) - (PRIORITY_WEIGHT[a.priority] ?? 0)
          }
          if (sortBy === 'alphabetical') {
            return a.title.localeCompare(b.title)
          }
          if (sortBy === 'createdAt') {
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          }
          return 0
        })
      }

      result[colId] = filtered
    }

    return result
  }, [tasksByColumn, columns, projects, activeProject, searchQuery, assigneeFilter, priorityFilter, statusFilter, tagFilter, sortBy, searchParams, currentUser])

  const viewScope = searchParams.get('view')
  const isFiltered = Boolean(
    searchQuery.trim() ||
    assigneeFilter !== null ||
    priorityFilter.length > 0 ||
    statusFilter.length > 0 ||
    tagFilter.length > 0 ||
    sortBy !== 'default' ||
    Boolean(viewScope)
  )

  const handleClearAllFilters = () => {
    setSearchQuery('')
    setAssigneeFilter(null)
    setPriorityFilter([])
    setStatusFilter([])
    setTagFilter([])
    setSortBy('default')
    if (searchParams.get('view')) {
      setSearchParams(prev => {
        const next = new URLSearchParams(prev)
        next.delete('view')
        return next
      }, { replace: true })
    }
  }

  const getSortLabel = (key: SortOption) => {
    const match = SORT_OPTIONS.find(o => o.key === key)
    return match && match.key !== 'default' ? `Sort: ${match.label}` : 'Sort'
  }

  const findColumnForStatus = (status: TaskStatus): Column | undefined => {
    return columns.find(c => inferStatusFromColumnName(c.name) === status)
  }

  // Open create project modal when action=new-project param is present
  useEffect(() => {
    if (searchParams.get('action') === 'new-project') {
      setShowCreateProject(true)
      setSearchParams(prev => {
        const next = new URLSearchParams(prev)
        next.delete('action')
        return next
      }, { replace: true })
    }
  }, [searchParams, setSearchParams])

  // Open create task form in first column when action=new-task is present
  useEffect(() => {
    if (searchParams.get('action') === 'new-task' && columns.length > 0) {
      setCreateTaskCol(columns[0].id)
      setSearchParams(prev => {
        const next = new URLSearchParams(prev)
        next.delete('action')
        return next
      }, { replace: true })
    }
  }, [searchParams, columns, setSearchParams])

  // Load projects & subscribe to realtime task sync on mount
  useEffect(() => {
    fetchProjects()
    useTaskStore.getState().connectRealtime()
    return () => setLabel(null)
  }, [])

  // Auto-select first project if no project is active and no taskId is pending
  useEffect(() => {
    if (projects.length > 0 && !activeProjectId && !searchParams.get('taskId')) {
      setActiveProject(projects[0].id)
    }
  }, [projects, activeProjectId, searchParams])

  // ── URL sync: ?taskId=<id> opens the drawer (with direct-load fetch support) ─
  useEffect(() => {
    const taskId = searchParams.get('taskId')
    if (!taskId) {
      if (selectedTask) selectTask(null)
      return
    }

    // Already selected?
    if (selectedTask?.id === taskId) return

    // 1. Look in already loaded columns
    for (const tasks of Object.values(tasksByColumn)) {
      const found = tasks.find(t => t.id === taskId)
      if (found) {
        selectTask(found)
        return
      }
    }

    // 2. Not in current columns? Fetch directly via API (e.g. direct link or from another project)
    fetchTaskById(taskId).then((fetched) => {
      if (fetched) {
        if (fetched.projectId && fetched.projectId !== activeProjectId) {
          setActiveProject(fetched.projectId)
        }
        selectTask(fetched)
      }
    })
  }, [searchParams, tasksByColumn, selectedTask, activeProjectId, fetchTaskById, setActiveProject, selectTask])

  // Handler: open task drawer and set URL param
  const handleSelectTask = (task: Task) => {
    selectTask(task)
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      next.set('taskId', task.id)
      return next
    }, { replace: true })
  }

  // Handler: close task drawer and clear URL param
  const handleCloseDrawer = () => {
    selectTask(null)
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      next.delete('taskId')
      return next
    }, { replace: true })
  }

  const handleStatusChange = async (taskId: string, status: TaskStatus) => {
    let currentColId: string | undefined
    for (const [colId, list] of Object.entries(tasksByColumn)) {
      if (list.some((t) => t.id === taskId)) {
        currentColId = colId
        break
      }
    }

    const targetCol = findColumnForStatus(status)
    if (currentColId && targetCol && targetCol.id !== currentColId) {
      const targetTasks = tasksByColumn[targetCol.id] ?? []
      const newPosition = targetTasks.length > 0
        ? targetTasks[targetTasks.length - 1].position + 1024
        : 1024
      try {
        await moveTask(taskId, currentColId, targetCol.id, newPosition)
        return
      } catch {
        return
      }
    }

    await updateTask(taskId, { status })
  }

  const handleToggleComplete = async (task: Task, currentlyDone: boolean) => {
    const nextStatus: TaskStatus = currentlyDone ? 'TODO' : 'DONE'
    await handleStatusChange(task.id, nextStatus)
  }

  // ── Drag & Drop Handlers (Fractional Indexing - ADR-002) ───────────────────
  const handleDragStartTask = (taskId: string) => {
    setDraggedTaskId(taskId)
  }

  const handleDragEndTask = () => {
    setDraggedTaskId(null)
    setDragOverColId(null)
    setDragOverTarget(null)
  }

  const handleDragOverCard = (colId: string, taskId: string, edge: 'top' | 'bottom') => {
    setDragOverColId(colId)
    setDragOverTarget({ taskId, edge })
  }

  const handleDragOverCol = (colId: string) => {
    setDragOverColId(colId)
  }

  const handleExecuteDrop = async (
    targetColId: string,
    targetCardId: string | null,
    edge: 'top' | 'bottom' | null
  ) => {
    if (!draggedTaskId) return

    // Locate source column and task instance
    let sourceColId: string | null = null
    let draggedTask: Task | undefined
    for (const [colId, list] of Object.entries(tasksByColumn)) {
      const match = list.find((t) => t.id === draggedTaskId)
      if (match) {
        sourceColId = colId
        draggedTask = match
        break
      }
    }

    if (!sourceColId || !draggedTask) {
      handleDragEndTask()
      return
    }

    // Exclude the dragged task from neighbor position calculations
    const targetColTasks = (tasksByColumn[targetColId] ?? []).filter((t) => t.id !== draggedTaskId)

    let newPosition = 1024

    if (targetColTasks.length === 0) {
      // 1. Dropping into an empty column: seed position 1024
      newPosition = 1024
    } else if (targetCardId && edge) {
      const targetIdx = targetColTasks.findIndex((t) => t.id === targetCardId)

      if (targetIdx === -1) {
        // Fallback: append after the last card
        const lastTask = targetColTasks[targetColTasks.length - 1]
        newPosition = lastTask.position + 1024
      } else if (edge === 'top') {
        if (targetIdx === 0) {
          // 2. Dropping before first card (P_0): bisect (P_0 / 2) or decrement (P_0 - 1024)
          const p0 = targetColTasks[0].position
          newPosition = p0 > 0 ? p0 / 2 : p0 - 1024
        } else {
          // 4. Dropping between P_A (targetIdx - 1) and P_B (targetIdx): midpoint
          const pA = targetColTasks[targetIdx - 1].position
          const pB = targetColTasks[targetIdx].position
          newPosition = (pA + pB) / 2
        }
      } else {
        // edge === 'bottom'
        if (targetIdx === targetColTasks.length - 1) {
          // 3. Dropping after last card (P_N): increment by 1024
          const pN = targetColTasks[targetIdx].position
          newPosition = pN + 1024
        } else {
          // 4. Dropping between P_A (targetIdx) and P_B (targetIdx + 1): midpoint
          const pA = targetColTasks[targetIdx].position
          const pB = targetColTasks[targetIdx + 1].position
          newPosition = (pA + pB) / 2
        }
      }
    } else {
      // Dropping onto column container: append after last card
      const pN = targetColTasks[targetColTasks.length - 1].position
      newPosition = pN + 1024
    }

    const targetCol = columns.find((c) => c.id === targetColId)
    const mappedStatus = targetCol ? inferStatusFromColumnName(targetCol.name) : undefined

    const tId = draggedTaskId
    handleDragEndTask()

    try {
      await moveTask(tId, sourceColId, targetColId, newPosition)
      if (sourceColId === targetColId && mappedStatus && mappedStatus !== draggedTask.status) {
        await updateTask(tId, { status: mappedStatus })
      }
    } catch {
      // Revert is handled automatically by optimistic store error handling
    }
  }

  const handleDropOnCard = (colId: string, taskId: string) => {
    if (!draggedTaskId || !dragOverTarget) return
    handleExecuteDrop(colId, taskId, dragOverTarget.edge)
  }

  const handleDropOnCol = (colId: string) => {
    if (!draggedTaskId) return
    handleExecuteDrop(colId, null, null)
  }

  useEffect(() => {
    setLabel(activeProject?.name ?? null)
  }, [activeProject?.name, setLabel])

  // ── Cross-link: find the channel matching the active project by name ──
  const matchedChannel = useMemo(() => {
    if (!activeProject) return null
    const pName = activeProject.name.trim().toLowerCase()
    const slug = pName.replace(/\s+/g, '-')
    // 1. Direct slug or name match
    let match = channels.find(
      (c) =>
        c.type !== 'DIRECT' &&
        c.name != null &&
        (c.name.toLowerCase() === slug || c.name.toLowerCase() === pName)
    )
    if (match) return match
    // 2. Keyword association
    match = channels.find((c) => {
      if (c.type === 'DIRECT' || !c.name) return false
      const cName = c.name.toLowerCase()
      return (
        (pName.includes('devops') && (cName.includes('devops') || cName.includes('infra') || cName.includes('engineering'))) ||
        (pName.includes('mobile') && cName.includes('mobile')) ||
        (pName.includes('portal') && (cName.includes('portal') || cName.includes('engineering') || cName.includes('design')))
      )
    })
    if (match) return match
    // 3. Fallback to #general or first public channel
    return channels.find((c) => c.name?.toLowerCase() === 'general' && c.type !== 'DIRECT') || channels.find((c) => c.type !== 'DIRECT') || null
  }, [activeProject, channels])
  const handleOpenChannel = () => {
    if (matchedChannel) {
      navigate(`/workspace/chat?channel=${matchedChannel.id}`)
      return
    }
    navigate('/workspace/chat')
  }

  // ── Empty state: no projects ──
  if (!projectsLoading && projects.length === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '1rem', padding: '2rem' }}>
        <div style={{ width: '3.5rem', height: '3.5rem', borderRadius: '1rem', background: 'var(--surface-card)', border: '1px solid var(--border-card)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: 'var(--shadow-sm)' }}>
          <FolderOpen size={22} strokeWidth={1.5} style={{ color: 'var(--text-secondary)' }} />
        </div>
        <div style={{ textAlign: 'center', maxWidth: '20rem' }}>
          <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.375rem' }}>No projects yet</h2>
          <p style={{ fontSize: '14px', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            Create your first project to start tracking tasks across your team.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button className="tasks-create-project-btn" onClick={() => setShowCreateProject(true)}>
            <Plus size={14} strokeWidth={2.5} /> New Project
          </button>
        </div>
        {showCreateProject && (
          <CreateProjectModal
            onClose={() => setShowCreateProject(false)}
            onCreated={(id) => setActiveProject(id)}
          />
        )}
      </div>
    )
  }

  return (
    <div className="tasks-page">
      {/* ── Header & Filter Toolbar ── */}
      <div className="tasks-toolbar">
        {/* Row 1: Project Title (+ Collapsed Switcher) & Actions */}
        <div className="tasks-header-bar">
          <div className="tasks-header-left">
            {sidebarCollapsed ? (
              <div className="tasks-popover-anchor" ref={projectSwitcherRef}>
                <button
                  type="button"
                  className="tasks-project-switcher-btn"
                  onClick={() => {
                    setProjectSwitcherOpen(v => !v)
                    setFilterOpen(false)
                    setSortOpen(false)
                  }}
                  aria-expanded={projectSwitcherOpen}
                  aria-haspopup="listbox"
                  title="Switch project"
                >
                  <h1 className="tasks-page-title">{activeProject?.name ?? 'Select project'}</h1>
                  <ChevronDown size={15} strokeWidth={2} className="tasks-project-switcher-chevron" />
                </button>

                {projectSwitcherOpen && (
                  <div className="tasks-sort-dropdown" style={{ minWidth: '14rem' }} onClick={e => e.stopPropagation()}>
                    <div className="tasks-popover-title" style={{ padding: '0.25rem 0.5rem' }}>Projects</div>
                    {projects.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        className={`tasks-dropdown-option${p.id === activeProjectId ? ' selected' : ''}`}
                        onClick={() => {
                          setActiveProject(p.id)
                          setProjectSwitcherOpen(false)
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                        {p.id === activeProjectId && (
                          <Check size={12} strokeWidth={2.5} style={{ marginLeft: 'auto', color: 'var(--accent-brand)', flexShrink: 0 }} />
                        )}
                      </button>
                    ))}
                    <div className="tasks-popover-divider" />
                    <button
                      type="button"
                      className="tasks-dropdown-option"
                      onClick={() => {
                        setProjectSwitcherOpen(false)
                        setShowCreateProject(true)
                      }}
                    >
                      <Plus size={12} strokeWidth={2.25} />
                      <span>New Project</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <h1 className="tasks-page-title" title={activeProject?.name ?? 'Tasks'}>
                {activeProject?.name ?? 'Tasks'}
              </h1>
            )}
          </div>

          <div className="tasks-header-actions">
            {/* Open channel cross-link */}
            {activeProjectId && (
              <button
                type="button"
                className="tasks-channel-btn"
                onClick={handleOpenChannel}
                title={matchedChannel ? `Open #${matchedChannel.name} in Chat` : 'Open channel in Chat'}
              >
                <MessageSquare size={12} strokeWidth={1.75} style={{ flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {matchedChannel ? `Open #${matchedChannel.name}` : 'Open Channel'}
                </span>
              </button>
            )}

            {/* New task secondary button */}
            <button
              type="button"
              className="tasks-new-btn"
              onClick={() => { if (columns[0]) setCreateTaskCol(columns[0].id) }}
              disabled={columns.length === 0}
            >
              <Plus size={13} strokeWidth={2.25} />
              <span>New Task</span>
            </button>
          </div>
        </div>

        {/* Row 2: Uniform Filter Bar */}
        <div className="tasks-toolbar-filters">
          {/* A. Instant Task Search Input */}
          <div className="tasks-search-wrap">
            <Search size={13} strokeWidth={2} className="tasks-search-icon" />
            <input
              type="text"
              className="tasks-search-input"
              placeholder="Filter tasks..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="tasks-search-clear"
                onClick={() => setSearchQuery('')}
                title="Clear search"
              >
                <X size={11} strokeWidth={2.5} />
              </button>
            )}
          </div>

          {/* B. Labeled Assignee Quick-Filter Chips */}
          <div className="tasks-assignee-group">
            <span className="tasks-filter-group-label">Assignee</span>
            <div className="tasks-member-chips" role="group" aria-label="Filter by assignee">
              <button
                type="button"
                className={`tasks-member-chip all${assigneeFilter === null ? ' active' : ''}`}
                onClick={() => setAssigneeFilter(null)}
                title="Show tasks for all members"
              >
                All
              </button>
              {memberChips.map(m => {
                const initials = getInitials(m.name)
                const isActive = assigneeFilter === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`tasks-member-chip avatar${isActive ? ' active' : ''}`}
                    onClick={() => setAssigneeFilter(isActive ? null : m.id)}
                    title={`Filter by: ${m.name}`}
                    style={{
                      background: getAvatarColor(m.name),
                    }}
                  >
                    {initials}
                  </button>
                )
              })}
            </div>
          </div>

        {/* C. Filter Popover (Priority, Status & Tags) */}
        <div className="tasks-popover-anchor" ref={filterRef}>
          <button
            type="button"
            className={`tasks-filter-btn${priorityFilter.length > 0 || statusFilter.length > 0 || tagFilter.length > 0 ? ' active' : ''}`}
            onClick={() => { setFilterOpen(v => !v); setSortOpen(false) }}
            title="Filter by priority, status, or tags"
          >
            <SlidersHorizontal size={12} strokeWidth={2} />
            <span>Filter</span>
            {(priorityFilter.length + statusFilter.length + tagFilter.length) > 0 && (
              <span className="tasks-filter-count-badge">
                {priorityFilter.length + statusFilter.length + tagFilter.length}
              </span>
            )}
            <ChevronDown size={10} strokeWidth={2} style={{ opacity: 0.6 }} />
          </button>

          {filterOpen && (
            <div className="tasks-filter-popover" onClick={e => e.stopPropagation()}>
              <div className="tasks-popover-section">
                <div className="tasks-popover-title">Priority</div>
                <div className="tasks-filter-pills">
                  {PRIORITY_ORDER.map(p => {
                    const cfg = PRIORITY_CONFIG[p]
                    const Icon = cfg.icon
                    const isSelected = priorityFilter.includes(p)
                    return (
                      <button
                        key={p}
                        type="button"
                        className={`tasks-filter-pill${isSelected ? ' selected' : ''}`}
                        onClick={() => {
                          setPriorityFilter(prev =>
                            prev.includes(p) ? prev.filter(x => x !== p) : [...prev, p]
                          )
                        }}
                      >
                        <Icon size={11} strokeWidth={2} style={{ color: cfg.color }} />
                        <span>{cfg.label}</span>
                        {isSelected && <Check size={11} strokeWidth={3} style={{ marginLeft: 'auto', color: 'var(--accent-brand)' }} />}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="tasks-popover-divider" />

              <div className="tasks-popover-section">
                <div className="tasks-popover-title">Status</div>
                <div className="tasks-filter-pills">
                  {STATUS_ORDER.map(s => {
                    const cfg = STATUS_CONFIG[s]
                    const Icon = cfg.icon
                    const isSelected = statusFilter.includes(s)
                    return (
                      <button
                        key={s}
                        type="button"
                        className={`tasks-filter-pill${isSelected ? ' selected' : ''}`}
                        onClick={() => {
                          setStatusFilter(prev =>
                            prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]
                          )
                        }}
                      >
                        <Icon size={11} strokeWidth={2} style={{ color: cfg.color }} />
                        <span>{cfg.label}</span>
                        {isSelected && <Check size={11} strokeWidth={3} style={{ marginLeft: 'auto', color: 'var(--accent-brand)' }} />}
                      </button>
                    )
                  })}
                </div>
              </div>

              {availableTags.length > 0 && (
                <>
                  <div className="tasks-popover-divider" />

                  <div className="tasks-popover-section">
                    <div className="tasks-popover-title">Tags</div>
                    <div className="tasks-filter-pills wrap">
                      {availableTags.map(tag => {
                        const cfg = getTagColor(tag)
                        const isSelected = tagFilter.includes(tag)
                        return (
                          <button
                            key={tag}
                            type="button"
                            className={`tasks-filter-pill tag-pill${isSelected ? ' selected' : ''}`}
                            onClick={() => {
                              setTagFilter(prev =>
                                prev.includes(tag) ? prev.filter(x => x !== tag) : [...prev, tag]
                              )
                            }}
                            style={{
                              backgroundColor: isSelected ? cfg.bg : 'var(--surface-hover)',
                              color: isSelected ? cfg.text : 'var(--text-secondary)',
                              borderColor: isSelected ? cfg.border : 'var(--border-subtle)',
                            }}
                          >
                            <Tag size={10} strokeWidth={2} />
                            <span>{tag}</span>
                            {isSelected && (
                              <Check size={11} strokeWidth={3} style={{ marginLeft: 'auto', color: cfg.text }} />
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </>
              )}

              {(priorityFilter.length > 0 || statusFilter.length > 0 || tagFilter.length > 0) && (
                <div className="tasks-popover-footer">
                  <button
                    type="button"
                    className="tasks-popover-reset"
                    onClick={() => { setPriorityFilter([]); setStatusFilter([]); setTagFilter([]) }}
                  >
                    Reset filters
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* D. Sort Dropdown */}
        <div className="tasks-popover-anchor" ref={sortRef}>
          <button
            type="button"
            className={`tasks-sort-btn${sortBy !== 'default' ? ' active' : ''}`}
            onClick={() => { setSortOpen(v => !v); setFilterOpen(false) }}
            title="Sort tasks"
          >
            <ArrowUpDown size={12} strokeWidth={2} />
            <span>{getSortLabel(sortBy)}</span>
            <ChevronDown size={10} strokeWidth={2} style={{ opacity: 0.6 }} />
          </button>

          {sortOpen && (
            <div className="tasks-sort-dropdown" onClick={e => e.stopPropagation()}>
              <div className="tasks-popover-title" style={{ padding: '0.25rem 0.5rem' }}>Sort By</div>
              {SORT_OPTIONS.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className={`tasks-dropdown-option${sortBy === opt.key ? ' selected' : ''}`}
                  onClick={() => { setSortBy(opt.key); setSortOpen(false) }}
                >
                  <span>{opt.label}</span>
                  {sortBy === opt.key && <Check size={11} strokeWidth={2.5} style={{ marginLeft: 'auto', color: 'var(--accent-brand)' }} />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Active Scope View Pill */}
        {viewScope && (
          <div className="tasks-scope-pill">
            <span>
              {viewScope === 'my-tasks' && 'My Tasks'}
              {viewScope === 'assigned-by-me' && 'Assigned by me'}
              {viewScope === 'due-this-week' && 'Due this week'}
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchParams(prev => {
                  const next = new URLSearchParams(prev)
                  next.delete('view')
                  return next
                }, { replace: true })
              }}
              title="Clear view filter"
              aria-label="Clear view filter"
            >
              <X size={10} strokeWidth={2.5} />
            </button>
          </div>
        )}

          {/* E. Active Filter Clear Action */}
          {isFiltered && (
            <button
              type="button"
              className="tasks-clear-filters-btn"
              onClick={handleClearAllFilters}
              title="Reset all filters and sorting"
            >
              <RotateCcw size={11} strokeWidth={2} />
              <span>Clear filters</span>
            </button>
          )}
        </div>
      </div>

      {/* ── Loading ── */}
      {(projectsLoading || columnsLoading) && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 1, gap: '0.5rem', color: 'var(--text-tertiary)' }}>
          <Loader2 size={18} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} />
          <span style={{ fontSize: '14.5px' }}>Loading…</span>
        </div>
      )}

      {/* ── Board view ── */}
      {!columnsLoading && (
        <div className="kanban-board">
          <div className="kanban-columns">
            {columns.map(col => (
              <KanbanColumn
                key={col.id}
                column={col}
                project={activeProject}
                tasks={filteredTasksByColumn[col.id] ?? []}
                onAddTask={setCreateTaskCol}
                onSelectTask={handleSelectTask}
                onToggleComplete={handleToggleComplete}
                isFiltered={isFiltered}
                draggedTaskId={draggedTaskId}
                dragOverTarget={dragOverTarget}
                isDragOverCol={dragOverColId === col.id}
                onDragStartTask={handleDragStartTask}
                onDragEndTask={handleDragEndTask}
                onDragOverCard={handleDragOverCard}
                onDropOnCard={handleDropOnCard}
                onDragOverCol={handleDragOverCol}
                onDropOnCol={handleDropOnCol}
              />
            ))}
          </div>
        </div>
      )}

      {/* ── Task Detail Drawer ── */}
      {selectedTask && (() => {
        const proj = projects.find(p => p.id === (selectedTask.projectId || activeProjectId))
        return (
          <TaskDetailDrawer
            task={selectedTask}
            projectName={proj?.name ?? 'Project'}
            onClose={handleCloseDrawer}
          />
        )
      })()}

      {/* ── Create Task Modal ── */}
      {createTaskCol && activeProjectId && (
        <CreateTaskModal
          projectId={activeProjectId}
          columnId={createTaskCol}
          columns={columns}
          onClose={() => setCreateTaskCol(null)}
          onCreated={() => {}}
        />
      )}

      {/* ── Create Project Modal ── */}
      {showCreateProject && (
        <CreateProjectModal
          onClose={() => setShowCreateProject(false)}
          onCreated={(id) => setActiveProject(id)}
        />
      )}
    </div>
  )
}
