/**
 * TaskDetailDrawer — Option B Linear-style open-canvas task drawer.
 *
 * MAIN PANE (left)       : Completion toggle + editable H1 title · Description ·
 *                          Subtasks checklist · Flowing Activity & Comments timeline ·
 *                          Honest chat-style composer.
 * INSPECTOR RAIL (right) : Borderless Properties (Status, Priority, Assignee,
 *                          Due date, Tags) · Reporter / Created / Updated metadata.
 *
 * URL Sync: ?taskId=<id> opens the drawer; closing clears the query param.
 * Keyboard: Esc dismisses popups or closes the drawer.
 */

import { useState, useEffect, useRef, useCallback } from 'react'
import {
  X, Copy, Check, Circle, AlertCircle,
  Calendar, Plus, Trash2, Send, ChevronDown,
  User, Flag, Tag, UserPlus, Pencil, ArrowDown,
} from 'lucide-react'
import { useTaskStore, type TaskSubtask, type TaskComment } from '@/stores/task-store'
import { useAuthStore } from '@/stores/auth-store'
import { workspaceSettingsApi, type WorkspaceMember } from '@/lib/settings-api'
import { DateCalendarPopover } from '@/components/tasks/date-calendar-popover'
import { formatDueDateTrigger, formatDueRelative, isoToLocalDateKey, toLocalNoonIso } from '@/lib/date'
import { STATUS_CONFIG, PRIORITY_CONFIG, STATUS_ORDER, PRIORITY_ORDER } from '@/lib/task-meta'
import { getTagColor, getTaskTags, parseTags, type Task, type TaskPriority, type TaskStatus } from '@/types'
import { getAvatarColor, getInitials } from '@/lib/avatar'
import { formatTaskCode } from '@/lib/task-code'

// ---------------------------------------------------------------------------
// Helpers to read storage without calling Zustand set during render
// ---------------------------------------------------------------------------

