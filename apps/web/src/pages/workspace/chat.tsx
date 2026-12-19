import { useEffect, useRef, useState, useMemo, useCallback } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import {
  Hash, Lock, Plus, Send, Smile,
  Edit3, Trash2, X, Loader2, MessageSquare,
  Users, CheckSquare, Paperclip, AtSign, User,
  AlertCircle, ArrowUp, Minus, Flag, ArrowDown,
} from 'lucide-react'
import { useChatStore } from '@/stores/chat-store'
import { useAuthStore } from '@/stores/auth-store'
import { useBreadcrumbStore } from '@/stores/breadcrumb-store'
import { useTaskStore } from '@/stores/task-store'
import { messagesApi } from '@/lib/chat-api'
import type { Channel, ChatMessage } from '@/lib/chat-api'
import { workspaceSettingsApi } from '@/lib/settings-api'
import { projectsApi, boardsApi, tasksApi } from '@/lib/tasks-api'
import type { Project, Task, TaskPriority, TaskStatus } from '@/types'
import { getAvatarColor, getInitials } from '@/lib/avatar'
import { deriveProjectPrefix, formatTaskCode, getTaskPrefix, parseTaskCode } from '@/lib/task-code'

// ---------------------------------------------------------------------------
// Emoji quick-picker (minimal — 12 common emojis)
// ---------------------------------------------------------------------------

const QUICK_EMOJIS = ['👍','❤️','😂','🎉','🔥','👀','✅','🙏','😮','😢','💯','🚀']

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatTime(iso: string) {
  const d = new Date(iso)
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

function formatDate(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  }
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%',
      background: getAvatarColor(name),
      border: '1px solid rgba(255, 255, 255, 0.14)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: Math.max(10, Math.round(size * 0.38)), fontWeight: 700, color: '#fff',
      flexShrink: 0, letterSpacing: '-0.01em', lineHeight: 1,
    }}>
      {getInitials(name)}
    </div>
  )
}

function ChannelIcon({ type, size = 13 }: { type: string; size?: number }) {
  if (type === 'DIRECT') return <span style={{ fontSize: size * 1.1, lineHeight: 1 }}>💬</span>
  if (type === 'PRIVATE') return <Lock size={size} strokeWidth={1.75} />
  return <Hash size={size} strokeWidth={1.75} />
}

// ---------------------------------------------------------------------------
// Task Unfurl Components (Feature 6)
// ---------------------------------------------------------------------------

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  TODO:        { label: 'To Do',       color: 'var(--text-tertiary)' },
  IN_PROGRESS: { label: 'In Progress', color: 'var(--accent-brand)' },
  IN_REVIEW:   { label: 'In Review',   color: '#6366f1' },
  DONE:        { label: 'Done',        color: 'var(--success)' },
  CANCELLED:   { label: 'Cancelled',   color: 'var(--text-disabled)' },
}

const PRIORITY_META: Record<string, { label: string; color: string; icon: React.ElementType }> = {
  LOW:    { label: 'Low',    color: 'var(--text-tertiary)', icon: Flag },
  MEDIUM: { label: 'Medium', color: '#3b82f6',              icon: Minus },
  HIGH:   { label: 'High',   color: 'var(--priority-high)', icon: ArrowUp },
  URGENT: { label: 'Urgent', color: 'var(--error)',         icon: AlertCircle },
}

interface TaskUnfurlCardProps {
  code: string // e.g. "MOB-1" or legacy "SYN-K8Z98Q"
  onNavigate: (taskId: string) => void
}

const TASK_REF_REGEX =
  /(?<![A-Za-z0-9/])#([A-Za-z][A-Za-z0-9]{1,5})-([A-Za-z0-9]{1,6})\b|\b([A-Z][A-Z0-9]{1,5})-(\d{1,6})\b|\b(SYN)-([A-Z0-9]{6})\b/g

function extractTaskRefCode(match: RegExpMatchArray): string {
  const prefix = (match[1] ?? match[3] ?? match[5] ?? '').toUpperCase()
  const token = (match[2] ?? match[4] ?? match[6] ?? '').toUpperCase()
  return `${prefix}-${token}`
}

function matchesTaskCodeRef(task: Task, rawCode: string, projectsList: Project[]): boolean {
  const parsed = parseTaskCode(rawCode)
  if (!parsed) return false
  const proj = projectsList.find((p) => p.id === task.projectId) ?? null
  const taskPrefix = getTaskPrefix(task, proj)
  if (task.seqId != null && String(task.seqId) === parsed.token && taskPrefix === parsed.prefix) {
    return true
  }
  const shortId = task.id.slice(-6).toUpperCase()
  return shortId === parsed.token && (parsed.prefix === 'SYN' || parsed.prefix === taskPrefix)
}

async function resolveTaskByCode(
  rawCode: string,
  tasksByColumn: Record<string, Task[]>,
  storeProjects: Project[]
): Promise<{ task: Task; projectsList: Project[] } | null> {
  const allLocal = Object.values(tasksByColumn).flat()
  const localMatch = allLocal.find((t) => matchesTaskCodeRef(t, rawCode, storeProjects))
  if (localMatch) {
    return { task: localMatch, projectsList: storeProjects }
  }

  let currentProjects = storeProjects
  if (currentProjects.length === 0) {
    currentProjects = await projectsApi.list().catch(() => [])
  }

  const parsed = parseTaskCode(rawCode)
  const prioritizedProjects = parsed
    ? [...currentProjects].sort((a, b) => {
        const aExact = a.key?.toUpperCase() === parsed.prefix ? 0 : 1
        const bExact = b.key?.toUpperCase() === parsed.prefix ? 0 : 1
        return aExact - bExact
      })
    : currentProjects

  for (const p of prioritizedProjects) {
    const pTasks = await tasksApi.list({ projectId: p.id }).catch(() => [])
    const found = pTasks.find((t) => matchesTaskCodeRef(t, rawCode, currentProjects))
    if (found) {
      return { task: found, projectsList: currentProjects }
    }
  }
  return null
}

