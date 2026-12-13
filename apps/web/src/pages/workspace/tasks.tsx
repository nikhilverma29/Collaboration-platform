import { useEffect, useState, useRef, useMemo } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import {
  Plus, List, LayoutGrid, ChevronDown, ChevronRight, X, Circle,
  AlertCircle, ArrowUp, Minus, CheckCircle2, Clock,
  MoreHorizontal, Loader2, FolderOpen, MessageSquare,
  Search, SlidersHorizontal, ArrowUpDown, RotateCcw, Check, Flag,
  Calendar, CheckSquare, Tag,
} from 'lucide-react'
import { useTaskStore } from '@/stores/task-store'
import { useChatStore } from '@/stores/chat-store'
import { useAuthStore } from '@/stores/auth-store'
import { useUIStore } from '@/stores/ui-store'
import { useBreadcrumbStore } from '@/stores/breadcrumb-store'
import { workspaceSettingsApi, type WorkspaceMember } from '@/lib/settings-api'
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
const STATUS_ORDER: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE']

const PRIORITY_CONFIG: Record<TaskPriority, { label: string; color: string; bg: string; icon: React.ElementType }> = {
  URGENT: { label: 'Urgent', color: 'var(--error)',           bg: 'rgba(239, 68, 68, 0.12)',  icon: AlertCircle },
  HIGH:   { label: 'High',   color: 'var(--priority-high)',   bg: 'rgba(249, 115, 22, 0.12)', icon: ArrowUp },
  MEDIUM: { label: 'Medium', color: 'var(--priority-medium)', bg: 'rgba(59, 130, 246, 0.12)', icon: Minus },
  LOW:    { label: 'Low',    color: 'var(--priority-low)',    bg: 'var(--surface-hover)',      icon: Flag },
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
      padding: '0.125rem 0.3125rem', borderRadius: '0.25rem',
      background: cfg.bg, color: cfg.color,
    }}>
      <Icon size={8} strokeWidth={2.5} />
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
    <span style={{ fontSize: '12px', fontWeight: 500, color }}>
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
              <span
                key={tag}
                className="task-tag-badge"
                style={{
                  backgroundColor: color.bg,
                  color: color.text,
                  borderColor: color.border,
                }}
              >
                {tag}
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
        {task.assignee ? (
          <UserAvatar initials={assigneeInitials} name={task.assignee.displayName} size={18} />
        ) : (
          <div className="task-card-unassigned-avatar" title="Unassigned" />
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
// Workflow stages for List View
// ---------------------------------------------------------------------------

const WORKFLOW_STAGES: { status: TaskStatus; label: string; color: string }[] = [
  { status: 'TODO',        label: 'TO DO',       color: 'var(--text-tertiary)' },
  { status: 'IN_PROGRESS', label: 'IN PROGRESS', color: 'var(--accent-brand)' },
  { status: 'IN_REVIEW',   label: 'IN REVIEW',   color: '#6366f1' },
  { status: 'DONE',        label: 'DONE',        color: 'var(--success)' },
]

function TableDueBadge({ dueDate, done }: { dueDate?: string | null; done: boolean }) {
  if (!dueDate) return <span style={{ color: 'var(--text-disabled)', fontSize: '13px' }}>—</span>
  const d = new Date(dueDate)
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)
  const isOverdue = !done && d < todayStart
  const isToday = !done && d >= todayStart && d <= todayEnd

  const color = done
    ? 'var(--text-disabled)'
    : isOverdue
    ? 'var(--error)'
    : isToday
    ? 'var(--warning)'
    : 'var(--text-secondary)'
  const bg = done
    ? 'transparent'
    : isOverdue
    ? 'rgba(239, 68, 68, 0.1)'
    : isToday
    ? 'rgba(245, 158, 11, 0.1)'
    : 'var(--surface-active)'
  const text = isOverdue
    ? `Overdue · ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
    : isToday
    ? 'Due Today'
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

  return (
    <span
      className="task-table-pill"
      style={{ color, background: bg }}
    >
      <Calendar size={10} strokeWidth={2} />
      <span>{text}</span>
    </span>
  )
}

function TablePriorityBadge({ priority, done }: { priority: TaskPriority; done?: boolean }) {
  const cfg = PRIORITY_CONFIG[priority]
  if (done) {
    return (
      <span style={{ color: 'var(--text-disabled)', fontSize: '12.5px', fontWeight: 500 }}>
        {cfg.label}
      </span>
    )
  }
  const flagEmojis: Record<TaskPriority, string> = {
    URGENT: '🔴',
    HIGH:   '🟠',
    MEDIUM: '🔵',
    LOW:    '⚪',
  }
  return (
    <span
      className="task-table-pill"
      style={{
        color: cfg.color,
        background: cfg.bg,
      }}
    >
      <span>{flagEmojis[priority] ?? '⚪'}</span>
      <span>{cfg.label}</span>
    </span>
  )
}

function TableSubtaskIndicator({ taskId }: { taskId: string }) {
  const subtasks = useTaskStore((s) => s.subtasksByTask[taskId]) ?? []
  if (subtasks.length === 0) {
    return <span style={{ color: 'var(--text-disabled)', fontSize: '13px' }}>—</span>
  }
  const completed = subtasks.filter((s) => s.done).length
  const allDone = completed === subtasks.length
  return (
    <span
      className="task-table-pill"
      style={{
        color: allDone ? 'var(--success)' : 'var(--text-secondary)',
        background: allDone ? 'rgba(34, 197, 94, 0.1)' : 'var(--surface-active)',
      }}
      title={`${completed} of ${subtasks.length} subtasks completed`}
    >
      <CheckSquare size={10} strokeWidth={2.5} />
      <span>{completed}/{subtasks.length}</span>
    </span>
  )
}

function TaskTableRow({
  task,
  project,
  isDone,
  onSelect,
  onToggleDone,
  onStatusChange,
}: {
  task: Task
  project?: Project | null
  isDone?: boolean
  onSelect: (t: Task) => void
  onToggleDone: (t: Task, currentlyDone: boolean) => void
  onStatusChange: (taskId: string, status: TaskStatus) => void
}) {
  const done = isDone ?? (task.status === 'DONE' || task.status === 'CANCELLED')
  const displayStatus: TaskStatus = done && task.status !== 'DONE' && task.status !== 'CANCELLED' ? 'DONE' : task.status
  const statusCfg = STATUS_CONFIG[displayStatus] ?? STATUS_CONFIG.TODO
  const taskCode = formatTaskCode(task, project)

  return (
    <div
      className={`task-table-row${done ? ' done' : ''}`}
      onClick={() => onSelect(task)}
      role="row"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSelect(task)
      }}
    >
      {/* 1. Select / Checkbox Column (Width: 40px) */}
      <div className="task-table-col col-check" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={`task-table-checkbox${done ? ' checked' : ''}`}
          onClick={() => onToggleDone(task, done)}
          aria-label={done ? 'Mark incomplete' : 'Mark complete'}
        >
          {done && <Check size={10} strokeWidth={3} />}
        </button>
      </div>

      {/* 2. Task Name & ID Column (Flex / Primary) */}
      <div className="task-table-col col-title">
        <span className="task-table-id">{taskCode}</span>
        <span className={`task-table-title${done ? ' done' : ''}`} title={task.title}>
          {task.title}
        </span>
      </div>

      {/* 3. Status Column */}
      <div className="task-table-col col-status" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={`task-table-status-pill${done ? ' done' : ''}`}
          title="Click to cycle workflow status"
          onClick={() => {
            const idx = STATUS_ORDER.indexOf(displayStatus)
            const nextStatus = STATUS_ORDER[(idx === -1 ? 0 : idx + 1) % STATUS_ORDER.length]
            onStatusChange(task.id, nextStatus)
          }}
        >
          <span className="task-table-status-dot" style={{ background: statusCfg.color }} />
          <span>{statusCfg.label}</span>
        </button>
      </div>

      {/* 4. Tags Column */}
      <div className="task-table-col col-tags">
        {(() => {
          const parsed = parseTags(task.labels)
          const tags = parsed.length > 0 ? parsed : getTaskTags(task)
          if (tags.length === 0) {
            return <span className="task-table-no-tags">—</span>
          }
          const visibleTags = tags.length > 2 ? tags.slice(0, 2) : tags
          const overflow = tags.length > 2 ? tags.slice(2) : []

          return (
            <div className="task-table-tags-wrap">
              {visibleTags.map((tag) => {
                const color = getTagColor(tag)
                return (
                  <span
                    key={tag}
                    className="task-tag-badge table"
                    style={{
                      backgroundColor: color.bg,
                      color: color.text,
                      borderColor: color.border,
                    }}
                  >
                    {tag}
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
          )
        })()}
      </div>

      {/* 4. Assignee Column (Width: 140px) */}
      <div className="task-table-col col-assignee">
        {task.assignee ? (
          <div className="task-table-assignee-wrap">
            <UserAvatar name={task.assignee.displayName} size={18} />
            <span className="task-table-assignee-name" title={task.assignee.displayName}>
              {task.assignee.displayName}
            </span>
          </div>
        ) : (
          <span className="task-table-unassigned">Unassigned</span>
        )}
      </div>

      {/* 5. Due Date Column (Width: 120px) */}
      <div className="task-table-col col-due">
        <TableDueBadge dueDate={task.dueDate} done={done} />
      </div>

      {/* 7. Priority Column */}
      <div className="task-table-col col-priority">
        <TablePriorityBadge priority={task.priority} done={done} />
      </div>

      {/* 8. Subtasks Progress Column */}
      <div className="task-table-col col-subtasks">
        <TableSubtaskIndicator taskId={task.id} />
      </div>
    </div>
  )
}

function TaskTableStatusSection({
  stage,
  project,
  tasks,
  isCollapsed,
  onToggleCollapse,
  onSelectTask,
  onToggleDone,
  onStatusChange,
  isAdding,
  onStartAdd,
  onCancelAdd,
  inlineTitle,
  onInlineTitleChange,
  onSubmitInlineAdd,
}: {
  stage: { status: TaskStatus; label: string; color: string }
  project?: Project | null
  tasks: Task[]
  isCollapsed: boolean
  onToggleCollapse: () => void
  onSelectTask: (t: Task) => void
  onToggleDone: (t: Task, currentlyDone: boolean) => void
  onStatusChange: (taskId: string, status: TaskStatus) => void
  isAdding: boolean
  onStartAdd: () => void
  onCancelAdd: () => void
  inlineTitle: string
  onInlineTitleChange: (val: string) => void
  onSubmitInlineAdd: () => void
}) {
  const inlineInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isAdding) {
      inlineInputRef.current?.focus()
    }
  }, [isAdding])

  return (
    <div className="tasks-table-group">
      {/* Group Header */}
      <div className="tasks-table-group-header" onClick={onToggleCollapse}>
        <button
          type="button"
          className="tasks-table-group-chevron"
          aria-label={isCollapsed ? 'Expand section' : 'Collapse section'}
        >
          {isCollapsed ? (
            <ChevronRight size={13} strokeWidth={2.5} />
          ) : (
            <ChevronDown size={13} strokeWidth={2.5} />
          )}
        </button>

        <span
          className="tasks-table-group-dot"
          style={{ background: stage.color }}
        />

        <span className="tasks-table-group-name">{stage.label}</span>
        <span className="tasks-table-group-count">{tasks.length}</span>

        <div style={{ flex: 1 }} />

        <button
          type="button"
          className="tasks-table-group-add-btn"
          onClick={(e) => {
            e.stopPropagation()
            onStartAdd()
          }}
          title={`Add task to ${stage.label}`}
        >
          <Plus size={12} strokeWidth={2.5} />
          <span>Add task</span>
        </button>
      </div>

      {/* Collapsible Body */}
      {!isCollapsed && (
        <div className="tasks-table-grid">
          {/* Column Headers */}
          <div className="task-table-header" role="row">
            <div className="task-table-col col-check" />
            <div className="task-table-col col-title">Name</div>
            <div className="task-table-col col-status">Status</div>
            <div className="task-table-col col-tags">Tags</div>
            <div className="task-table-col col-assignee">Assignee</div>
            <div className="task-table-col col-due">Due Date</div>
            <div className="task-table-col col-priority">Priority</div>
            <div className="task-table-col col-subtasks">Subtasks</div>
          </div>

          {/* Task Rows */}
          {tasks.map((task) => (
            <TaskTableRow
              key={task.id}
              task={task}
              project={project}
              isDone={stage.status === 'DONE' || task.status === 'DONE' || task.status === 'CANCELLED'}
              onSelect={onSelectTask}
              onToggleDone={onToggleDone}
              onStatusChange={onStatusChange}
            />
          ))}

          {/* Empty Row if 0 tasks and not adding */}
          {tasks.length === 0 && !isAdding && (
            <div className="task-table-empty">
              No tasks in {stage.label.toLowerCase()}
            </div>
          )}

          {/* Inline Add Task Row */}
          {isAdding ? (
            <div className="task-table-inline-add-row" onClick={(e) => e.stopPropagation()}>
              <div className="task-table-col col-check">
                <Plus size={12} strokeWidth={2} style={{ color: 'var(--text-tertiary)', margin: 'auto' }} />
              </div>
              <input
                ref={inlineInputRef}
                type="text"
                className="task-table-inline-input"
                placeholder="What needs to be done? (press Enter to save, Esc to cancel)"
                value={inlineTitle}
                onChange={(e) => onInlineTitleChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    onSubmitInlineAdd()
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    onCancelAdd()
                  }
                }}
              />
              <div className="task-table-inline-actions">
                <button
                  type="button"
                  className="task-table-inline-btn primary"
                  onClick={onSubmitInlineAdd}
                  disabled={!inlineTitle.trim()}
                >
                  Add
                </button>
                <button
                  type="button"
                  className="task-table-inline-btn secondary"
                  onClick={onCancelAdd}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="task-table-inline-add-trigger"
              onClick={onStartAdd}
            >
              <Plus size={11} strokeWidth={2.5} />
              <span>Add task...</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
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
  const titleRef = useRef<HTMLInputElement>(null)

  useEffect(() => { setTimeout(() => titleRef.current?.focus(), 50) }, [])

  const submit = async () => {
    if (!title.trim()) { setError('Title is required'); return }
    setLoading(true); setError(null)
    try {
      await createTask({
        projectId, columnId: colId, title: title.trim(),
        description: description || undefined,
        priority,
        dueDate: dueDate ? new Date(dueDate).toISOString() : undefined,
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
          <button className="modal-close" onClick={onClose}><X size={14} strokeWidth={2} /></button>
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

          <div className="modal-row">
            <div className="modal-field">
              <label className="modal-label">Column</label>
              <select className="modal-select" value={colId} onChange={e => setColId(e.target.value)}>
                {columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="modal-field">
              <label className="modal-label">Priority</label>
              <select className="modal-select" value={priority} onChange={e => setPriority(e.target.value as TaskPriority)}>
                {(Object.keys(PRIORITY_CONFIG) as TaskPriority[]).map(p => (
                  <option key={p} value={p}>{PRIORITY_CONFIG[p].label}</option>
                ))}
              </select>
            </div>
            <div className="modal-field">
              <label className="modal-label">Due date</label>
              <input type="date" className="modal-select" value={dueDate} onChange={e => setDueDate(e.target.value)} />
            </div>
          </div>

          {error && <p style={{ fontSize: '13px', color: 'var(--error)', marginTop: '0.5rem' }}>{error}</p>}
        </div>

        <div className="modal-footer">
          <button className="modal-btn secondary" onClick={onClose}>Cancel</button>
          <button className="modal-btn primary" onClick={submit} disabled={loading}>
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
    fetchProjects, setActiveProject, createTask, updateTask, moveTask, selectTask, fetchTaskById,
  } = useTaskStore()

  const channels = useChatStore((s) => s.channels)
  const sidebarCollapsed = useUIStore((s) => s.sidebarCollapsed)

  const [view, setView]                   = useState<'board' | 'list'>(() => searchParams.get('subview') === 'list' ? 'list' : 'board')
  const [createTaskCol, setCreateTaskCol] = useState<string | null>(null)
  const [showCreateProject, setShowCreateProject] = useState(false)

  // ── Drag-and-drop state ──────────────────────────────────────────────
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null)
  const [dragOverColId, setDragOverColId] = useState<string | null>(null)
  const [dragOverTarget, setDragOverTarget] = useState<{ taskId: string; edge: 'top' | 'bottom' } | null>(null)

  // ── Collapsible status sections & inline add state for List View ───────
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({})
  const [addingSection, setAddingSection] = useState<TaskStatus | null>(null)
  const [inlineTitleByStatus, setInlineTitleByStatus] = useState<Record<string, string>>({})

  const { setLabel } = useBreadcrumbStore()
  const tenant = useAuthStore((s) => s.tenant)
  const currentUser = useAuthStore((s) => s.user)
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>([])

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

  // Fetch workspace members for assignee chips
  useEffect(() => {
    let isMounted = true
    if (tenant?.workspaceId) {
      workspaceSettingsApi.getMembers(tenant.workspaceId)
        .then(data => { if (isMounted) setWorkspaceMembers(data) })
        .catch(() => {})
    }
    return () => { isMounted = false }
  }, [tenant?.workspaceId])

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
    if (set.size === 0) {
      ;['Frontend', 'Backend', 'API', 'Bug', 'Design', 'P0'].forEach((t) => set.add(t))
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
          if (currentUser?.id && (task.reporterId !== currentUser.id || task.assigneeId === currentUser.id)) return false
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
          if (!statusFilter.includes(task.status)) return false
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
  }, [tasksByColumn, projects, activeProject, searchQuery, assigneeFilter, priorityFilter, statusFilter, tagFilter, sortBy, searchParams, currentUser])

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

  // ── Derived tasks grouped by workflow status for List View ────────────
  const doneColumnIds = useMemo(
    () => new Set(columns.filter(c => isDoneColumnName(c.name)).map(c => c.id)),
    [columns]
  )

  const tasksByStatus = useMemo(() => {
    const map: Record<TaskStatus, Task[]> = {
      TODO: [],
      IN_PROGRESS: [],
      IN_REVIEW: [],
      DONE: [],
      CANCELLED: [],
    }
    for (const tasks of Object.values(filteredTasksByColumn)) {
      for (const t of tasks) {
        const effectiveStatus: TaskStatus =
          doneColumnIds.has(t.columnId) && t.status !== 'DONE' && t.status !== 'CANCELLED'
            ? 'DONE'
            : t.status
        if (map[effectiveStatus]) {
          map[effectiveStatus].push(t)
        } else {
          map.TODO.push(t)
        }
      }
    }

    if (sortBy !== 'default') {
      const sortFn = (a: Task, b: Task) => {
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
      }
      for (const s of Object.keys(map) as TaskStatus[]) {
        map[s].sort(sortFn)
      }
    }

    return map
  }, [filteredTasksByColumn, sortBy, doneColumnIds])

  // Filter display stages if status filter is active
  const displayStages = useMemo(() => {
    if (statusFilter.length === 0) return WORKFLOW_STAGES
    return WORKFLOW_STAGES.filter(stage => statusFilter.includes(stage.status))
  }, [statusFilter])

  const toggleCollapse = (status: TaskStatus) => {
    setCollapsedSections(prev => ({ ...prev, [status]: !prev[status] }))
  }

  const findColumnForStatus = (status: TaskStatus): Column | undefined => {
    return columns.find(c => inferStatusFromColumnName(c.name) === status)
  }

  const getColumnIdForStatus = (status: TaskStatus): string | undefined => {
    if (!columns.length) return undefined
    return findColumnForStatus(status)?.id ?? columns[0]?.id
  }

  const handleInlineCreateTask = async (status: TaskStatus) => {
    const title = (inlineTitleByStatus[status] ?? '').trim()
    if (!title || !activeProjectId) return
    const colId = getColumnIdForStatus(status)
    if (!colId) return

    try {
      await createTask({
        projectId: activeProjectId,
        columnId: colId,
        title,
        status,
        priority: 'MEDIUM',
      })
      setInlineTitleByStatus(prev => ({ ...prev, [status]: '' }))
      setAddingSection(null)
    } catch (err) {
      console.error('Failed to create task inline', err)
    }
  }

  // Sync view state when subview search param changes
  useEffect(() => {
    const sv = searchParams.get('subview')
    setView(sv === 'list' ? 'list' : 'board')
  }, [searchParams])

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

  // Load projects on mount
  useEffect(() => { fetchProjects(); return () => setLabel(null) }, [])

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

  const handleViewChange = (newView: 'board' | 'list') => {
    setView(newView)
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      if (newView === 'board') {
        next.set('subview', 'board')
      } else {
        next.set('subview', 'list')
      }
      return next
    })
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

            {/* View tabs */}
            <div className="tasks-view-tabs">
              <button
                type="button"
                className={`tasks-view-tab${view === 'board' ? ' active' : ''}`}
                onClick={() => handleViewChange('board')}
                title="Board view"
              >
                <LayoutGrid size={12} strokeWidth={1.75} />
                <span>Board</span>
              </button>
              <button
                type="button"
                className={`tasks-view-tab${view === 'list' ? ' active' : ''}`}
                onClick={() => handleViewChange('list')}
                title="List view"
              >
                <List size={12} strokeWidth={1.75} />
                <span>List</span>
              </button>
            </div>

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
      {!columnsLoading && view === 'board' && (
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

      {/* ── List view (High-Density Status Table Grid) ── */}
      {!columnsLoading && view === 'list' && (
        <div className="tasks-list-view">
          {displayStages.map(stage => (
            <TaskTableStatusSection
              key={stage.status}
              stage={stage}
              project={activeProject}
              tasks={tasksByStatus[stage.status] ?? []}
              isCollapsed={Boolean(collapsedSections[stage.status])}
              onToggleCollapse={() => toggleCollapse(stage.status)}
              onSelectTask={handleSelectTask}
              onToggleDone={handleToggleComplete}
              onStatusChange={handleStatusChange}
              isAdding={addingSection === stage.status}
              onStartAdd={() => {
                setAddingSection(stage.status)
                if (collapsedSections[stage.status]) {
                  setCollapsedSections(prev => ({ ...prev, [stage.status]: false }))
                }
              }}
              onCancelAdd={() => {
                setAddingSection(null)
                setInlineTitleByStatus(prev => ({ ...prev, [stage.status]: '' }))
              }}
              inlineTitle={inlineTitleByStatus[stage.status] ?? ''}
              onInlineTitleChange={(val) => setInlineTitleByStatus(prev => ({ ...prev, [stage.status]: val }))}
              onSubmitInlineAdd={() => handleInlineCreateTask(stage.status)}
            />
          ))}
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