function getInitialSubtasks(taskId: string): TaskSubtask[] {
  try {
    const raw = localStorage.getItem(`task_subtasks_${taskId}`)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function getInitialComments(
  taskId: string,
  initialSysComment?: { authorId: string; authorName: string; createdAt: string }
): TaskComment[] {
  try {
    const raw = localStorage.getItem(`task_comments_${taskId}`)
    if (raw) return JSON.parse(raw)
  } catch {}
  if (initialSysComment) {
    return [
      {
        id: 'sys-init',
        authorId: initialSysComment.authorId,
        authorName: initialSysComment.authorName,
        content: 'created this task',
        createdAt: initialSysComment.createdAt,
        isSystem: true,
      },
    ]
  }
  return []
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatRelTime(dateStr: string): string {
  const ts = new Date(dateStr).getTime()
  if (isNaN(ts)) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return 'just now'
  const m = Math.floor(diffSec / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d ago`
  const w = Math.floor(d / 7)
  if (w < 5) return `${w}w ago`
  const mo = Math.floor(d / 30)
  if (mo < 12) return `${mo}mo ago`
  const y = Math.floor(d / 365)
  return `${y}y ago`
}

function formatFullDateTime(dateStr: string): string {
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return ''
  return d.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatSystemContent(authorName: string, content: string): string {
  const lower = content.trim().toLowerCase()
  if (
    lower === 'assigned this task to themselves' ||
    lower === `assigned to ${authorName.trim().toLowerCase()}`
  ) {
    return 'self-assigned this task'
  }
  return content
}

// ---------------------------------------------------------------------------
// Avatar Component
// ---------------------------------------------------------------------------

function Avatar({ name, size = 24 }: { name: string; size?: number }) {
  const safeName = name || 'User'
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
        fontSize: Math.max(11, Math.round(size * 0.42)),
        fontWeight: 700,
        color: '#fff',
        flexShrink: 0,
        letterSpacing: '-0.01em',
        boxShadow: '0 0 0 1px var(--border-subtle)',
      }}
    >
      {getInitials(safeName)}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface TaskDetailDrawerProps {
  task: Task
  projectName: string
  onClose: () => void
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export function TaskDetailDrawer({ task, projectName, onClose }: TaskDetailDrawerProps) {
  const currentUser = useAuthStore((s) => s.user)
  const tenant = useAuthStore((s) => s.tenant)
  const projects = useTaskStore((s) => s.projects)

  const {
    updateTask,
    deleteTask,
    getSubtasks,
    addSubtask,
    toggleSubtask,
    deleteSubtask,
    getComments,
    addComment,
  } = useTaskStore()

  // ── Editable fields ───────────────────────────────────────────────────
  const [title, setTitle] = useState(task.title)
  const [editingTitle, setEditingTitle] = useState(false)
  const titleInputRef = useRef<HTMLTextAreaElement>(null)

  const [description, setDescription] = useState(task.description ?? '')
  const [editingDesc, setEditingDesc] = useState(false)
  const [descSaving, setDescSaving] = useState(false)

  const [status, setStatus] = useState<TaskStatus>(task.status)
  const [priority, setPriority] = useState<TaskPriority>(task.priority)
  const [dueDate, setDueDate] = useState<string>(task.dueDate ?? '')
  const [assignee, setAssignee] = useState(task.assignee ?? null)

  // ── Dropdown states ───────────────────────────────────────────────────
  const [statusOpen, setStatusOpen] = useState(false)
  const [priorityOpen, setPriorityOpen] = useState(false)
  const [assigneeOpen, setAssigneeOpen] = useState(false)
  const [dueDateOpen, setDueDateOpen] = useState(false)
  const [tagsOpen, setTagsOpen] = useState(false)

  // ── Workspace members for Assignee picker ──────────────────────────────
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [membersLoading, setMembersLoading] = useState(false)

  // ── Subtasks state (safe local storage read on mount — no store mutation during render) ──
  const [subtasks, setSubtasksState] = useState<TaskSubtask[]>(() => getInitialSubtasks(task.id))
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('')

  // ── Comments state (safe local storage read on mount — no store mutation during render) ──
  const [comments, setCommentsState] = useState<TaskComment[]>(() =>
    getInitialComments(task.id, {
      authorId: task.reporterId,
      authorName: task.reporter?.displayName ?? 'Team member',
      createdAt: task.createdAt,
    })
  )
  const [commentInput, setCommentInput] = useState('')
  const [sendingComment, setSendingComment] = useState(false)
  const commentsBottomRef = useRef<HTMLDivElement>(null)
  const shouldScrollCommentsRef = useRef(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const [showJumpToLatest, setShowJumpToLatest] = useState(false)

  // ── Tags & Labels state ───────────────────────────────────────────────
  const [tags, setTags] = useState<string[]>(() => {
    const parsed = parseTags(task.labels)
    return parsed.length > 0 ? parsed : getTaskTags(task)
  })
  const [customTagInput, setCustomTagInput] = useState('')
  const customTagInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (tagsOpen) {
      setTimeout(() => customTagInputRef.current?.focus(), 50)
    }
  }, [tagsOpen])

  // ── Copy link & Delete dialog state ───────────────────────────────────
  const [copied, setCopied] = useState(false)
  const [deleteDialog, setDeleteDialog] = useState<'confirm' | 'unauthorized' | null>(null)
  const [deletingTask, setDeletingTask] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // ── Derived values ────────────────────────────────────────────────────
  const taskId = task.id
  const taskProject = projects.find((p) => p.id === task.projectId) ?? { name: projectName, key: null }
  const taskCode = formatTaskCode(task, taskProject)
  const completedSubtasks = subtasks.filter((s) => s.done).length
  const subtaskProgress = subtasks.length > 0 ? Math.round((completedSubtasks / subtasks.length) * 100) : 0
  const commentCount = comments.filter((c) => !c.isSystem).length
  const isDone = status === 'DONE'
  const actorRole = tenant?.role
  const canDeleteTask =
    actorRole === 'OWNER' ||
    actorRole === 'ADMIN' ||
    actorRole === 'MANAGER' ||
    (Boolean(currentUser?.id) && task.reporterId === currentUser?.id)

  // ── Fetch workspace members for member picker ─────────────────────────
  useEffect(() => {
    let isMounted = true
    if (tenant?.workspaceId) {
      setMembersLoading(true)
      workspaceSettingsApi
        .getMembers(tenant.workspaceId)
        .then((data) => {
          if (isMounted) setMembers(data)
        })
        .catch(() => {
          // fallback with current user and assignee
          if (isMounted && currentUser) {
            setMembers([
              {
                id: currentUser.id,
                email: currentUser.email,
                displayName: currentUser.displayName,
                role: 'MEMBER',
                joinedAt: new Date().toISOString(),
              },
            ])
          }
        })
        .finally(() => {
          if (isMounted) setMembersLoading(false)
        })
    }
    return () => {
      isMounted = false
    }
  }, [tenant?.workspaceId, currentUser])

  // ── Sync when task prop updates (runs safely inside useEffect) ─────────
  useEffect(() => {
    setTitle(task.title)
    setDescription(task.description ?? '')
    setStatus(task.status)
    setPriority(task.priority)
    setDueDate(task.dueDate ?? '')
    setAssignee(task.assignee ?? null)
    const parsed = parseTags(task.labels)
    setTags(parsed.length > 0 ? parsed : getTaskTags(task))
    setSubtasksState(getSubtasks(task.id))
    setCommentsState(
      getComments(task.id, {
        authorId: task.reporterId,
        authorName: task.reporter?.displayName ?? 'Team member',
        createdAt: task.createdAt,
      })
    )
    setDeleteDialog(null)
    setDeleteError(null)
    setDeletingTask(false)
    shouldScrollCommentsRef.current = false
  }, [task.id, task.updatedAt, task.labels, getSubtasks, getComments])

  // ── Close popovers on outside click ──────────────────────────────────
  useEffect(() => {
    if (!statusOpen && !priorityOpen && !assigneeOpen && !dueDateOpen && !tagsOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (
        !target.closest('.tdd-dropdown') &&
        !target.closest('.tdd-pill-btn') &&
        !target.closest('.tdd-add-tag-btn')
      ) {
        setStatusOpen(false)
        setPriorityOpen(false)
        setAssigneeOpen(false)
        setDueDateOpen(false)
        setTagsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [statusOpen, priorityOpen, assigneeOpen, dueDateOpen, tagsOpen])

  // ── Esc key dismisses open popover or closes drawer ───────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (deleteDialog) {
          if (!deletingTask) {
            setDeleteDialog(null)
            setDeleteError(null)
          }
        } else if (statusOpen || priorityOpen || assigneeOpen || dueDateOpen || tagsOpen) {
          setStatusOpen(false)
          setPriorityOpen(false)
          setAssigneeOpen(false)
          setDueDateOpen(false)
          setTagsOpen(false)
        } else if (editingTitle) {
          setTitle(task.title)
          setEditingTitle(false)
        } else if (editingDesc) {
          setDescription(task.description ?? '')
          setEditingDesc(false)
        } else {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [statusOpen, priorityOpen, assigneeOpen, dueDateOpen, tagsOpen, editingTitle, editingDesc, deleteDialog, deletingTask, onClose, task])

  // ── Scroll to newest comment only after user submits in this session ─
  useEffect(() => {
    if (!shouldScrollCommentsRef.current) return
    shouldScrollCommentsRef.current = false
    commentsBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [comments.length])

  // ── Floating "Latest" jump button visibility ──────────────────────────
  const updateJumpVisibility = useCallback(() => {
    const el = window.innerWidth <= 860 ? bodyRef.current : mainRef.current
    if (!el) {
      setShowJumpToLatest(false)
      return
    }
    const overflows = el.scrollHeight - el.clientHeight > 40
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    setShowJumpToLatest(overflows && distFromBottom > 120)
  }, [])

  useEffect(() => {
    const mainEl = mainRef.current
    const bodyEl = bodyRef.current
    mainEl?.addEventListener('scroll', updateJumpVisibility, { passive: true })
    bodyEl?.addEventListener('scroll', updateJumpVisibility, { passive: true })
    window.addEventListener('resize', updateJumpVisibility)
    return () => {
      mainEl?.removeEventListener('scroll', updateJumpVisibility)
      bodyEl?.removeEventListener('scroll', updateJumpVisibility)
      window.removeEventListener('resize', updateJumpVisibility)
    }
  }, [updateJumpVisibility])

  useEffect(() => {
    const raf = window.requestAnimationFrame(updateJumpVisibility)
    return () => window.cancelAnimationFrame(raf)
  }, [task.id, subtasks.length, comments.length, updateJumpVisibility])

  // ── Handlers ──────────────────────────────────────────────────────────

  const handleAddTag = async (tagName: string) => {
    const clean = tagName.trim()
    if (!clean) return
    if (tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setCustomTagInput('')
      return
    }
    const nextTags = [...tags, clean]
    setTags(nextTags)
    setCustomTagInput('')
    setTagsOpen(false)
    const labelsStr = JSON.stringify(nextTags)
    await updateTask(taskId, { labels: labelsStr })
    const entry = addComment(taskId, {
      authorId: currentUser?.id ?? '',
      authorName: currentUser?.displayName ?? 'You',
      content: `added tag "${clean}"`,
      isSystem: true,
    })
    setCommentsState((prev) => [...prev, entry])
  }

  const handleRemoveTag = async (tagToRemove: string) => {
    const nextTags = tags.filter((t) => t !== tagToRemove)
    setTags(nextTags)
    const labelsStr = JSON.stringify(nextTags)
    await updateTask(taskId, { labels: labelsStr })
    const entry = addComment(taskId, {
      authorId: currentUser?.id ?? '',
      authorName: currentUser?.displayName ?? 'You',
      content: `removed tag "${tagToRemove}"`,
      isSystem: true,
    })
    setCommentsState((prev) => [...prev, entry])
  }

  const handleTitleSave = useCallback(async () => {
    setEditingTitle(false)
    const trimmed = title.trim()
    if (trimmed && trimmed !== task.title) {
      await updateTask(taskId, { title: trimmed })
    } else if (!trimmed) {
      setTitle(task.title)
    }
  }, [title, task.title, taskId, updateTask])

  const handleDescSave = useCallback(async () => {
    setEditingDesc(false)
    const cleanDesc = description.trim()
    if (cleanDesc !== (task.description ?? '').trim()) {
      setDescSaving(true)
      try {
        await updateTask(taskId, { description: cleanDesc || undefined })
      } finally {
        setDescSaving(false)
      }
    }
  }, [description, task.description, taskId, updateTask])

  const handleStatusChange = async (newStatus: TaskStatus) => {
    setStatus(newStatus)
    setStatusOpen(false)
    await updateTask(taskId, { status: newStatus })
    const entry = addComment(taskId, {
      authorId: currentUser?.id ?? '',
      authorName: currentUser?.displayName ?? 'You',
      content: `changed status to ${STATUS_CONFIG[newStatus].label}`,
      isSystem: true,
    })
    setCommentsState((prev) => [...prev, entry])
  }

  const handlePriorityChange = async (newPriority: TaskPriority) => {
    setPriority(newPriority)
    setPriorityOpen(false)
    await updateTask(taskId, { priority: newPriority })
    const entry = addComment(taskId, {
      authorId: currentUser?.id ?? '',
      authorName: currentUser?.displayName ?? 'You',
      content: `changed priority to ${PRIORITY_CONFIG[newPriority].label}`,
      isSystem: true,
    })
    setCommentsState((prev) => [...prev, entry])
  }

  const handleAssigneeChange = async (member: WorkspaceMember | null) => {
    setAssigneeOpen(false)
    if (member) {
      setAssignee({ id: member.id, displayName: member.displayName, avatarUrl: member.avatarUrl })
      await updateTask(taskId, { assigneeId: member.id })
      const entry = addComment(taskId, {
        authorId: currentUser?.id ?? '',
        authorName: currentUser?.displayName ?? 'You',
        content:
          member.id === currentUser?.id
            ? 'self-assigned this task'
            : `assigned to ${member.displayName}`,
        isSystem: true,
      })
      setCommentsState((prev) => [...prev, entry])
    } else {
      setAssignee(null)
      await updateTask(taskId, { assigneeId: null })
      const entry = addComment(taskId, {
        authorId: currentUser?.id ?? '',
        authorName: currentUser?.displayName ?? 'You',
        content: `unassigned this task`,
        isSystem: true,
      })
      setCommentsState((prev) => [...prev, entry])
    }
  }

  const handleDueDateChange = async (val: string) => {
    setDueDateOpen(false)
    const iso = val ? (toLocalNoonIso(val) ?? null) : null
    setDueDate(iso ?? '')
    await updateTask(taskId, { dueDate: iso })
    const entry = addComment(taskId, {
      authorId: currentUser?.id ?? '',
      authorName: currentUser?.displayName ?? 'You',
      content: val
        ? `set due date to ${formatDueDateTrigger(val)}`
        : `cleared the due date`,
      isSystem: true,
    })
    setCommentsState((prev) => [...prev, entry])
  }

  const handleAddSubtask = () => {
    if (!newSubtaskTitle.trim()) return
    const added = addSubtask(taskId, newSubtaskTitle)
    setSubtasksState((prev) => [...prev, added])
    setNewSubtaskTitle('')
  }

  const handleToggleSubtask = (subtaskId: string) => {
    toggleSubtask(taskId, subtaskId)
    setSubtasksState((prev) =>
      prev.map((s) => (s.id === subtaskId ? { ...s, done: !s.done } : s))
    )
  }

  const handleDeleteSubtask = (subtaskId: string) => {
    deleteSubtask(taskId, subtaskId)
    setSubtasksState((prev) => prev.filter((s) => s.id !== subtaskId))
  }

  const handleSendComment = () => {
    if (!commentInput.trim() || sendingComment) return
    const text = commentInput.trim()
    setCommentInput('')
    setSendingComment(true)
    shouldScrollCommentsRef.current = true
    const newEntry = addComment(taskId, {
      authorId: currentUser?.id ?? '',
      authorName: currentUser?.displayName ?? 'You',
      content: text,
      isSystem: false,
    })
    setCommentsState((prev) => [...prev, newEntry])
    setSendingComment(false)
  }

  const handleCopyLink = () => {
    const url = `${window.location.origin}/workspace/tasks?taskId=${taskId}`
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  const handleDeleteButtonClick = () => {
    setDeleteError(null)
    if (!canDeleteTask) {
      setDeleteDialog('unauthorized')
      return
    }
    setDeleteDialog('confirm')
  }

  const confirmDeleteTask = async () => {
    setDeletingTask(true)
    setDeleteError(null)
    try {
      await deleteTask(taskId, task.columnId)
      setDeleteDialog(null)
      onClose()
    } catch (e: any) {
      const msg = e?.response?.data?.error ?? e?.message ?? 'Failed to delete task'
      setDeleteError(typeof msg === 'string' ? msg : 'Failed to delete task')
    } finally {
      setDeletingTask(false)
    }
  }

  const dueDateDisplay = dueDate ? formatDueRelative(dueDate) : null
  const dueDateInputVal = isoToLocalDateKey(dueDate)

  return (
    <>
      {/* Backdrop */}
      <div className="tdd-backdrop" onClick={onClose} aria-hidden="true" />

      {/* Drawer Container */}
      <aside className="tdd-drawer" role="dialog" aria-label={`Task: ${title}`} aria-modal="true">
        {/* ── TOP NAVIGATION HEADER ── */}
        <header className="tdd-nav-header">
          <div className="tdd-breadcrumb">
            <span className="tdd-breadcrumb-project">{projectName}</span>
            <span className="tdd-breadcrumb-sep">/</span>
            <span className="tdd-breadcrumb-id">{taskCode}</span>
          </div>

          <div className="tdd-nav-actions">
            <button
              type="button"
              className="tdd-action-btn"
              onClick={handleCopyLink}
              title="Copy task link"
              aria-label="Copy task link"
            >
              {copied ? (
                <>
                  <Check size={13} strokeWidth={2.5} style={{ color: 'var(--success)' }} />
                  <span style={{ color: 'var(--success)', fontWeight: 600 }}>Copied!</span>
                </>
              ) : (
                <>
                  <Copy size={13} strokeWidth={1.75} />
                  <span>Copy link</span>
                </>
              )}
            </button>

            <button
              type="button"
              className={`tdd-icon-btn${canDeleteTask ? ' danger' : ''}`}
              onClick={handleDeleteButtonClick}
              title={
                canDeleteTask
                  ? 'Delete task'
                  : 'Only the task creator, Managers, Admins, or the Owner can delete this task'
              }
              aria-label={canDeleteTask ? 'Delete task' : 'Delete task (not authorized)'}
              style={!canDeleteTask ? { opacity: 0.5 } : undefined}
            >
              <Trash2 size={14} strokeWidth={1.75} />
            </button>

            <span className="tdd-header-divider" aria-hidden="true" />

            <button
              type="button"
              className="tdd-icon-btn"
              onClick={onClose}
              title="Close drawer (Esc)"
              aria-label="Close drawer"
            >
              <X size={15} strokeWidth={2} />
            </button>
          </div>
        </header>

        {/* ── OPTION B TWO-COLUMN BODY (Main canvas + Inspector rail) ── */}
        <div className="tdd-body" ref={bodyRef}>
          {/* ════════════════════════════════════════════════════════════════
              MAIN PANE: Title · Description · Subtasks · Activity & Composer
             ════════════════════════════════════════════════════════════════ */}
          <div className="tdd-main-wrap">
            <div className="tdd-main" ref={mainRef}>
              <div className="tdd-main-inner">
              {/* Completion toggle + Editable H1 Title */}
              <div className="tdd-title-row">
                <button
                  type="button"
                  className={`tdd-title-check${isDone ? ' checked' : ''}`}
                  onClick={() => handleStatusChange(isDone ? 'TODO' : 'DONE')}
                  title={isDone ? 'Mark as incomplete' : 'Mark as complete'}
                  aria-label={isDone ? 'Mark task as incomplete' : 'Mark task as complete'}
                  aria-pressed={isDone}
                >
                  {isDone && <Check size={11} strokeWidth={3} />}
                </button>

                <div className="tdd-title-container">
                  {editingTitle ? (
                    <textarea
                      ref={titleInputRef}
                      className="tdd-title-input"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      onBlur={handleTitleSave}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          titleInputRef.current?.blur()
                        }
                        if (e.key === 'Escape') {
                          setTitle(task.title)
                          setEditingTitle(false)
                        }
                      }}
                      rows={2}
                      autoFocus
                    />
                  ) : (
                    <h1
                      className={`tdd-title-display${isDone ? ' completed' : ''}`}
                      onClick={() => setEditingTitle(true)}
                      title="Click to edit title inline"
                    >
                      {title}
                      <Pencil size={13} strokeWidth={1.75} className="tdd-title-edit-icon" aria-hidden="true" />
                    </h1>
                  )}
                </div>
              </div>

              {/* Description (open-canvas at rest) */}
              <section className="tdd-section" aria-label="Description">
                <div className="tdd-section-header">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                    <span className="tdd-section-title">Description</span>
                    {!editingDesc && (
                      <button
                        type="button"
                        className="tdd-section-edit-btn"
                        onClick={() => setEditingDesc(true)}
                        aria-label="Edit description"
                        title="Edit description"
                      >
                        <Pencil size={12} strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                  {descSaving && <span className="tdd-section-badge">Saving…</span>}
                </div>

                {editingDesc ? (
                  <div className="tdd-desc-editor-wrap">
                    <textarea
                      className="tdd-desc-textarea"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      onBlur={handleDescSave}
                      placeholder="Add a description, specifications, or notes..."
                      rows={6}
                      autoFocus
                    />
                    <div className="tdd-desc-actions">
                      <button
                        type="button"
                        className="tdd-desc-btn secondary"
                        onClick={() => {
                          setDescription(task.description ?? '')
                          setEditingDesc(false)
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="tdd-desc-btn primary"
                        onClick={handleDescSave}
                      >
                        Done
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`tdd-desc-preview${!description ? ' placeholder' : ''}`}
                    onClick={() => setEditingDesc(true)}
                    title="Click to edit description"
                  >
                    {description || 'Add a description, specifications, or notes...'}
                  </div>
                )}
              </section>

              {/* Subtasks (unboxed list) */}
              <section className="tdd-section" aria-label="Subtasks">
                <div className="tdd-section-header">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span className="tdd-section-title">Subtasks</span>
                    {subtasks.length > 0 && (
                      <span className="tdd-subtask-badge">
                        {completedSubtasks}/{subtasks.length}
                      </span>
                    )}
                  </div>
                </div>

                {subtasks.length > 0 && (
                  <div className="tdd-progress-bar-track">
                    <div
                      className="tdd-progress-bar-fill"
                      style={{
                        width: `${subtaskProgress}%`,
                        background: subtaskProgress === 100 ? 'var(--success)' : 'var(--accent-brand)',
                      }}
                    />
                  </div>
                )}

                <div className="tdd-subtasks-list">
                  {subtasks.map((st) => (
                    <div key={st.id} className="tdd-subtask-row">
                      <button
                        type="button"
                        className={`tdd-subtask-checkbox${st.done ? ' checked' : ''}`}
                        onClick={() => handleToggleSubtask(st.id)}
                        aria-label={st.done ? 'Mark incomplete' : 'Mark complete'}
                      >
                        {st.done && <Check size={10} strokeWidth={3} />}
                      </button>

                      <span className={`tdd-subtask-label${st.done ? ' completed' : ''}`}>
                        {st.title}
                      </span>

                      <button
                        type="button"
                        className="tdd-subtask-delete-btn"
                        onClick={() => handleDeleteSubtask(st.id)}
                        title="Delete subtask"
                        aria-label="Delete subtask"
                      >
                        <Trash2 size={12} strokeWidth={1.75} />
                      </button>
                    </div>
                  ))}

                  <div className="tdd-subtask-add-row">
                    <Plus size={13} strokeWidth={2} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                    <input
                      type="text"
                      className="tdd-subtask-input"
                      placeholder="Add subtask (press Enter)"
                      value={newSubtaskTitle}
                      onChange={(e) => setNewSubtaskTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleAddSubtask()
                        }
                      }}
                    />
                    {newSubtaskTitle.trim() && (
                      <button
                        type="button"
                        className="tdd-subtask-add-btn"
                        onClick={handleAddSubtask}
                      >
                        Add
                      </button>
                    )}
                  </div>
                </div>
              </section>

              {/* Activity & Comments timeline (flows in main scroll) */}
              <section className="tdd-section tdd-activity-section" aria-label="Activity">
                <div className="tdd-section-header">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span className="tdd-section-title">Activity</span>
                    {commentCount > 0 && (
                      <span className="tdd-activity-badge">
                        {commentCount === 1 ? '1 comment' : `${commentCount} comments`}
                      </span>
                    )}
                  </div>
                </div>

                {comments.length > 0 && (
                  <div className="tdd-timeline">
                    {comments.map((entry) =>
                      entry.isSystem ? (
                        <div key={entry.id} className="tdd-timeline-item system">
                          <div className="tdd-activity-marker" aria-hidden="true">
                            <span className="tdd-activity-dot" />
                          </div>
                          <div className="tdd-activity-content">
                            <span className="tdd-activity-author">{entry.authorName}</span>
                            <span className="tdd-activity-text">{formatSystemContent(entry.authorName, entry.content)}</span>
                            <span
                              className="tdd-activity-time"
                              title={formatFullDateTime(entry.createdAt)}
                            >
                              {formatRelTime(entry.createdAt)}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div key={entry.id} className="tdd-timeline-item comment">
                          <div className="tdd-comment-avatar-col">
                            <Avatar name={entry.authorName} size={26} />
                          </div>
                          <div className="tdd-comment-content">
                            <div className="tdd-comment-meta">
                              <span className="tdd-comment-author">{entry.authorName}</span>
                              <span
                                className="tdd-comment-time"
                                title={formatFullDateTime(entry.createdAt)}
                              >
                                {formatRelTime(entry.createdAt)}
                              </span>
                            </div>
                            <div className="tdd-comment-body">{entry.content}</div>
                          </div>
                        </div>
                      )
                    )}
                    <div ref={commentsBottomRef} />
                  </div>
                )}

                {/* Honest chat-style composer shell */}
                <div className="tdd-composer-row" ref={composerRef}>
                  <Avatar name={currentUser?.displayName ?? 'You'} size={26} />
                  <div className="tdd-comment-box">
                    <textarea
                      className="tdd-comment-textarea"
                      placeholder="Write a comment..."
                      value={commentInput}
                      onChange={(e) => setCommentInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          handleSendComment()
                        }
                      }}
                      rows={2}
                    />
                    <div className="tdd-comment-box-footer">
                      <span className="tdd-comment-hint">Enter to send · Shift+Enter for newline</span>
                      <button
                        type="button"
                        className="tdd-comment-send-btn"
                        onClick={handleSendComment}
                        disabled={!commentInput.trim() || sendingComment}
                        title="Send comment"
                      >
                        <Send size={12} strokeWidth={2} />
                        <span>Send</span>
                      </button>
                    </div>
                  </div>
                </div>
              </section>
              </div>
            </div>

            {showJumpToLatest && (
              <button
                type="button"
                className="tdd-jump-latest-btn"
                onClick={() => composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })}
                title="Jump to latest comment"
                aria-label="Jump to latest comment"
              >
                <ArrowDown size={13} strokeWidth={2.25} aria-hidden="true" />
                <span>Latest</span>
              </button>
            )}
          </div>

          {/* ════════════════════════════════════════════════════════════════
              RIGHT INSPECTOR RAIL: Details + Read-only Metadata
             ════════════════════════════════════════════════════════════════ */}
          <div className="tdd-inspector">
            <h2 className="tdd-inspector-heading">Details</h2>

            <div className="tdd-props-list">
              {/* Status */}
              <div className="tdd-prop-row">
                <div className="tdd-prop-label">
                  <Circle size={12} strokeWidth={2} />
                  <span>Status</span>
                </div>
                <div className="tdd-prop-control">
                  <button
                    type="button"
                    className="tdd-pill-btn"
                    onClick={() => {
                      setStatusOpen((v) => !v)
                      setPriorityOpen(false)
                      setAssigneeOpen(false)
                      setDueDateOpen(false)
                      setTagsOpen(false)
                    }}
                    style={{ color: STATUS_CONFIG[status].color, background: STATUS_CONFIG[status].bg }}
                  >
                    {(() => {
                      const Icon = STATUS_CONFIG[status].icon
                      return <Icon size={12} strokeWidth={2} />
                    })()}
                    <span>{STATUS_CONFIG[status].label}</span>
                    <ChevronDown size={11} strokeWidth={2} style={{ opacity: 0.6 }} />
                  </button>

                  {statusOpen && (
                    <div className="tdd-dropdown" onClick={(e) => e.stopPropagation()}>
                      {STATUS_ORDER.map((s) => {
                        const cfg = STATUS_CONFIG[s]
                        const Icon = cfg.icon
                        return (
                          <button
                            key={s}
                            type="button"
                            className={`tdd-dropdown-item${status === s ? ' active' : ''}`}
                            onClick={() => handleStatusChange(s)}
                          >
                            <Icon size={13} strokeWidth={2} style={{ color: cfg.color, flexShrink: 0 }} />
                            <span>{cfg.label}</span>
                            {status === s && <Check size={12} strokeWidth={2.5} style={{ marginLeft: 'auto', color: cfg.color }} />}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Priority */}
              <div className="tdd-prop-row">
                <div className="tdd-prop-label">
                  <Flag size={12} strokeWidth={2} />
                  <span>Priority</span>
                </div>
                <div className="tdd-prop-control">
                  <button
                    type="button"
                    className="tdd-pill-btn"
                    onClick={() => {
                      setPriorityOpen((v) => !v)
                      setStatusOpen(false)
                      setAssigneeOpen(false)
                      setDueDateOpen(false)
                      setTagsOpen(false)
                    }}
                    style={{
                      color: PRIORITY_CONFIG[priority].color,
                      background: PRIORITY_CONFIG[priority].bg,
                    }}
                  >
                    {(() => {
                      const Icon = PRIORITY_CONFIG[priority].icon
                      return <Icon size={12} strokeWidth={2.25} />
                    })()}
                    <span>{PRIORITY_CONFIG[priority].label}</span>
                    <ChevronDown size={11} strokeWidth={2} style={{ opacity: 0.6 }} />
                  </button>

                  {priorityOpen && (
                    <div className="tdd-dropdown" onClick={(e) => e.stopPropagation()}>
                      {PRIORITY_ORDER.map((p) => {
                        const cfg = PRIORITY_CONFIG[p]
                        const Icon = cfg.icon
                        return (
                          <button
                            key={p}
                            type="button"
                            className={`tdd-dropdown-item${priority === p ? ' active' : ''}`}
                            onClick={() => handlePriorityChange(p)}
                          >
                            <Icon size={13} strokeWidth={2.25} style={{ color: cfg.color, flexShrink: 0 }} />
                            <span style={{ color: priority === p ? undefined : cfg.color, fontWeight: 500 }}>
                              {cfg.label}
                            </span>
                            {priority === p && <Check size={12} strokeWidth={2.5} style={{ marginLeft: 'auto', color: cfg.color }} />}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Assignee */}
              <div className="tdd-prop-row">
                <div className="tdd-prop-label">
                  <User size={12} strokeWidth={2} />
                  <span>Assignee</span>
                </div>
                <div className="tdd-prop-control">
                  <button
                    type="button"
                    className="tdd-pill-btn tdd-pill-btn--ghost"
                    onClick={() => {
                      setAssigneeOpen((v) => !v)
                      setStatusOpen(false)
                      setPriorityOpen(false)
                      setDueDateOpen(false)
                      setTagsOpen(false)
                    }}
                  >
                    {assignee ? (
                      <>
                        <Avatar name={assignee.displayName} size={18} />
                        <span className="tdd-pill-text" style={{ color: 'var(--text-primary)', fontWeight: 500 }}>
                          {assignee.displayName}
                        </span>
                      </>
                    ) : (
                      <>
                        <UserPlus size={12} strokeWidth={2} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                        <span className="tdd-pill-text" style={{ color: 'var(--text-tertiary)' }}>Unassigned</span>
                      </>
                    )}
                    <ChevronDown size={11} strokeWidth={2} style={{ opacity: 0.6, flexShrink: 0 }} />
                  </button>

                  {assigneeOpen && (
                    <div className="tdd-dropdown" onClick={(e) => e.stopPropagation()} style={{ minWidth: '14.5rem' }}>
                      <div className="tdd-dropdown-header">Assign to member</div>
                      <button
                        type="button"
                        className={`tdd-dropdown-item${!assignee ? ' active' : ''}`}
                        onClick={() => handleAssigneeChange(null)}
                      >
                        <UserPlus size={13} strokeWidth={1.75} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                        <span>Unassigned</span>
                        {!assignee && <Check size={12} strokeWidth={2.5} style={{ marginLeft: 'auto', color: 'var(--accent-brand)' }} />}
                      </button>

                      {membersLoading && (
                        <div style={{ padding: '0.5rem 0.75rem', fontSize: '13px', color: 'var(--text-secondary)' }}>
                          Loading members…
                        </div>
                      )}

                      {members.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`tdd-dropdown-item${assignee?.id === m.id ? ' active' : ''}`}
                          onClick={() => handleAssigneeChange(m)}
                        >
                          <Avatar name={m.displayName} size={20} />
                          <div style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', flex: 1, minWidth: 0 }}>
                            <span style={{ fontSize: '13.5px', color: 'var(--text-primary)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {m.displayName}
                            </span>
                            <span style={{ fontSize: '12px', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {m.email}
                            </span>
                          </div>
                          {assignee?.id === m.id && <Check size={12} strokeWidth={2.5} style={{ marginLeft: 'auto', color: 'var(--accent-brand)', flexShrink: 0 }} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Due date */}
              <div className="tdd-prop-row">
                <div className="tdd-prop-label">
                  <Calendar size={12} strokeWidth={2} />
                  <span>Due date</span>
                </div>
                <div className="tdd-prop-control">
                  <button
                    type="button"
                    className={`tdd-pill-btn${dueDateDisplay?.urgent ? '' : ' tdd-pill-btn--ghost'}`}
                    title={dueDateDisplay?.tooltip || undefined}
                    onClick={() => {
                      setDueDateOpen((v) => !v)
                      setStatusOpen(false)
                      setPriorityOpen(false)
                      setAssigneeOpen(false)
                      setTagsOpen(false)
                    }}
                    style={{
                      color: dueDateDisplay?.urgent ? 'var(--error)' : dueDateDisplay ? 'var(--text-primary)' : 'var(--text-tertiary)',
                      background: dueDateDisplay?.urgent ? 'var(--error-subtle)' : undefined,
                    }}
                  >
                    <Calendar size={12} strokeWidth={2} style={{ flexShrink: 0 }} />
                    <span className="tdd-pill-text">{dueDateDisplay?.label || 'Set due date'}</span>
                    <ChevronDown size={11} strokeWidth={2} style={{ opacity: 0.6, flexShrink: 0 }} />
                  </button>

                  {dueDateOpen && (
                    <DateCalendarPopover
                      value={dueDateInputVal}
                      onSelect={handleDueDateChange}
                      className="tdd-dropdown date-picker"
                    />
                  )}
                </div>
              </div>

              {/* Tags */}
              <div className="tdd-prop-row tags-row">
                <div className="tdd-prop-label">
                  <Tag size={12} strokeWidth={2} />
                  <span>Tags</span>
                </div>
                <div className="tdd-prop-control tdd-tags-control">
                  <div className="tdd-tags-list">
                    {tags.map((tag) => {
                      const color = getTagColor(tag)
                      return (
                        <span
                          key={tag}
                          className="tdd-tag-chip"
                          style={{
                            backgroundColor: color.bg,
                            color: color.text,
                          }}
                        >
                          <span>{tag}</span>
                          <button
                            type="button"
                            className="tdd-tag-remove"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleRemoveTag(tag)
                            }}
                            title={`Remove tag ${tag}`}
                            aria-label={`Remove tag ${tag}`}
                          >
                            <X size={10} strokeWidth={2.5} />
                          </button>
                        </span>
                      )
                    })}

                    <div className="tdd-add-tag-anchor">
                      <button
                        type="button"
                        className="tdd-add-tag-btn"
                        onClick={() => {
                          setTagsOpen((v) => !v)
                          setStatusOpen(false)
                          setPriorityOpen(false)
                          setAssigneeOpen(false)
                          setDueDateOpen(false)
                        }}
                        title="Add tag"
                      >
                        <Plus size={11} strokeWidth={2.5} />
                        <span>Add tag</span>
                      </button>

                      {tagsOpen && (
                        <div className="tdd-dropdown tags-picker" onClick={(e) => e.stopPropagation()}>
                          <div className="tdd-dropdown-header">Add or create tag</div>

                          <div className="tdd-tag-input-wrap">
                            <input
                              ref={customTagInputRef}
                              type="text"
                              className="tdd-tag-input"
                              placeholder="Type tag name and press Enter..."
                              value={customTagInput}
                              onChange={(e) => setCustomTagInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  handleAddTag(customTagInput)
                                }
                              }}
                            />
                          </div>

                          <div className="tdd-dropdown-header" style={{ marginTop: '0.25rem' }}>Quick suggestions</div>
                          <div className="tdd-tag-suggestions">
                            {['Frontend', 'Backend', 'API', 'Bug', 'Design', 'P0', 'Documentation', 'Refactor'].map((suggested) => {
                              const isAdded = tags.some((t) => t.toLowerCase() === suggested.toLowerCase())
                              const color = getTagColor(suggested)
                              return (
                                <button
                                  key={suggested}
                                  type="button"
                                  className={`tdd-tag-suggestion-chip${isAdded ? ' added' : ''}`}
                                  onClick={() => {
                                    if (!isAdded) handleAddTag(suggested)
                                  }}
                                  disabled={isAdded}
                                  style={{
                                    backgroundColor: isAdded ? 'var(--surface-hover)' : color.bg,
                                    color: isAdded ? 'var(--text-disabled)' : color.text,
                                  }}
                                >
                                  <span>{suggested}</span>
                                  {isAdded && <Check size={9} strokeWidth={2.5} />}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Read-only metadata block */}
            <div className="tdd-meta-block">
              <div className="tdd-meta-row">
                <span className="tdd-meta-label">Reporter</span>
                <span className="tdd-meta-value">
                  {task.reporter?.displayName ? (
                    <>
                      <Avatar name={task.reporter.displayName} size={18} />
                      <span className="tdd-meta-text">{task.reporter.displayName}</span>
                    </>
                  ) : (
                    <span className="tdd-meta-text tdd-meta-muted">Unknown</span>
                  )}
                </span>
              </div>
              <div className="tdd-meta-row">
                <span className="tdd-meta-label">Created</span>
                <span className="tdd-meta-value tdd-meta-text" title={formatFullDateTime(task.createdAt)}>
                  {formatRelTime(task.createdAt)}
                </span>
              </div>
              <div className="tdd-meta-row">
                <span className="tdd-meta-label">Updated</span>
                <span className="tdd-meta-value tdd-meta-text" title={formatFullDateTime(task.updatedAt)}>
                  {formatRelTime(task.updatedAt)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Permission / Delete confirmation modal */}
      {deleteDialog && (
        <>
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'var(--scrim-backdrop)',
              zIndex: 1100,
              backdropFilter: 'blur(3px)',
            }}
            onClick={() => {
              if (!deletingTask) {
                setDeleteDialog(null)
                setDeleteError(null)
              }
            }}
          />
          <div
            className="modal"
            style={{ zIndex: 1101, maxWidth: '25rem' }}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="tdd-delete-modal-title"
          >
            <div className="modal-header">
              <span id="tdd-delete-modal-title" className="modal-title">
                {deleteDialog === 'unauthorized' ? 'Not authorized' : 'Delete task'}
              </span>
              <button
                type="button"
                className="modal-close"
                disabled={deletingTask}
                onClick={() => {
                  setDeleteDialog(null)
                  setDeleteError(null)
                }}
              >
                <X size={14} strokeWidth={2} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {deleteDialog === 'unauthorized' ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.625rem',
                    padding: '0.625rem 0.75rem',
                    borderRadius: '0.5rem',
                    background: 'var(--surface-1)',
                    border: '1px solid var(--border-card)',
                    color: 'var(--text-secondary)',
                    fontSize: '0.875rem',
                    lineHeight: 1.55,
                  }}
                >
                  <AlertCircle size={16} strokeWidth={2} style={{ color: 'var(--warning)', flexShrink: 0, marginTop: '0.125rem' }} />
                  <span>
                    Not authorized — only the task creator, Managers, Admins, or the Owner can delete this task.
                  </span>
                </div>
              ) : (
                <>
                  <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.6, margin: 0 }}>
                    Delete <strong style={{ color: 'var(--text-primary)' }}>{taskCode} · {title}</strong>? This action cannot be undone.
                  </p>
                  {deleteError && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '0.5rem',
                        padding: '0.5rem 0.75rem',
                        borderRadius: '0.5rem',
                        background: 'rgba(239, 68, 68, 0.1)',
                        border: '1px solid rgba(239, 68, 68, 0.35)',
                        color: 'var(--error)',
                        fontSize: '0.8125rem',
                        lineHeight: 1.45,
                      }}
                    >
                      <AlertCircle size={14} strokeWidth={2} style={{ flexShrink: 0, marginTop: '0.125rem' }} />
                      <span>{deleteError}</span>
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="modal-footer">
              {deleteDialog === 'unauthorized' ? (
                <button
                  type="button"
                  className="modal-btn secondary"
                  onClick={() => {
                    setDeleteDialog(null)
                    setDeleteError(null)
                  }}
                >
                  Close
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="modal-btn secondary"
                    disabled={deletingTask}
                    onClick={() => {
                      setDeleteDialog(null)
                      setDeleteError(null)
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="modal-btn"
                    disabled={deletingTask}
                    onClick={confirmDeleteTask}
                    style={{ background: 'var(--error)', color: '#fff' }}
                  >
                    <Trash2 size={13} strokeWidth={2} />
                    {deletingTask ? 'Deleting…' : 'Delete task'}
                  </button>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </>
  )
}