function TaskUnfurlCard({ code, onNavigate }: TaskUnfurlCardProps) {
  const tasksByColumn = useTaskStore((s) => s.tasksByColumn)
  const projects = useTaskStore((s) => s.projects)
  const [resolution, setResolution] = useState<'loading' | 'found' | 'not_found'>('loading')
  const [resolvedTask, setResolvedTask] = useState<Task | null>(null)
  const [resolvedProjects, setResolvedProjects] = useState<Project[]>(projects)

  useEffect(() => {
    let isMounted = true

    const lookup = async () => {
      try {
        const result = await resolveTaskByCode(code, tasksByColumn, projects)
        if (!isMounted) return
        if (result) {
          setResolvedTask(result.task)
          setResolvedProjects(result.projectsList)
          setResolution('found')
        } else {
          setResolution('not_found')
        }
      } catch {
        if (isMounted) {
          setResolution('not_found')
        }
      }
    }

    lookup()

    return () => {
      isMounted = false
    }
  }, [code, tasksByColumn, projects])

  if (resolution === 'loading') {
    return (
      <div className="task-unfurl-card" style={{ cursor: 'default' }}>
        <div className="task-unfurl-card-accent" />
        <div className="task-unfurl-card-body">
          <div className="task-unfurl-card-top">
            <span className="msg-task-badge-code">{code.toUpperCase()}</span>
            <div className="task-unfurl-card-skeleton" />
          </div>
        </div>
      </div>
    )
  }

  if (resolution === 'not_found' || !resolvedTask) {
    return (
      <div className="task-unfurl-card" style={{ cursor: 'default', opacity: 0.85 }}>
        <div className="task-unfurl-card-accent" style={{ background: 'var(--border-zone)' }} />
        <div className="task-unfurl-card-body">
          <div className="task-unfurl-card-top">
            <span className="msg-task-badge-code" style={{ opacity: 0.7 }}>
              {code.toUpperCase()}
            </span>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Task not found in this workspace
            </span>
          </div>
        </div>
      </div>
    )
  }

  const statusInfo = STATUS_CONFIG[resolvedTask.status] || STATUS_CONFIG.TODO
  const priorityInfo = PRIORITY_META[resolvedTask.priority] || PRIORITY_META.MEDIUM
  const PriorityIcon = priorityInfo.icon
  const assigneeName = resolvedTask.assignee?.displayName || 'Unassigned'
  const resolvedProject =
    resolvedProjects.find((p) => p.id === resolvedTask.projectId) ??
    projects.find((p) => p.id === resolvedTask.projectId) ??
    null
  const displayCode = formatTaskCode(resolvedTask, resolvedProject)

  return (
    <div
      className="task-unfurl-card"
      onClick={() => onNavigate(resolvedTask.id)}
      title={`Open task: ${resolvedTask.title}`}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onNavigate(resolvedTask.id)
        }
      }}
    >
      <div className="task-unfurl-card-accent" style={{ background: statusInfo.color }} />
      <div className="task-unfurl-card-body">
        <div className="task-unfurl-card-top">
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: statusInfo.color,
              flexShrink: 0,
              display: 'inline-block',
            }}
          />
          <span className="msg-task-badge-code">
            {displayCode}
          </span>
          <span className="task-unfurl-card-title">
            {resolvedTask.title}
          </span>
        </div>
        <div className="task-unfurl-card-meta">
          <span className="task-unfurl-meta-chip">
            <span className="task-unfurl-meta-dot" style={{ background: statusInfo.color }} />
            <span>{statusInfo.label}</span>
          </span>
          <span className="task-unfurl-meta-chip">
            <PriorityIcon size={11} strokeWidth={2.25} style={{ color: priorityInfo.color, flexShrink: 0 }} />
            <span>{priorityInfo.label}</span>
          </span>
          <span className="task-unfurl-meta-chip">
            <User size={11} strokeWidth={2} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
            <span>{assigneeName}</span>
          </span>
        </div>
      </div>
    </div>
  )
}

interface MessageContentProps {
  content: string
  onNavigate: (taskId: string) => void
}

function MessageContent({ content, onNavigate }: MessageContentProps) {
  const tasksByColumn = useTaskStore((s) => s.tasksByColumn)
  const projects = useTaskStore((s) => s.projects)

  // Match #MOB-1, MOB-1, #cpr-12, or legacy SYN-K8Z98Q without triggering on prose hyphens
  const matches = Array.from(content.matchAll(TASK_REF_REGEX))

  const handleTokenClick = async (code: string) => {
    try {
      const result = await resolveTaskByCode(code, tasksByColumn, projects)
      if (result) {
        onNavigate(result.task.id)
      }
    } catch {
      // fallback
    }
  }

  if (matches.length === 0) {
    return <p className="chat-message-content">{content}</p>
  }

  // Unique task codes
  const uniqueCodes: string[] = []
  for (const m of matches) {
    const code = extractTaskRefCode(m)
    if (!uniqueCodes.includes(code)) {
      uniqueCodes.push(code)
    }
  }

  // Render rich cards only when the message consists strictly of task codes (with whitespace/commas)
  interface Segment {
    text: string
    isToken: boolean
    code?: string
  }

  const segments: Segment[] = []
  let lastIndex = 0
  let nonTokenText = ''

  for (const match of matches) {
    const matchIndex = match.index ?? 0
    const matchFull = match[0]
    const fullCode = extractTaskRefCode(match)

    if (matchIndex > lastIndex) {
      const plain = content.slice(lastIndex, matchIndex)
      nonTokenText += plain
      segments.push({
        text: plain,
        isToken: false,
      })
    }

    segments.push({
      text: fullCode,
      isToken: true,
      code: fullCode,
    })

    lastIndex = matchIndex + matchFull.length
  }

  if (lastIndex < content.length) {
    const tail = content.slice(lastIndex)
    nonTokenText += tail
    segments.push({
      text: tail,
      isToken: false,
    })
  }

  const isPastedAlone = nonTokenText.replace(/[\s,]+/g, '') === ''
  if (isPastedAlone && uniqueCodes.length > 0) {
    // Render only the rich interactive unfurl cards
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.375rem', marginTop: '0.25rem' }}>
        {uniqueCodes.map((code) => (
          <TaskUnfurlCard key={code} code={code} onNavigate={onNavigate} />
        ))}
      </div>
    )
  }

  return (
    <p className="chat-message-content">
      {segments.map((seg, i) =>
        seg.isToken && seg.code ? (
          <span
            key={i}
            className="syn-ref-token"
            onClick={() => handleTokenClick(seg.code!)}
            title={`Open task ${seg.code}`}
            role="button"
            tabIndex={0}
          >
            #{seg.text}
          </span>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </p>
  )
}

// ---------------------------------------------------------------------------
// Message bubble
// ---------------------------------------------------------------------------

function shouldOpenPickerDown(triggerEl: HTMLElement | null): boolean {
  if (!triggerEl) return false
  const rect = triggerEl.getBoundingClientRect()
  const scrollParent = triggerEl.closest('.chat-thread, .chat-thread-panel-body')
  if (scrollParent) {
    const parentRect = scrollParent.getBoundingClientRect()
    return rect.top - parentRect.top < 170
  }
  return rect.top < 190
}

function MessageBubble({
  msg,
  isMine,
  isContinued,
  inThread = false,
  onEdit,
  onDelete,
  onReact,
  onCreateTask,
  onOpenThread,
  linkedTask,
}: {
  msg: ChatMessage
  isMine: boolean
  isContinued?: boolean
  inThread?: boolean
  onEdit: (id: string, content: string) => void
  onDelete: (id: string) => void
  onReact: (id: string, emoji: string) => void
  onCreateTask: (msg: ChatMessage) => void
  onOpenThread?: (parentId: string) => void
  linkedTask?: { id: string; title: string; code: string }
}) {
  const currentUserId = useAuthStore((s) => s.user?.id)
  const [hovered, setHovered] = useState(false)
  const [toolbarEmojiOpen, setToolbarEmojiOpen] = useState(false)
  const [inlineEmojiOpen, setInlineEmojiOpen] = useState(false)
  const [pickerDown, setPickerDown] = useState(false)
  const navigate = useNavigate()

  if (msg.isDeleted) {
    return (
      <div className="chat-message deleted">
        <div style={{ width: 28, flexShrink: 0 }} />
        <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', fontStyle: 'italic' }}>
          [This message was deleted]
        </span>
      </div>
    )
  }

  // Group reactions by emoji with ownership and reactor display names
  const reactionMap: Record<string, { emoji: string; count: number; mine: boolean; users: string[] }> = {}
  for (const r of msg.reactions) {
    if (!reactionMap[r.emoji]) {
      reactionMap[r.emoji] = { emoji: r.emoji, count: 0, mine: false, users: [] }
    }
    reactionMap[r.emoji].count++
    if (r.user?.id && currentUserId && r.user.id === currentUserId) {
      reactionMap[r.emoji].mine = true
    }
    const reactorName = r.user?.displayName
    if (reactorName && !reactionMap[r.emoji].users.includes(reactorName)) {
      reactionMap[r.emoji].users.push(reactorName)
    }
  }
  const reactionList = Object.values(reactionMap)
  const replyCount = msg._count?.replies ?? 0

  return (
    <div
      className={`chat-message${hovered ? ' hovered' : ''}${isContinued ? ' continued' : ''}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false)
        setToolbarEmojiOpen(false)
        setInlineEmojiOpen(false)
      }}
    >
      {/* Avatar or Gutter */}
      {isContinued ? (
        <div className="chat-msg-gutter">
          <span className="chat-msg-cont-time">{formatTime(msg.createdAt)}</span>
        </div>
      ) : (
        <Avatar name={msg.author.displayName} size={28} />
      )}

      <div style={{ flex: 1, minWidth: 0 }}>
        {/* Author + time */}
        {!isContinued && (
          <div className="chat-message-header">
            <span className="chat-message-author">{msg.author.displayName}</span>
            <span className="chat-message-time">{formatTime(msg.createdAt)}</span>
            {msg.isEdited && <span style={{ fontSize: '0.625rem', color: 'var(--text-secondary)' }}>(edited)</span>}
          </div>
        )}

        {/* Content with inline SYN-ref detection */}
        <MessageContent
          content={msg.content}
          onNavigate={(taskId) => navigate(`/workspace/tasks?taskId=${taskId}`)}
        />

        {/* Linked task badge */}
        {linkedTask && (
          <div
            className="msg-task-badge"
            onClick={() => navigate(`/workspace/tasks?taskId=${linkedTask.id}`)}
            title={`View task: ${linkedTask.title}`}
          >
            <CheckSquare size={14} strokeWidth={1.75} style={{ color: 'var(--success)', flexShrink: 0 }} />
            <span className="msg-task-badge-code">{linkedTask.code}</span>
            <span className="msg-task-badge-title">
              {linkedTask.title.length > 40 ? `${linkedTask.title.slice(0, 40)}…` : linkedTask.title}
            </span>
          </div>
        )}

        {/* Reactions */}
        {reactionList.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.25rem', marginTop: '0.3125rem' }}>
            {reactionList.map((r) => (
              <button
                key={r.emoji}
                type="button"
                className={`chat-reaction${r.mine ? ' mine' : ''}`}
                title={r.users.length > 0 ? `${r.emoji} ${r.users.join(', ')}` : r.emoji}
                onClick={() => onReact(msg.id, r.emoji)}
              >
                <span>{r.emoji}</span>
                <span>{r.count}</span>
              </button>
            ))}

            <div className="chat-reaction-add-wrap">
              <button
                type="button"
                className={`chat-reaction-add${inlineEmojiOpen ? ' active' : ''}`}
                title="Add reaction"
                aria-label="Add reaction"
                onClick={(e) => {
                  const openDown = shouldOpenPickerDown(e.currentTarget)
                  setPickerDown(openDown)
                  setToolbarEmojiOpen(false)
                  setInlineEmojiOpen((o) => !o)
                }}
              >
                <Plus size={12} strokeWidth={2.25} />
              </button>
              {inlineEmojiOpen && (
                <div className={`chat-emoji-picker${pickerDown ? ' open-down' : ''}`}>
                  {QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      className="chat-emoji-btn"
                      onClick={() => {
                        onReact(msg.id, em)
                        setInlineEmojiOpen(false)
                      }}
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Persistent Thread Reply Trigger */}
        {!inThread && replyCount > 0 && onOpenThread && (
          <button
            type="button"
            className="chat-thread-trigger"
            onClick={() => onOpenThread(msg.id)}
            title="Open thread"
          >
            <MessageSquare size={12} strokeWidth={1.75} />
            <span>
              {replyCount} {replyCount === 1 ? 'reply' : 'replies'}
            </span>
            <span className="chat-thread-trigger-sep" aria-hidden="true">·</span>
            <span className="chat-thread-trigger-cta">View thread ›</span>
          </button>
        )}
      </div>

      {/* Action toolbar (on hover) */}
      {hovered && (
        <div className="chat-message-actions">
          {!inThread && onOpenThread && (
            <button
              type="button"
              className="chat-action-btn"
              onClick={() => onOpenThread(msg.id)}
              title="Reply in thread"
              aria-label="Reply in thread"
            >
              <MessageSquare size={13} strokeWidth={1.75} />
            </button>
          )}

          {/* Create Task button */}
          <button
            type="button"
            className="chat-action-btn"
            onClick={() => onCreateTask(msg)}
            title="Create task from message"
            aria-label="Create task from message"
          >
            <CheckSquare size={13} strokeWidth={1.75} />
          </button>

          {/* Emoji picker */}
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className="chat-action-btn"
              onClick={(e) => {
                const openDown = shouldOpenPickerDown(e.currentTarget)
                setPickerDown(openDown)
                setInlineEmojiOpen(false)
                setToolbarEmojiOpen((o) => !o)
              }}
              title="Add reaction"
              aria-label="Add reaction"
            >
              <Smile size={13} strokeWidth={1.75} />
            </button>
            {toolbarEmojiOpen && (
              <div className={`chat-emoji-picker align-right${pickerDown ? ' open-down' : ''}`}>
                {QUICK_EMOJIS.map((e) => (
                  <button
                    key={e}
                    type="button"
                    className="chat-emoji-btn"
                    onClick={() => {
                      onReact(msg.id, e)
                      setToolbarEmojiOpen(false)
                    }}
                  >
                    {e}
                  </button>
                ))}
              </div>
            )}
          </div>
          {isMine && (
            <>
              <button
                type="button"
                className="chat-action-btn"
                onClick={() => onEdit(msg.id, msg.content)}
                title="Edit message"
                aria-label="Edit message"
              >
                <Edit3 size={13} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className="chat-action-btn danger"
                onClick={() => onDelete(msg.id)}
                title="Delete message"
                aria-label="Delete message"
              >
                <Trash2 size={13} strokeWidth={1.75} />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Create Channel Modal
// ---------------------------------------------------------------------------

function CreateChannelModal({ onClose, onCreated }: { onClose: () => void; onCreated: (c: Channel) => void }) {
  const createChannel = useChatStore((s) => s.createChannel)
  const [name,  setName]  = useState('')
  const [desc,  setDesc]  = useState('')
  const [type,  setType]  = useState<'PUBLIC'|'PRIVATE'>('PUBLIC')
  const [loading, setLoading] = useState(false)
  const [error,   setError]   = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { setTimeout(() => ref.current?.focus(), 50) }, [])

  const submit = async () => {
    if (!name.trim()) { setError('Channel name is required'); return }
    setLoading(true); setError(null)
    try {
      const ch = await createChannel({ name: name.trim().toLowerCase().replace(/\s+/g, '-'), description: desc || undefined, type })
      onCreated(ch); onClose()
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'Failed to create channel')
      setLoading(false)
    }
  }

  return (
    <>
      <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim-backdrop)', zIndex: 300, backdropFilter: 'blur(3px)' }} onClick={onClose} />
      <div className="modal" role="dialog" style={{ zIndex: 301, maxWidth: '26rem' }}>
        <div className="modal-header">
          <span className="modal-title">New Channel</span>
          <button className="modal-close" onClick={onClose}><X size={14} strokeWidth={2} /></button>
        </div>
        <div className="modal-body">
          <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.25rem' }}>
            {(['PUBLIC','PRIVATE'] as const).map(t => (
              <button key={t} onClick={() => setType(t)} style={{
                flex: 1, padding: '0.4375rem', borderRadius: '0.375rem', border: `1px solid ${type === t ? 'var(--accent-brand)' : 'var(--border-zone)'}`,
                background: type === t ? 'var(--accent-ghost)' : 'var(--surface-1)',
                color: type === t ? 'var(--accent-brand)' : 'var(--text-secondary)',
                fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.375rem',
              }}>
                <ChannelIcon type={t} size={11} />
                {t === 'PUBLIC' ? 'Public' : 'Private'}
              </button>
            ))}
          </div>
          <input ref={ref} className="modal-input" placeholder="channel-name" value={name}
            onChange={e => setName(e.target.value)} onKeyDown={e => e.key === 'Enter' && submit()} />
          <textarea className="modal-textarea" placeholder="Description (optional)" value={desc}
            onChange={e => setDesc(e.target.value)} rows={2} />
          {error && <p style={{ fontSize: '0.75rem', color: 'var(--error)' }}>{error}</p>}
        </div>
        <div className="modal-footer">
          <button className="modal-btn secondary" onClick={onClose}>Cancel</button>
          <button className="modal-btn primary" onClick={submit} disabled={loading}>
            {loading ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Plus size={13} strokeWidth={2.5} />}
            Create
          </button>
        </div>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Create Direct Message Modal
// ---------------------------------------------------------------------------

function CreateDMModal({ onClose, onCreated }: { onClose: () => void; onCreated: (c: Channel) => void }) {
  const user = useAuthStore((s) => s.user)
  const createDM = useChatStore((s) => s.createDM)
  const [members, setMembers] = useState<{ id: string; displayName: string; email: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setTimeout(() => ref.current?.focus(), 50)
    const wsId = useAuthStore.getState().tenant?.workspaceId
    if (!wsId) {
      setLoading(false)
      return
    }
    workspaceSettingsApi.getMembers(wsId)
      .then(list => {
        setMembers(list.filter(m => m.id !== user?.id))
      })
      .catch(() => setError('Failed to load workspace members'))
      .finally(() => setLoading(false))
  }, [user?.id])

  const startDM = async (targetUserId: string) => {
    setSubmitting(true)
    setError(null)
    try {
      const dm = await createDM(targetUserId)
      onCreated(dm)
      onClose()
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'Failed to start direct message')
      setSubmitting(false)
    }
  }

  const filteredMembers = members.filter(m =>
    !search ||
    m.displayName.toLowerCase().includes(search.toLowerCase()) ||
    m.email.toLowerCase().includes(search.toLowerCase())
  )


  return (
    <>
      <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim-backdrop)', zIndex: 300, backdropFilter: 'blur(3px)' }} onClick={onClose} />
      <div className="modal" role="dialog" aria-label="New Direct Message" style={{ zIndex: 301, maxWidth: '26rem' }}>
        <div className="modal-header">
          <span className="modal-title">New Direct Message</span>
          <button className="modal-close" onClick={onClose}><X size={14} strokeWidth={2} /></button>
        </div>
        <div className="modal-body">
          <input
            ref={ref}
            className="modal-input"
            placeholder="Search team members…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {error && <p style={{ fontSize: '0.75rem', color: 'var(--error)', marginTop: '0.5rem' }}>{error}</p>}
          <div style={{ maxHeight: '14rem', overflowY: 'auto', marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            {loading && (
              <div style={{ display: 'flex', justifyContent: 'center', padding: '1rem' }}>
                <Loader2 size={16} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite', color: 'var(--text-tertiary)' }} />
              </div>
            )}
            {!loading && filteredMembers.length === 0 && (
              <p style={{ fontSize: '0.75rem', color: 'var(--text-disabled)', textAlign: 'center', padding: '1rem 0' }}>
                {search ? 'No team members found' : 'No other team members in workspace'}
              </p>
            )}
            {!loading && filteredMembers.map(m => (
              <button
                key={m.id}
                onClick={() => startDM(m.id)}
                disabled={submitting}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.625rem',
                  padding: '0.5rem 0.625rem',
                  borderRadius: '0.375rem',
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--surface-1)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'background var(--duration-fast)',
                }}
                onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-hover)')}
                onMouseLeave={e => (e.currentTarget.style.background = 'var(--surface-1)')}
              >
                <Avatar name={m.displayName} size={26} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-primary)' }}>{m.displayName}</div>
                  <div style={{ fontSize: '0.6875rem', color: 'var(--text-tertiary)' }}>{m.email}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <button className="modal-btn secondary" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Create Task From Message Modal
// ---------------------------------------------------------------------------

interface MsgToTaskModalProps {
  message: ChatMessage
  onClose: () => void
  onCreated: (task: Task) => void
}

function MsgToTaskModal({ message, onClose, onCreated }: MsgToTaskModalProps) {
  const projects = useTaskStore((s) => s.projects)
  const fetchProjects = useTaskStore((s) => s.fetchProjects)
  const columns = useTaskStore((s) => s.columns)
  const activeProjectId = useTaskStore((s) => s.activeProjectId)
  const createTask = useTaskStore((s) => s.createTask)

  const [title, setTitle] = useState(
    message.content ? message.content.slice(0, 80).replace(/[\r\n]+/g, ' ') : ''
  )
  const [description, setDescription] = useState(
    `From @${message.author.displayName} in chat:\n\n> ${message.content}`
  )
  const [projectId, setProjectId] = useState<string>(projects[0]?.id || '')
  const [status, setStatus] = useState<TaskStatus>('TODO')
  const [priority, setPriority] = useState<TaskPriority>('MEDIUM')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setTimeout(() => inputRef.current?.focus(), 50)
    if (projects.length === 0) {
      fetchProjects()
    }
  }, [projects.length, fetchProjects])

  useEffect(() => {
    if (!projectId && projects.length > 0) {
      setProjectId(projects[0].id)
    }
  }, [projects, projectId])

  const submit = async () => {
    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setError('Task title is required')
      return
    }
    if (!projectId) {
      setError('Please select a project')
      return
    }

    setLoading(true)
    setError(null)

    try {
      let columnId: string | undefined
      if (activeProjectId === projectId && columns.length > 0) {
        columnId = columns[0].id
      } else {
        const projDetail = await projectsApi.getOne(projectId).catch(() => null)
        const firstBoard = projDetail?.boards?.[0]
        if (firstBoard) {
          if (firstBoard.columns && firstBoard.columns.length > 0) {
            columnId = firstBoard.columns[0].id
          } else {
            const cols = await boardsApi.listColumns(firstBoard.id).catch(() => [])
            columnId = cols[0]?.id
          }
        }
      }

      if (!columnId) {
        setError('Selected project has no board columns. Please configure columns in Tasks first.')
        setLoading(false)
        return
      }

      const created = await createTask({
        projectId,
        columnId,
        title: trimmedTitle,
        description: description.trim() || undefined,
        priority,
        status,
      })

      onCreated(created)
      onClose()
    } catch (e: any) {
      const errorMsg =
        e?.response?.data?.error?.formErrors?.[0] ||
        e?.response?.data?.error ||
        e?.message ||
        'Failed to create task'
      setError(typeof errorMsg === 'string' ? errorMsg : JSON.stringify(errorMsg))
      setLoading(false)
    }
  }

  const formattedDate = new Date(message.createdAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })

  return (
    <>
      <div
        style={{
          position: 'fixed',
          inset: 0,
          background: 'var(--scrim-backdrop)',
          zIndex: 300,
          backdropFilter: 'blur(3px)',
        }}
        onClick={onClose}
      />
      <div
        className="modal"
        role="dialog"
        aria-label="Create Task from Message"
        style={{ zIndex: 301, maxWidth: '28rem' }}
      >
        <div className="modal-header">
          <span className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '0.4375rem' }}>
            <CheckSquare size={15} strokeWidth={2} style={{ color: 'var(--accent-brand)' }} />
            Create Task from Message
          </span>
          <button className="modal-close" onClick={onClose}><X size={14} strokeWidth={2} /></button>
        </div>
        <div className="modal-body">
          {/* Section A — Quoted message (read-only) */}
          <div className="msg-task-quote">
            <div className="msg-task-quote-author">
              From @{message.author.displayName} · {formattedDate}
            </div>
            <div className="msg-task-quote-content">
              "{message.content}"
            </div>
          </div>

          {/* Section B — Task form fields */}
          <div className="modal-field">
            <label className="modal-label">Title</label>
            <input
              ref={inputRef}
              className="modal-input"
              placeholder="Task title…"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && submit()}
            />
          </div>

          <div className="modal-field">
            <label className="modal-label">Description</label>
            <textarea
              className="modal-textarea"
              placeholder="Task description…"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="modal-field">
            <label className="modal-label">Project</label>
            <select
              className="modal-select"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              {projects.length === 0 ? (
                <option value="" disabled>Loading projects…</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="modal-row">
            <div className="modal-field">
              <label className="modal-label">Status</label>
              <select
                className="modal-select"
                value={status}
                onChange={(e) => setStatus(e.target.value as TaskStatus)}
              >
                <option value="TODO">To Do</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="IN_REVIEW">In Review</option>
                <option value="DONE">Done</option>
              </select>
            </div>
            <div className="modal-field">
              <label className="modal-label">Priority</label>
              <select
                className="modal-select"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
              >
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>
          </div>

          {error && (
            <p style={{ fontSize: '0.75rem', color: 'var(--error)', margin: '0.25rem 0 0' }}>
              {error}
            </p>
          )}
        </div>
        <div className="modal-footer">
          <button className="modal-btn secondary" onClick={onClose} disabled={loading}>
            Cancel
          </button>
          <button
            className="modal-btn primary"
            onClick={submit}
            disabled={loading || !title.trim() || !projectId}
          >
            {loading ? (
              <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} />
            ) : (
              <Plus size={13} strokeWidth={2.5} />
            )}
            Create Task
          </button>
        </div>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Message Input
// ---------------------------------------------------------------------------

function MessageInput({
  channelId,
  channelName,
  channelType,
  matchedProject,
}: {
  channelId: string
  channelName: string
  channelType: Channel['type']
  matchedProject: Project | null
}) {
  const sendMessage = useChatStore((s) => s.sendMessage)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [isFocused, setIsFocused] = useState(false)
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false)
  const [attachNotice, setAttachNotice] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)

  const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/i.test(
    (navigator as any).userAgentData?.platform ?? navigator.platform ?? navigator.userAgent
  )

  const cleanChannelName = channelName.replace(/^#+/, '')
  const examplePrefix = matchedProject
    ? (matchedProject.key?.trim().toUpperCase() || deriveProjectPrefix(matchedProject.name))
    : 'MOB'
  const exampleCode = `${examplePrefix}-1`

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const nextHeight = Math.min(el.scrollHeight, 160)
    el.style.height = `${nextHeight}px`
    el.style.overflowY = el.scrollHeight > 160 ? 'auto' : 'hidden'
  }, [text])

  useEffect(() => {
    setEmojiPickerOpen(false)
    setAttachNotice(false)
  }, [channelId])

  useEffect(() => {
    if (!attachNotice) return
    const timer = setTimeout(() => setAttachNotice(false), 2600)
    return () => clearTimeout(timer)
  }, [attachNotice])

  const handleTyping = () => {
    messagesApi.typingStart(channelId)
    if (typingTimeout.current) clearTimeout(typingTimeout.current)
    typingTimeout.current = setTimeout(() => messagesApi.typingStop(channelId), 2000)
  }

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    const needsLeadingSpace =
      start > 0 && (snippet.startsWith('@') || snippet.startsWith('#')) && !/\s/.test(text[start - 1] ?? '')
    const insertion = needsLeadingSpace ? ` ${snippet}` : snippet
    const nextText = text.slice(0, start) + insertion + text.slice(end)
    setText(nextText)
    handleTyping()
    requestAnimationFrame(() => {
      const target = textareaRef.current
      if (!target) return
      target.focus()
      const pos = start + insertion.length
      target.setSelectionRange(pos, pos)
    })
  }

  const submit = async () => {
    const content = text.trim()
    if (!content || sending) return
    setSending(true)
    setEmojiPickerOpen(false)
    setAttachNotice(false)
    setText('')
    try {
      await sendMessage(channelId, content)
    } catch { setText(content) }
    finally { setSending(false) }
    textareaRef.current?.focus()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && emojiPickerOpen) {
      e.preventDefault()
      setEmojiPickerOpen(false)
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
  }

  const placeholder = channelType === 'DIRECT'
    ? `Message ${cleanChannelName}`
    : `Message #${cleanChannelName}`

  return (
    <div className="chat-input-wrapper">
      <div className="chat-input-box">
        <textarea
          ref={textareaRef}
          className="chat-input"
          placeholder={placeholder}
          value={text}
          onChange={e => { setText(e.target.value); setAttachNotice(false); handleTyping() }}
          onFocus={() => setIsFocused(true)}
          onBlur={() => { setIsFocused(false); setEmojiPickerOpen(false) }}
          onKeyDown={onKeyDown}
          rows={1}
        />
        <div className="chat-composer-footer">
          <div className="chat-composer-actions">
            <button
              type="button"
              className="chat-composer-action-btn"
              title="File attachments coming soon"
              aria-label="Attach file"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setAttachNotice(true)
                textareaRef.current?.focus()
              }}
            >
              <Paperclip size={14} strokeWidth={1.75} />
            </button>

            <div className="chat-composer-action-wrap">
              <button
                type="button"
                className={`chat-composer-action-btn${emojiPickerOpen ? ' active' : ''}`}
                title="Insert emoji"
                aria-label="Insert emoji"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setAttachNotice(false)
                  setEmojiPickerOpen((o) => !o)
                  textareaRef.current?.focus()
                }}
              >
                <Smile size={14} strokeWidth={1.75} />
              </button>
              {emojiPickerOpen && (
                <div className="chat-emoji-picker" onMouseDown={(e) => e.preventDefault()}>
                  {QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      className="chat-emoji-btn"
                      onClick={() => {
                        insertAtCursor(em)
                        setEmojiPickerOpen(false)
                      }}
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              className="chat-composer-action-btn"
              title="Mention a teammate"
              aria-label="Mention a teammate"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertAtCursor('@')}
            >
              <AtSign size={14} strokeWidth={1.75} />
            </button>

            <button
              type="button"
              className="chat-composer-action-btn"
              title={`Reference a task (#${exampleCode})`}
              aria-label={`Reference a task (#${exampleCode})`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertAtCursor(`#${examplePrefix}-`)}
            >
              <CheckSquare size={14} strokeWidth={1.75} />
            </button>

            {attachNotice && (
              <span className="chat-composer-inline-note">File attachments coming soon</span>
            )}
          </div>

          <button
            type="button"
            className="chat-send-btn"
            onClick={submit}
            disabled={!text.trim() || sending}
            title={`Send (${isMac ? 'Return' : 'Enter'})`}
            aria-label="Send message"
          >
            {sending
              ? <Loader2 size={14} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} />
              : <Send size={14} strokeWidth={2} />}
          </button>
        </div>
      </div>
      <div className={`chat-input-hint${isFocused ? ' visible' : ''}`}>
        <span>
          <strong>{isMac ? 'Return' : 'Enter'}</strong> to send ·{' '}
          <strong>{isMac ? 'Shift + Return' : 'Shift + Enter'}</strong> new line ·{' '}
          Type <strong>#{exampleCode}</strong> to link a task
        </span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Message thread
// ---------------------------------------------------------------------------

const EMPTY_MSGS: ChatMessage[] = []

function isContinuation(prev: ChatMessage | undefined, curr: ChatMessage): boolean {
  if (!prev) return false
  if (prev.authorId !== curr.authorId) return false
  const prevTime = new Date(prev.createdAt).getTime()
  const currTime = new Date(curr.createdAt).getTime()
  return currTime - prevTime < 2 * 60 * 1000 // 2 minutes in ms
}

function MessageThread({
  channel,
  channelName,
  onCreateTask,
  onOpenThread,
  linkedTasksByMsgId,
}: {
  channel: Channel
  channelName: string
  onCreateTask: (msg: ChatMessage) => void
  onOpenThread: (parentId: string) => void
  linkedTasksByMsgId: Record<string, { id: string; title: string; code: string }>
}) {
  const channelId = channel.id
  const msgs = useChatStore((s) => s.messagesByChannel[channelId] ?? EMPTY_MSGS)
  const messagesLoading = useChatStore((s) => s.messagesLoading)
  const unreadCutoffId = useChatStore((s) => s.unreadCutoffs[channelId])
  const clearUnreadCutoff = useChatStore((s) => s.clearUnreadCutoff)
  const editMessage = useChatStore((s) => s.editMessage)
  const deleteMessage = useChatStore((s) => s.deleteMessage)
  const toggleReaction = useChatStore((s) => s.toggleReaction)
  const user = useAuthStore((s) => s.user)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [isScrolledUp, setIsScrolledUp] = useState(false)
  const [unseenCount, setUnseenCount] = useState(0)

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const newDividerRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)
  const prevChannelIdRef = useRef<string | null>(null)
  const prevMsgCountRef = useRef(0)

  const scrollToLatest = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scrollContainerRef.current
    if (!el) return
    if (behavior === 'auto') {
      el.scrollTop = el.scrollHeight
    } else {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
    isNearBottomRef.current = true
    setIsScrolledUp(false)
    setUnseenCount(0)
  }, [])

  // Handle initial channel load / channel switch vs incremental new messages
  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return

    const switchedChannel = prevChannelIdRef.current !== channelId
    if (switchedChannel && msgs.length === 0 && messagesLoading) {
      return
    }

    if (switchedChannel) {
      prevChannelIdRef.current = channelId
      prevMsgCountRef.current = msgs.length
      isNearBottomRef.current = true
      setIsScrolledUp(false)
      setUnseenCount(0)

      requestAnimationFrame(() => {
        const container = scrollContainerRef.current
        if (!container) return
        const dividerEl = newDividerRef.current
        if (dividerEl) {
          const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight)
          if (dividerEl.offsetTop < maxScrollTop) {
            container.scrollTop = Math.max(0, dividerEl.offsetTop - 24)
            const dist = container.scrollHeight - container.scrollTop - container.clientHeight
            const nearBottom = dist <= 80
            isNearBottomRef.current = nearBottom
            setIsScrolledUp(!nearBottom)
            return
          }
        }
        container.scrollTop = container.scrollHeight
        isNearBottomRef.current = true
        setIsScrolledUp(false)
      })
      return
    }

    const delta = msgs.length - prevMsgCountRef.current
    prevMsgCountRef.current = msgs.length
    if (delta > 0) {
      const newestMsg = msgs[msgs.length - 1]
      if (isNearBottomRef.current || newestMsg?.authorId === user?.id) {
        requestAnimationFrame(() => {
          bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
        })
        setUnseenCount(0)
      } else {
        setUnseenCount((prev) => prev + delta)
      }
    }
  }, [channelId, msgs, messagesLoading, user?.id])

  const handleThreadScroll = () => {
    const el = scrollContainerRef.current
    if (!el) return
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    const nearBottom = distFromBottom <= 80
    isNearBottomRef.current = nearBottom
    setIsScrolledUp(!nearBottom)
    if (nearBottom && unseenCount > 0) {
      setUnseenCount(0)
    }
  }

  // Group by date
  const grouped: { date: string; messages: ChatMessage[] }[] = []
  for (const msg of msgs) {
    const date = formatDate(msg.createdAt)
    const last = grouped[grouped.length - 1]
    if (last?.date === date) last.messages.push(msg)
    else grouped.push({ date, messages: [msg] })
  }

  const startEdit = (id: string, content: string) => { setEditingId(id); setEditText(content) }
  const cancelEdit = () => { setEditingId(null); setEditText('') }
  const saveEdit = async (id: string) => {
    if (!editText.trim()) return
    await editMessage(id, channelId, editText.trim())
    cancelEdit()
  }

  if (messagesLoading && msgs.length === 0) return (
    <div className="chat-thread-empty">
      <Loader2 size={20} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite', color: 'var(--text-secondary)' }} />
    </div>
  )

  const isDM = channel.type === 'DIRECT'
  const cleanName = channelName.replace(/^#+/, '')
  const memberCountLabel = `${channel.members.length} ${channel.members.length === 1 ? 'member' : 'members'}`

  return (
    <div className="chat-thread-stage">
      <div className="chat-thread" ref={scrollContainerRef} onScroll={handleThreadScroll}>
        <div className="chat-thread-inner">
          <div className="chat-channel-intro">
            <div className="chat-channel-intro-icon">
              {isDM ? (
                <AtSign size={18} strokeWidth={1.75} />
              ) : (
                <ChannelIcon type={channel.type} size={18} />
              )}
            </div>
            <div className="chat-channel-intro-title">
              {isDM ? cleanName : `#${cleanName}`}
            </div>
            <p className="chat-channel-intro-desc">
              {isDM
                ? `This is the beginning of your direct message history with ${cleanName}.`
                : `This is the beginning of #${cleanName}.`}
            </p>
            <div className="chat-channel-intro-meta">
              {!isDM && channel.description ? `${channel.description} · ` : ''}
              {memberCountLabel}
            </div>
            {msgs.length === 0 && (
              <p className="chat-thread-empty-note">
                No messages yet — send a note below to kick things off.
              </p>
            )}
          </div>

          {grouped.map((group) => (
            <div key={group.date}>
              <div className="chat-date-divider"><span>{group.date}</span></div>
              {group.messages.map((msg, idx) => {
                const prevMsg = idx > 0 ? group.messages[idx - 1] : undefined
                const isFirstUnread = Boolean(unreadCutoffId && msg.id === unreadCutoffId)
                const continued = !isFirstUnread && isContinuation(prevMsg, msg)

                return (
                  <div key={msg.id}>
                    {isFirstUnread && (
                      <div ref={newDividerRef} className="chat-new-divider">
                        <span>New messages</span>
                        <button
                          type="button"
                          className="chat-new-divider-dismiss"
                          onClick={() => clearUnreadCutoff(channelId)}
                          title="Dismiss unread marker"
                          aria-label="Dismiss unread marker"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                    {editingId === msg.id ? (
                      <div className="chat-message">
                        <Avatar name={msg.author.displayName} size={28} />
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                          <textarea
                            className="chat-edit-input"
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(msg.id) }
                              if (e.key === 'Escape') cancelEdit()
                            }}
                            autoFocus
                            rows={2}
                          />
                          <div style={{ display: 'flex', gap: '0.375rem' }}>
                            <button className="modal-btn secondary" style={{ padding: '0.25rem 0.625rem', fontSize: '0.75rem' }} onClick={cancelEdit}>Cancel</button>
                            <button className="modal-btn primary" style={{ padding: '0.25rem 0.625rem', fontSize: '0.75rem' }} onClick={() => saveEdit(msg.id)}>Save</button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <MessageBubble
                        msg={msg}
                        isMine={msg.authorId === user?.id}
                        isContinued={continued}
                        onEdit={startEdit}
                        onDelete={(id) => deleteMessage(id, channelId)}
                        onReact={(id, emoji) => toggleReaction(id, channelId, emoji)}
                        onCreateTask={onCreateTask}
                        onOpenThread={onOpenThread}
                        linkedTask={linkedTasksByMsgId[msg.id]}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          ))}
          <div ref={bottomRef} style={{ height: 1 }} />
        </div>
      </div>

      {(isScrolledUp || unseenCount > 0) && msgs.length > 0 && (
        <button
          type="button"
          className="chat-scroll-bottom-btn"
          onClick={() => scrollToLatest('smooth')}
          title="Jump to latest messages"
        >
          <ArrowDown size={13} strokeWidth={2.25} />
          <span>
            {unseenCount > 0
              ? `${unseenCount} ${unseenCount === 1 ? 'new message' : 'new messages'}`
              : 'Jump to latest'}
          </span>
        </button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Thread Reply Panel
// ---------------------------------------------------------------------------

function ThreadPanel({
  channel,
  channelName,
  parentMsg,
  onClose,
  onCreateTask,
  hasOpenModal,
}: {
  channel: Channel
  channelName: string
  parentMsg: ChatMessage
  onClose: () => void
  onCreateTask: (msg: ChatMessage) => void
  hasOpenModal: boolean
}) {
  const replies = useChatStore((s) => s.repliesByParentId[parentMsg.id] ?? EMPTY_MSGS)
  const loading = useChatStore((s) => s.repliesLoading[parentMsg.id] ?? false)
  const sendReply = useChatStore((s) => s.sendReply)
  const editMessage = useChatStore((s) => s.editMessage)
  const deleteMessage = useChatStore((s) => s.deleteMessage)
  const toggleReaction = useChatStore((s) => s.toggleReaction)
  const user = useAuthStore((s) => s.user)

  const [replyText, setReplyText] = useState('')
  const [sending, setSending] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const repliesEndRef = useRef<HTMLDivElement>(null)

  const cleanName = channelName.replace(/^#+/, '')
  const subtitle = channel.type === 'DIRECT' ? cleanName : `#${cleanName}`

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const nextHeight = Math.min(el.scrollHeight, 120)
    el.style.height = `${nextHeight}px`
    el.style.overflowY = el.scrollHeight > 120 ? 'auto' : 'hidden'
  }, [replyText])

  useEffect(() => {
    if (replies.length > 0) {
      repliesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [replies.length])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hasOpenModal && !editingId) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, hasOpenModal, editingId])

  const submitReply = async () => {
    const content = replyText.trim()
    if (!content || sending) return
    setSending(true)
    setReplyText('')
    try {
      await sendReply(channel.id, parentMsg.id, content)
    } catch {
      setReplyText(content)
    } finally {
      setSending(false)
    }
    textareaRef.current?.focus()
  }

  const startEdit = (id: string, content: string) => { setEditingId(id); setEditText(content) }
  const cancelEdit = () => { setEditingId(null); setEditText('') }
  const saveEdit = async (id: string) => {
    if (!editText.trim()) return
    await editMessage(id, channel.id, editText.trim())
    cancelEdit()
  }

  const displayedReplyCount = Math.max(parentMsg._count?.replies ?? 0, replies.length)

  return (
    <aside className="chat-thread-panel" aria-label="Message thread">
      <div className="chat-thread-panel-header">
        <div className="chat-thread-panel-title-wrap">
          <h2 className="chat-thread-panel-title">Thread</h2>
          <span className="chat-thread-panel-channel">{subtitle}</span>
        </div>
        <button
          type="button"
          className="chat-thread-panel-close"
          onClick={onClose}
          title="Close thread (Esc)"
          aria-label="Close thread"
        >
          <X size={15} strokeWidth={2} />
        </button>
      </div>

      <div className="chat-thread-panel-body">
        <div className="chat-thread-root">
          <MessageBubble
            msg={parentMsg}
            isMine={parentMsg.authorId === user?.id}
            isContinued={false}
            inThread
            onEdit={startEdit}
            onDelete={(id) => deleteMessage(id, channel.id)}
            onReact={(id, emoji) => toggleReaction(id, channel.id, emoji)}
            onCreateTask={onCreateTask}
          />
        </div>

        <div className="chat-thread-replies-divider">
          <span>
            {displayedReplyCount === 0
              ? 'No replies yet'
              : `${displayedReplyCount} ${displayedReplyCount === 1 ? 'reply' : 'replies'}`}
          </span>
        </div>

        {loading && replies.length === 0 ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '1.5rem' }}>
            <Loader2 size={18} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite', color: 'var(--text-secondary)' }} />
          </div>
        ) : (
          replies.map((reply, idx) => {
            const prevReply = idx > 0 ? replies[idx - 1] : undefined
            const continued = isContinuation(prevReply, reply)

            return editingId === reply.id ? (
              <div key={reply.id} className="chat-message">
                <Avatar name={reply.author.displayName} size={28} />
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <textarea
                    className="chat-edit-input"
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(reply.id) }
                      if (e.key === 'Escape') { e.stopPropagation(); cancelEdit() }
                    }}
                    autoFocus
                    rows={2}
                  />
                  <div style={{ display: 'flex', gap: '0.375rem' }}>
                    <button className="modal-btn secondary" style={{ padding: '0.25rem 0.625rem', fontSize: '0.75rem' }} onClick={cancelEdit}>Cancel</button>
                    <button className="modal-btn primary" style={{ padding: '0.25rem 0.625rem', fontSize: '0.75rem' }} onClick={() => saveEdit(reply.id)}>Save</button>
                  </div>
                </div>
              </div>
            ) : (
              <MessageBubble
                key={reply.id}
                msg={reply}
                isMine={reply.authorId === user?.id}
                isContinued={continued}
                inThread
                onEdit={startEdit}
                onDelete={(id) => deleteMessage(id, channel.id)}
                onReact={(id, emoji) => toggleReaction(id, channel.id, emoji)}
                onCreateTask={onCreateTask}
              />
            )
          })
        )}
        <div ref={repliesEndRef} style={{ height: 1 }} />
      </div>

      <div className="chat-thread-composer">
        <div className="chat-input-box">
          <textarea
            ref={textareaRef}
            className="chat-input"
            placeholder="Reply in thread…"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                submitReply()
              }
            }}
            rows={1}
          />
          <div className="chat-composer-footer" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="chat-send-btn"
              onClick={submitReply}
              disabled={!replyText.trim() || sending}
              title="Send reply (Enter)"
              aria-label="Send reply"
            >
              {sending
                ? <Loader2 size={14} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} />
                : <Send size={14} strokeWidth={2} />}
            </button>
          </div>
        </div>
      </div>
    </aside>
  )
}

// ---------------------------------------------------------------------------
// ChatPage
// ---------------------------------------------------------------------------

export function ChatPage() {
  const channels = useChatStore((s) => s.channels)
  const activeChannelId = useChatStore((s) => s.activeChannelId)
  const setActiveChannel = useChatStore((s) => s.setActiveChannel)
  const connectRealtime = useChatStore((s) => s.connectRealtime)
  const typingUsers = useChatStore((s) => s.typingUsers)
  const messagesByChannel = useChatStore((s) => s.messagesByChannel)
  const activeThreadParentId = useChatStore((s) => s.activeThreadParentId)
  const openThread = useChatStore((s) => s.openThread)
  const closeThread = useChatStore((s) => s.closeThread)
  const showCreateChannel = useChatStore((s) => s.showCreateChannel)
  const setShowCreateChannel = useChatStore((s) => s.setShowCreateChannel)
  const user = useAuthStore((s) => s.user)
  const setLabel = useBreadcrumbStore((s) => s.setLabel)
  const projects = useTaskStore((s) => s.projects)
  const setActiveProject = useTaskStore((s) => s.setActiveProject)
  const navigate = useNavigate()

  const [searchParams, setSearchParams] = useSearchParams()
  const channelParam = searchParams.get('channel')
  const actionParam = searchParams.get('action')

  const [showCreateDM, setShowCreateDM] = useState(false)
  const [msgToTaskSource, setMsgToTaskSource] = useState<ChatMessage | null>(null)
  const [linkedTasksByMsgId, setLinkedTasksByMsgId] = useState<
    Record<string, { id: string; title: string; code: string }>
  >(() => {
    try {
      const raw = localStorage.getItem('syncra_chat_linked_tasks')
      return raw ? JSON.parse(raw) : {}
    } catch {
      return {}
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem('syncra_chat_linked_tasks', JSON.stringify(linkedTasksByMsgId))
    } catch {}
  }, [linkedTasksByMsgId])

  // Connect socket and register listeners once on mount
  useEffect(() => {
    connectRealtime()
    return () => setLabel(null)
  }, [connectRealtime, setLabel])

  // Auto-select first channel or channel from URL param
  useEffect(() => {
    if (channelParam && channels.some((c) => c.id === channelParam)) {
      if (activeChannelId !== channelParam) {
        setActiveChannel(channelParam)
      }
      return
    }
    if (channels.length > 0 && !activeChannelId) {
      setActiveChannel(channels[0].id)
    }
  }, [channelParam, channels, activeChannelId, setActiveChannel])

  // Handle action search params (+ triggers from sidebar)
  useEffect(() => {
    if (actionParam === 'new-channel') {
      setShowCreateChannel(true)
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        next.delete('action')
        return next
      }, { replace: true })
    } else if (actionParam === 'new-dm') {
      setShowCreateDM(true)
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        next.delete('action')
        return next
      }, { replace: true })
    }
  }, [actionParam, setSearchParams, setShowCreateChannel])

  // Push active channel name into breadcrumb store
  useEffect(() => {
    if (!activeChannelId) { setLabel(null); return }
    const ch = channels.find((c) => c.id === activeChannelId)
    if (!ch) return
    const name = ch.type === 'DIRECT'
      ? ch.members.find((m) => m.user.id !== user?.id)?.user.displayName ?? 'DM'
      : `#${ch.name}`
    setLabel(name)
  }, [activeChannelId, channels, user?.id, setLabel])

  const activeChannel = channels.find(c => c.id === activeChannelId)

  const activeChannelName = activeChannel?.type === 'DIRECT'
    ? activeChannel.members.find(m => m.user.id !== user?.id)?.user.displayName ?? 'Direct Message'
    : activeChannel?.name ?? 'channel'

  const typingList = activeChannelId ? (typingUsers[activeChannelId] ?? []) : []

  // ── Cross-link: find the project matching the active channel by name ──
  const matchedProject = useMemo(() => {
    if (!activeChannel || activeChannel.type === 'DIRECT' || !activeChannel.name) return null
    const chName = activeChannel.name.toLowerCase()
    // 1. Direct name or slug match
    let match = projects.find(
      (p) =>
        p.name.trim().toLowerCase() === chName ||
        p.name.trim().toLowerCase().replace(/\s+/g, '-') === chName
    )
    if (match) return match
    // 2. Keyword association
    match = projects.find((p) => {
      const pName = p.name.toLowerCase()
      return (
        ((chName.includes('infra') || chName.includes('devops') || chName.includes('engineering')) && pName.includes('devops')) ||
        (chName.includes('mobile') && pName.includes('mobile')) ||
        ((chName.includes('design') || chName.includes('portal')) && pName.includes('portal'))
      )
    })
    if (match) return match
    return projects[0] ?? null
  }, [activeChannel, projects])
  const handleViewTasks = async () => {
    if (matchedProject) {
      await setActiveProject(matchedProject.id)
      navigate('/workspace/tasks')
      return
    }
    navigate('/workspace/tasks')
  }

  return (
    <div className="chat-page">
      {/* ── Main area (fills full workspace shell) ── */}
      {activeChannel ? (
        <div className="chat-main">
          {/* Header */}
          <div className="chat-header">
            <div className="chat-header-left">
              <span className="chat-header-icon">
                <ChannelIcon type={activeChannel.type} size={15} />
              </span>
              <span className="chat-header-name">
                {activeChannelName.replace(/^#+/, '')}
              </span>
              {activeChannel.type !== 'DIRECT' && (
                <>
                  <span className="chat-header-sep" aria-hidden="true">·</span>
                  <span
                    className={`chat-header-topic${activeChannel.description ? '' : ' empty'}`}
                    title={activeChannel.description || 'No topic set'}
                  >
                    {activeChannel.description || 'No topic set'}
                  </span>
                </>
              )}
            </div>
            <div className="chat-header-actions">
              <span
                className="chat-header-members"
                title={activeChannel.members.map((m) => m.user?.displayName).filter(Boolean).join(', ') || undefined}
              >
                <Users size={13} strokeWidth={1.75} />
                <span>
                  {activeChannel.members.length} {activeChannel.members.length === 1 ? 'member' : 'members'}
                </span>
              </span>
              {/* Open Project Tasks cross-link — only for non-DM channels */}
              {activeChannel.type !== 'DIRECT' && (
                <button
                  type="button"
                  className="chat-header-tasks-btn"
                  onClick={handleViewTasks}
                  title={matchedProject ? `Open tasks for ${matchedProject.name}` : 'Open Tasks'}
                >
                  <CheckSquare size={13} strokeWidth={1.75} />
                  <span>{matchedProject ? `Open ${matchedProject.key ?? matchedProject.name} Tasks` : 'Open Tasks'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Messages */}
          <MessageThread
            channel={activeChannel}
            channelName={activeChannelName}
            onCreateTask={(m) => setMsgToTaskSource(m)}
            onOpenThread={(parentId) => openThread(parentId)}
            linkedTasksByMsgId={linkedTasksByMsgId}
          />

          {/* Typing indicator */}
          {typingList.length > 0 && (
            <div className="chat-typing">
              <span className="chat-typing-dots"><span/><span/><span/></span>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                {typingList.length === 1
                  ? `${typingList[0]} is typing…`
                  : `${typingList.join(', ')} are typing…`}
              </span>
            </div>
          )}

          {/* Input */}
          <MessageInput
            channelId={activeChannel.id}
            channelName={activeChannelName}
            channelType={activeChannel.type}
            matchedProject={matchedProject}
          />
        </div>
      ) : (
        <div className="chat-main" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: '0.75rem' }}>
          <MessageSquare size={32} strokeWidth={1.25} style={{ color: 'var(--text-disabled)' }} />
          <p style={{ fontSize: '0.9375rem', fontWeight: 500, color: 'var(--text-secondary)', margin: 0 }}>
            Select a channel to start chatting
          </p>
          <button className="modal-btn primary" onClick={() => setShowCreateChannel(true)}>
            <Plus size={13} strokeWidth={2.5} /> New Channel
          </button>
        </div>
      )}

      {/* Persistent Thread Reply Panel */}
      {activeChannel && activeThreadParentId && (() => {
        const parentMsg = (messagesByChannel[activeChannel.id] ?? EMPTY_MSGS).find(
          (m) => m.id === activeThreadParentId
        )
        if (!parentMsg) return null
        return (
          <ThreadPanel
            channel={activeChannel}
            channelName={activeChannelName}
            parentMsg={parentMsg}
            onClose={closeThread}
            onCreateTask={(m) => setMsgToTaskSource(m)}
            hasOpenModal={Boolean(showCreateChannel || showCreateDM || msgToTaskSource)}
          />
        )
      })()}

      {/* Create channel modal */}
      {showCreateChannel && (
        <CreateChannelModal
          onClose={() => setShowCreateChannel(false)}
          onCreated={(ch) => setActiveChannel(ch.id)}
        />
      )}

      {/* Create DM modal */}
      {showCreateDM && (
        <CreateDMModal
          onClose={() => setShowCreateDM(false)}
          onCreated={(dm) => setActiveChannel(dm.id)}
        />
      )}

      {/* Create task from message modal */}
      {msgToTaskSource && (
        <MsgToTaskModal
          message={msgToTaskSource}
          onClose={() => setMsgToTaskSource(null)}
          onCreated={(task) => {
            setLinkedTasksByMsgId((prev) => ({
              ...prev,
              [msgToTaskSource.id]: {
                id: task.id,
                title: task.title,
                code: formatTaskCode(
                  task,
                  useTaskStore.getState().projects.find((p) => p.id === task.projectId) ?? null
                ),
              },
            }))
            setMsgToTaskSource(null)
          }}
        />
      )}
    </div>
  )
}
