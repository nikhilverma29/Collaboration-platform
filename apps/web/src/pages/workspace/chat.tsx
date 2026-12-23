import { useEffect, useRef, useState, useMemo, useCallback } from 'react'
import { useSearchParams, useNavigate, useLocation } from 'react-router-dom'
import {
  Hash, Lock, Plus, Send, Smile,
  Edit3, Trash2, X, Loader2, MessageSquare,
  Users, CheckSquare, Paperclip, AtSign, User,
  AlertCircle, ArrowUp, Minus, Flag, ArrowDown,
  Copy, Check, Download, FileText, FileImage, ExternalLink, RotateCcw,
  ChevronRight, ListTodo, Info, MoreHorizontal, Link2,
} from 'lucide-react'
import { useChatStore } from '@/stores/chat-store'
import { useAuthStore } from '@/stores/auth-store'
import { useWorkspaceDataStore } from '@/stores/workspace-data-store'
import { useBreadcrumbStore } from '@/stores/breadcrumb-store'
import { useTaskStore } from '@/stores/task-store'
import { chatStorageApi, messagesApi } from '@/lib/chat-api'
import type { Channel, ChatMessage, UploadedChatFile } from '@/lib/chat-api'
import { workspaceSettingsApi } from '@/lib/settings-api'
import type { WorkspaceMember } from '@/lib/settings-api'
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
      fontSize: size <= 18 ? 8 : Math.max(10, Math.round(size * 0.38)), fontWeight: 700, color: '#fff',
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
      <div className="task-unfurl-card not-found" style={{ cursor: 'default' }}>
        <div className="task-unfurl-card-accent" />
        <div className="task-unfurl-card-body">
          <div className="task-unfurl-card-top">
            <span className="msg-task-badge-code not-found">
              {code.toUpperCase()}
            </span>
            <span className="task-unfurl-not-found-text">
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

// ---------------------------------------------------------------------------
// File attachment & rich formatting helpers
// ---------------------------------------------------------------------------

interface MentionCandidate {
  id: string
  displayName: string
  email?: string
  role?: string
}

interface TaskAutocompleteItem {
  task: Task
  code: string
  projectName: string
  statusColor: string
}

const SIGNED_URL_TTL_MS = 45 * 60 * 1000
const signedUrlCache = new Map<string, { url: string; fetchedAt: number }>()

async function resolveSignedFileUrl(fileId: string): Promise<string> {
  const cached = signedUrlCache.get(fileId)
  if (cached && Date.now() - cached.fetchedAt < SIGNED_URL_TTL_MS) {
    return cached.url
  }
  const { downloadUrl } = await chatStorageApi.getDownloadUrl(fileId)
  signedUrlCache.set(fileId, { url: downloadUrl, fetchedAt: Date.now() })
  return downloadUrl
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function getFileCategoryLabel(mimeType: string, name: string): string {
  const extMatch = name.match(/\.([A-Za-z0-9]{1,6})$/)
  if (extMatch) return extMatch[1].toUpperCase()
  const sub = mimeType.split('/')[1]?.split('+')[0]
  return sub ? sub.slice(0, 8).toUpperCase() : 'FILE'
}

function ChatAttachmentCard({ file }: { file: NonNullable<ChatMessage['file']> }) {
  const isImage = file.mimeType.startsWith('image/')
  const [previewUrl, setPreviewUrl] = useState<string | null>(() => {
    const cached = signedUrlCache.get(file.id)
    return cached && Date.now() - cached.fetchedAt < SIGNED_URL_TTL_MS ? cached.url : null
  })
  const [imageError, setImageError] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)

  useEffect(() => {
    if (!isImage || previewUrl || imageError) return
    let mounted = true
    resolveSignedFileUrl(file.id)
      .then((url) => {
        if (mounted) setPreviewUrl(url)
      })
      .catch(() => {
        if (mounted) setImageError(true)
      })
    return () => {
      mounted = false
    }
  }, [file.id, isImage, previewUrl, imageError])

  const triggerDownloadOrOpen = async () => {
    if (downloading) return
    setDownloadError(null)
    let targetUrl = previewUrl
    if (!targetUrl) {
      setDownloading(true)
      try {
        targetUrl = await resolveSignedFileUrl(file.id)
        if (isImage) setPreviewUrl(targetUrl)
      } catch (err: any) {
        setDownloadError(err?.response?.data?.error || err?.message || 'Unable to load download link')
        setDownloading(false)
        return
      }
      setDownloading(false)
    }

    const link = document.createElement('a')
    link.href = targetUrl
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    if (!isImage) {
      link.download = file.name
    }
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  return (
    <div className="chat-attachment-card">
      {isImage && previewUrl && !imageError && (
        <button
          type="button"
          className="chat-attachment-image-btn"
          onClick={triggerDownloadOrOpen}
          title={`Open ${file.name}`}
          aria-label={`Open image ${file.name}`}
        >
          <img
            src={previewUrl}
            alt={file.name}
            className="chat-attachment-image"
            loading="lazy"
            onError={() => setImageError(true)}
          />
        </button>
      )}
      <div className="chat-attachment-row">
        <div className="chat-attachment-icon">
          {isImage
            ? <FileImage size={16} strokeWidth={1.75} />
            : <FileText size={16} strokeWidth={1.75} />}
        </div>
        <div className="chat-attachment-info">
          <span className="chat-attachment-name" title={file.name}>
            {file.name}
          </span>
          <span className="chat-attachment-meta">
            {getFileCategoryLabel(file.mimeType, file.name)} · {formatFileSize(file.size)}
          </span>
        </div>
        <button
          type="button"
          className="chat-attachment-download-btn"
          onClick={triggerDownloadOrOpen}
          disabled={downloading}
          title={isImage ? `Open ${file.name}` : `Download ${file.name}`}
          aria-label={isImage ? `Open ${file.name}` : `Download ${file.name}`}
        >
          {downloading ? (
            <Loader2 size={13} strokeWidth={2} className="spin" />
          ) : isImage ? (
            <ExternalLink size={13} strokeWidth={1.85} />
          ) : (
            <Download size={13} strokeWidth={1.85} />
          )}
        </button>
      </div>
      {downloadError && (
        <div className="chat-attachment-error">{downloadError}</div>
      )}
    </div>
  )
}

function ChatCodeBlock({ lang, code }: { lang?: string; code: string }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(timer)
  }, [copied])

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
    } catch {
      // Fallback ignored cleanly when clipboard permissions are unavailable
    }
  }

  return (
    <div className="chat-code-block">
      <div className="chat-code-block-header">
        <span className="chat-code-lang">{lang || 'code'}</span>
        <button
          type="button"
          className={`chat-code-copy-btn${copied ? ' copied' : ''}`}
          onClick={handleCopy}
          aria-label={copied ? 'Code copied' : 'Copy code'}
        >
          {copied ? <Check size={11} strokeWidth={2.25} /> : <Copy size={11} strokeWidth={2} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="chat-code-pre">
        <code>{code}</code>
      </pre>
    </div>
  )
}

function sanitizeHttpUrl(raw: string): { href: string; trailing: string } | null {
  let clean = raw
  let trailing = ''

  while (clean.length > 0 && /[.,;:!?)]/.test(clean[clean.length - 1])) {
    const lastChar = clean[clean.length - 1]
    if (lastChar === ')') {
      const openCount = (clean.match(/\(/g) ?? []).length
      const closeCount = (clean.match(/\)/g) ?? []).length
      if (closeCount <= openCount) break
    }
    trailing = lastChar + trailing
    clean = clean.slice(0, -1)
  }

  try {
    const parsed = new URL(clean)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return { href: clean, trailing }
  } catch {
    return null
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface MessageContentProps {
  content: string
  onNavigate: (taskId: string) => void
  mentionNames?: string[]
  currentUserName?: string | null
}

function MessageContent({ content, onNavigate, mentionNames = [], currentUserName }: MessageContentProps) {
  const tasksByColumn = useTaskStore((s) => s.tasksByColumn)
  const projects = useTaskStore((s) => s.projects)

  const handleTokenClick = useCallback(async (code: string) => {
    try {
      const result = await resolveTaskByCode(code, tasksByColumn, projects)
      if (result) {
        onNavigate(result.task.id)
      }
    } catch {
      // fallback
    }
  }, [tasksByColumn, projects, onNavigate])

  const mentionRegexSource = useMemo(() => {
    const sorted = [...new Set(mentionNames.map((n) => n.trim()).filter(Boolean))].sort(
      (a, b) => b.length - a.length
    )
    const knownAlt = sorted.length > 0 ? `${sorted.map(escapeRegex).join('|')}|` : ''
    return `(?<![A-Za-z0-9._%+-])@(${knownAlt}[A-Za-z][A-Za-z0-9_-]{0,30})(?![A-Za-z0-9_])`
  }, [mentionNames])

  // Stage 1: Check standalone task-ref unfurl card (only when no fenced/inline code blocks exist)
  const hasCodeSyntax = content.includes('```') || /`[^`\r\n]+`/.test(content)
  if (!hasCodeSyntax) {
    const taskMatches = Array.from(content.matchAll(TASK_REF_REGEX))
    if (taskMatches.length > 0) {
      let lastIdx = 0
      let nonTokenText = ''
      const uniqueCodes: string[] = []
      for (const m of taskMatches) {
        const idx = m.index ?? 0
        if (idx > lastIdx) nonTokenText += content.slice(lastIdx, idx)
        lastIdx = idx + m[0].length
        const code = extractTaskRefCode(m)
        if (!uniqueCodes.includes(code)) uniqueCodes.push(code)
      }
      if (lastIdx < content.length) nonTokenText += content.slice(lastIdx)
      if (nonTokenText.replace(/[\s,]+/g, '') === '' && uniqueCodes.length > 0) {
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.375rem', marginTop: '0.25rem' }}>
            {uniqueCodes.map((code) => (
              <TaskUnfurlCard key={code} code={code} onNavigate={onNavigate} />
            ))}
          </div>
        )
      }
    }
  }

  const renderRichText = (text: string, keyPrefix: string, depth = 0): React.ReactNode[] => {
    const nodes: React.ReactNode[] = []
    let cursor = 0
    let step = 0

    while (cursor < text.length) {
      const slice = text.slice(cursor)

      const urlRe = /https?:\/\/[^\s<>"'`]+/
      const taskRe = /(?<![A-Za-z0-9/])#([A-Za-z][A-Za-z0-9]{1,5})-([A-Za-z0-9]{1,6})\b|\b([A-Z][A-Z0-9]{1,5})-(\d{1,6})\b|\b(SYN)-([A-Z0-9]{6})\b/
      const mentionRe = new RegExp(mentionRegexSource)
      const boldRe = /\*\*([^\s*\r\n](?:[^*\r\n]*[^\s*\r\n])?)\*\*/
      const italicRe = /(?<![A-Za-z0-9\\*])\*([^\s*\r\n](?:[^*\r\n]*[^\s*\r\n])?)\*(?![A-Za-z0-9*])/

      const candidates: Array<{
        kind: 'url' | 'task' | 'mention' | 'bold' | 'italic'
        index: number
        match: RegExpExecArray
        priority: number
      }> = []

      const pushCandidate = (kind: 'url' | 'task' | 'mention' | 'bold' | 'italic', re: RegExp, priority: number) => {
        const m = re.exec(slice)
        if (m && m.index !== undefined) {
          candidates.push({ kind, index: m.index, match: m, priority })
        }
      }

      pushCandidate('url', urlRe, 0)
      pushCandidate('task', taskRe, 1)
      pushCandidate('mention', mentionRe, 2)
      if (depth < 2) {
        pushCandidate('bold', boldRe, 3)
        pushCandidate('italic', italicRe, 4)
      }

      if (candidates.length === 0) {
        nodes.push(slice)
        break
      }

      candidates.sort((a, b) => (a.index !== b.index ? a.index - b.index : a.priority - b.priority))
      const best = candidates[0]

      if (best.index > 0) {
        nodes.push(slice.slice(0, best.index))
      }

      const tokenKey = `${keyPrefix}-${step++}`

      if (best.kind === 'url') {
        const valid = sanitizeHttpUrl(best.match[0])
        if (valid) {
          nodes.push(
            <a
              key={tokenKey}
              href={valid.href}
              target="_blank"
              rel="noopener noreferrer"
              className="chat-link"
              onClick={(e) => e.stopPropagation()}
            >
              {valid.href}
            </a>
          )
          if (valid.trailing) nodes.push(valid.trailing)
        } else {
          nodes.push(best.match[0])
        }
      } else if (best.kind === 'task') {
        const code = extractTaskRefCode(best.match)
        nodes.push(
          <span
            key={tokenKey}
            className="syn-ref-token"
            onClick={() => handleTokenClick(code)}
            title={`Open task ${code}`}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                handleTokenClick(code)
              }
            }}
          >
            #{code}
          </span>
        )
      } else if (best.kind === 'mention') {
        const mentionedName = best.match[1]
        const isSelf =
          Boolean(currentUserName) &&
          mentionedName.toLowerCase() === currentUserName!.trim().toLowerCase()
        nodes.push(
          <span
            key={tokenKey}
            className={`chat-mention-token${isSelf ? ' mine' : ''}`}
          >
            @{mentionedName}
          </span>
        )
      } else if (best.kind === 'bold') {
        nodes.push(
          <strong key={tokenKey}>
            {renderRichText(best.match[1], `${tokenKey}b`, depth + 1)}
          </strong>
        )
      } else if (best.kind === 'italic') {
        nodes.push(
          <em key={tokenKey}>
            {renderRichText(best.match[1], `${tokenKey}i`, depth + 1)}
          </em>
        )
      }

      cursor += best.index + best.match[0].length
    }

    return nodes
  }

  const renderInlineWithCode = (prose: string, keyPrefix: string): React.ReactNode[] => {
    const inlineCodeRe = /`([^`\r\n]+)`/g
    const out: React.ReactNode[] = []
    let last = 0
    let idx = 0
    let m: RegExpExecArray | null

    while ((m = inlineCodeRe.exec(prose)) !== null) {
      if (m.index > last) {
        out.push(...renderRichText(prose.slice(last, m.index), `${keyPrefix}-t${idx++}`))
      }
      out.push(
        <code key={`${keyPrefix}-c${idx++}`} className="chat-inline-code">
          {m[1]}
        </code>
      )
      last = m.index + m[0].length
    }
    if (last < prose.length) {
      out.push(...renderRichText(prose.slice(last), `${keyPrefix}-t${idx++}`))
    }
    return out
  }

  // Stage 2: Split fenced code blocks first so nothing inside ```...``` is ever parsed
  const fenceRe = /```(?:([A-Za-z0-9_+-]+)[ \t]*\r?\n|\r?\n)?([\s\S]*?)```/g
  const blocks: Array<{ kind: 'prose'; text: string } | { kind: 'code'; lang?: string; code: string }> = []
  let fenceLast = 0
  let fenceMatch: RegExpExecArray | null

  while ((fenceMatch = fenceRe.exec(content)) !== null) {
    if (fenceMatch.index > fenceLast) {
      blocks.push({ kind: 'prose', text: content.slice(fenceLast, fenceMatch.index) })
    }
    blocks.push({
      kind: 'code',
      lang: fenceMatch[1]?.trim(),
      code: fenceMatch[2].replace(/\r?\n$/, ''),
    })
    fenceLast = fenceMatch.index + fenceMatch[0].length
  }

  if (fenceLast < content.length) {
    blocks.push({ kind: 'prose', text: content.slice(fenceLast) })
  }

  if (blocks.length === 1 && blocks[0].kind === 'prose') {
    return (
      <p className="chat-message-content">
        {renderInlineWithCode(blocks[0].text, 'p0')}
      </p>
    )
  }

  return (
    <div className="chat-message-rich">
      {blocks.map((block, bIdx) => {
        if (block.kind === 'code') {
          return <ChatCodeBlock key={`cb-${bIdx}`} lang={block.lang} code={block.code} />
        }
        const cleaned = block.text.replace(/^\r?\n/, '').replace(/\r?\n$/, '')
        if (!cleaned) return null
        return (
          <p key={`pr-${bIdx}`} className="chat-message-content">
            {renderInlineWithCode(cleaned, `p${bIdx}`)}
          </p>
        )
      })}
    </div>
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

function shouldDockToolbarInside(msgEl: HTMLElement | null): boolean {
  if (!msgEl) return false
  const rect = msgEl.getBoundingClientRect()
  const scrollParent = msgEl.closest('.chat-thread, .chat-thread-panel-body')
  if (scrollParent) {
    const parentRect = scrollParent.getBoundingClientRect()
    return rect.top - parentRect.top < 28
  }
  return rect.top < 90
}

function shouldOpenMenuUp(triggerEl: HTMLElement | null): boolean {
  if (!triggerEl) return false
  const rect = triggerEl.getBoundingClientRect()
  const scrollParent = triggerEl.closest('.chat-thread, .chat-thread-panel-body')
  if (scrollParent) {
    const parentRect = scrollParent.getBoundingClientRect()
    return parentRect.bottom - rect.bottom < 110 && rect.top - parentRect.top > 110
  }
  return typeof window !== 'undefined' && window.innerHeight - rect.bottom < 110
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
  linkedTaskStatus,
  mentionNames = [],
  currentUserName,
}: {
  msg: ChatMessage
  isMine: boolean
  isContinued?: boolean
  inThread?: boolean
  onEdit: (id: string, content: string) => void
  onDelete: (id: string) => void | Promise<void>
  onReact: (id: string, emoji: string) => void
  onCreateTask: (msg: ChatMessage) => void
  onOpenThread?: (parentId: string) => void
  linkedTask?: { id: string; title: string; code: string }
  linkedTaskStatus?: TaskStatus
  mentionNames?: string[]
  currentUserName?: string | null
}) {
  const currentUserId = useAuthStore((s) => s.user?.id)
  const [hovered, setHovered] = useState(false)
  const [toolbarEmojiOpen, setToolbarEmojiOpen] = useState(false)
  const [inlineEmojiOpen, setInlineEmojiOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [copiedKind, setCopiedKind] = useState<'text' | 'link' | null>(null)
  const [pickerDown, setPickerDown] = useState(false)
  const [menuOpenUp, setMenuOpenUp] = useState(false)
  const [dockInside, setDockInside] = useState(false)
  const msgRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const navigate = useNavigate()

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!confirmDeleteOpen && !moreMenuOpen && !toolbarEmojiOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) {
        setConfirmDeleteOpen(false)
        setMoreMenuOpen(false)
        setToolbarEmojiOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setConfirmDeleteOpen(false)
        setMoreMenuOpen(false)
        setToolbarEmojiOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [confirmDeleteOpen, moreMenuOpen, toolbarEmojiOpen])

  if (msg.isDeleted) {
    return (
      <div id={!inThread ? `msg-${msg.id}` : undefined} className="chat-message deleted">
        <div style={{ width: 28, flexShrink: 0 }} />
        <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', fontStyle: 'italic' }}>
          [This message was deleted]
        </span>
      </div>
    )
  }

  const handleCopyAction = async (kind: 'text' | 'link') => {
    const payload =
      kind === 'text'
        ? msg.content
        : `${window.location.origin}/workspace/chat?channel=${msg.channelId}#msg-${msg.id}`
    try {
      await navigator.clipboard.writeText(payload)
      setCopiedKind(kind)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        setCopiedKind(null)
        setMoreMenuOpen(false)
      }, 750)
    } catch {
      setMoreMenuOpen(false)
    }
  }

  const toolbarVisible = hovered || confirmDeleteOpen || moreMenuOpen || toolbarEmojiOpen

  const isSyntheticAttachmentCaption =
    Boolean(msg.file) && msg.content.trim() === `[Attachment: ${msg.file!.name}]`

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
      ref={msgRef}
      id={!inThread ? `msg-${msg.id}` : undefined}
      className={`chat-message${toolbarVisible ? ' hovered' : ''}${isContinued ? ' continued' : ''}`}
      onMouseEnter={(e) => {
        setDockInside(shouldDockToolbarInside(e.currentTarget))
        setHovered(true)
      }}
      onMouseLeave={() => {
        setHovered(false)
        setToolbarEmojiOpen(false)
        setInlineEmojiOpen(false)
        setMoreMenuOpen(false)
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

        {/* Rich message content + task ref detection */}
        {!isSyntheticAttachmentCaption && (
          <MessageContent
            content={msg.content}
            onNavigate={(taskId) => navigate(`/workspace/tasks?taskId=${taskId}`)}
            mentionNames={mentionNames}
            currentUserName={currentUserName}
          />
        )}

        {/* File attachment card */}
        {msg.file && (
          <ChatAttachmentCard file={msg.file} />
        )}

        {/* Linked task badge */}
        {linkedTask && (
          <div
            className="msg-task-badge"
            onClick={() => navigate(`/workspace/tasks?taskId=${linkedTask.id}`)}
            title={`View task: ${linkedTask.title}`}
          >
            {linkedTaskStatus === 'DONE' ? (
              <CheckSquare size={14} strokeWidth={1.75} style={{ color: 'var(--success)', flexShrink: 0 }} />
            ) : linkedTaskStatus ? (
              <span
                className="msg-task-badge-dot"
                style={{ background: (STATUS_CONFIG[linkedTaskStatus] ?? STATUS_CONFIG.TODO).color }}
              />
            ) : (
              <CheckSquare size={13} strokeWidth={1.75} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
            )}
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

        {/* Persistent Thread Reply Trigger (own row below task badge & reactions) */}
        {!inThread && replyCount > 0 && onOpenThread && (() => {
          const latestReply = msg.replies?.[0]
          const latestReplyLabel = latestReply
            ? (() => {
                const d = formatDate(latestReply.createdAt)
                return d === 'Today' || d === 'Yesterday'
                  ? `${d} ${formatTime(latestReply.createdAt)}`
                  : d
              })()
            : null
          return (
            <button
              type="button"
              className="chat-thread-trigger"
              onClick={() => onOpenThread(msg.id)}
              title={
                latestReply?.author?.displayName && latestReplyLabel
                  ? `Last reply by ${latestReply.author.displayName} · ${latestReplyLabel}`
                  : 'Open thread'
              }
            >
              {latestReply?.author?.displayName ? (
                <Avatar name={latestReply.author.displayName} size={16} />
              ) : (
                <MessageSquare size={12} strokeWidth={1.75} />
              )}
              <span className="chat-thread-trigger-count">
                {replyCount} {replyCount === 1 ? 'reply' : 'replies'}
              </span>
              {latestReplyLabel && (
                <span className="chat-thread-trigger-time">
                  · {latestReplyLabel}
                </span>
              )}
              <span className="chat-thread-trigger-sep" aria-hidden="true">·</span>
              <span className="chat-thread-trigger-cta">View thread ›</span>
            </button>
          )
        })()}
      </div>

      {/* Action toolbar (on hover / while menu or delete confirmation is open) */}
      {toolbarVisible && (
        <div
          ref={actionsRef}
          className={`chat-message-actions${dockInside ? ' dock-inside' : ''}`}
        >
          {confirmDeleteOpen ? (
            <div className="chat-action-confirm" role="alertdialog" aria-label="Confirm delete message">
              <span className="chat-action-confirm-label">Delete?</span>
              <button
                type="button"
                className="chat-action-confirm-cancel"
                disabled={deleting}
                onClick={() => setConfirmDeleteOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="chat-action-confirm-delete"
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true)
                  try {
                    await onDelete(msg.id)
                    setConfirmDeleteOpen(false)
                  } finally {
                    setDeleting(false)
                  }
                }}
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          ) : (
            <>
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
                  className={`chat-action-btn${toolbarEmojiOpen ? ' active' : ''}`}
                  onClick={(e) => {
                    const openDown = shouldOpenPickerDown(e.currentTarget)
                    setPickerDown(openDown)
                    setInlineEmojiOpen(false)
                    setMoreMenuOpen(false)
                    setToolbarEmojiOpen((o) => !o)
                  }}
                  title="Add reaction"
                  aria-label="Add reaction"
                  aria-expanded={toolbarEmojiOpen}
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
                <button
                  type="button"
                  className="chat-action-btn"
                  onClick={() => {
                    setToolbarEmojiOpen(false)
                    setMoreMenuOpen(false)
                    onEdit(msg.id, msg.content)
                  }}
                  title="Edit message"
                  aria-label="Edit message"
                >
                  <Edit3 size={13} strokeWidth={1.75} />
                </button>
              )}

              {/* Overflow menu (⋯) */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  className={`chat-action-btn${moreMenuOpen ? ' active' : ''}`}
                  onClick={(e) => {
                    setMenuOpenUp(shouldOpenMenuUp(e.currentTarget))
                    setToolbarEmojiOpen(false)
                    setInlineEmojiOpen(false)
                    setCopiedKind(null)
                    setMoreMenuOpen((o) => !o)
                  }}
                  title="More actions"
                  aria-label="More actions"
                  aria-expanded={moreMenuOpen}
                >
                  <MoreHorizontal size={13} strokeWidth={1.9} />
                </button>
                {moreMenuOpen && (
                  <div
                    className={`chat-action-menu${menuOpenUp ? ' open-up' : ''}`}
                    role="menu"
                    aria-label="Message actions"
                  >
                    <button
                      type="button"
                      className={`chat-action-menu-item${copiedKind === 'text' ? ' copied' : ''}`}
                      role="menuitem"
                      onClick={() => void handleCopyAction('text')}
                    >
                      {copiedKind === 'text' ? (
                        <Check size={13} strokeWidth={2.2} />
                      ) : (
                        <Copy size={13} strokeWidth={1.8} />
                      )}
                      <span>{copiedKind === 'text' ? 'Copied' : 'Copy text'}</span>
                    </button>
                    <button
                      type="button"
                      className={`chat-action-menu-item${copiedKind === 'link' ? ' copied' : ''}`}
                      role="menuitem"
                      onClick={() => void handleCopyAction('link')}
                    >
                      {copiedKind === 'link' ? (
                        <Check size={13} strokeWidth={2.2} />
                      ) : (
                        <Link2 size={13} strokeWidth={1.8} />
                      )}
                      <span>{copiedKind === 'link' ? 'Copied' : 'Copy link'}</span>
                    </button>
                  </div>
                )}
              </div>

              {isMine && (
                <>
                  <span className="chat-action-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className="chat-action-btn danger"
                    onClick={() => {
                      setToolbarEmojiOpen(false)
                      setMoreMenuOpen(false)
                      setConfirmDeleteOpen(true)
                    }}
                    title="Delete message"
                    aria-label="Delete message"
                  >
                    <Trash2 size={13} strokeWidth={1.75} />
                  </button>
                </>
              )}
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

// ---------------------------------------------------------------------------
// Message composer (shared by Channel MessageInput & ThreadPanel)
// ---------------------------------------------------------------------------

type AutocompleteTrigger =
  | { kind: 'mention'; query: string; start: number; end: number; key: string }
  | { kind: 'task'; query: string; start: number; end: number; key: string }

function detectAutocomplete(value: string, cursor: number): AutocompleteTrigger | null {
  const safeCursor = Math.max(0, Math.min(cursor, value.length))
  const before = value.slice(0, safeCursor)

  const taskMatch = before.match(/(?:^|[\s(])#([A-Za-z0-9-]{0,24})$/)
  if (taskMatch) {
    const query = taskMatch[1]
    const start = before.lastIndexOf('#')
    if (start >= 0) {
      return { kind: 'task', query, start, end: safeCursor, key: `#${start}:${query}` }
    }
  }

  const mentionMatch = before.match(/(?:^|[\s(])@([^\s@\n]{0,24})$/)
  if (mentionMatch) {
    const query = mentionMatch[1]
    const start = before.lastIndexOf('@')
    if (start >= 0) {
      return { kind: 'mention', query, start, end: safeCursor, key: `@${start}:${query}` }
    }
  }

  return null
}

function ChatComposer({
  contextKey,
  placeholder,
  sendTitle,
  submitAriaLabel,
  maxHeight = 160,
  showHints = false,
  exampleCode = 'MOB-1',
  members,
  tasks,
  onTyping,
  onSubmit,
  variant = 'channel',
}: {
  contextKey: string
  placeholder: string
  sendTitle: string
  submitAriaLabel: string
  maxHeight?: number
  showHints?: boolean
  exampleCode?: string
  members: MentionCandidate[]
  tasks: TaskAutocompleteItem[]
  onTyping?: () => void
  onSubmit: (content: string, fileId?: string) => Promise<void>
  variant?: 'channel' | 'thread'
}) {
  const currentUserId = useAuthStore((s) => s.user?.id)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [isFocused, setIsFocused] = useState(false)
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false)
  const [trigger, setTrigger] = useState<AutocompleteTrigger | null>(null)
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const [selectedIndex, setSelectedIndex] = useState(0)

  const [uploadingFile, setUploadingFile] = useState<File | null>(null)
  const [pendingAttachment, setPendingAttachment] = useState<{
    file: UploadedChatFile
    localPreviewUrl?: string
  } | null>(null)
  const [uploadError, setUploadError] = useState<{ message: string; retryFile?: File } | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const autocompleteItemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const uploadSeqRef = useRef(0)
  const localPreviewRef = useRef<string | undefined>(undefined)

  const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/i.test(
    (navigator as any).userAgentData?.platform ?? navigator.platform ?? navigator.userAgent
  )

  const revokeLocalPreview = useCallback(() => {
    if (localPreviewRef.current) {
      URL.revokeObjectURL(localPreviewRef.current)
      localPreviewRef.current = undefined
    }
  }, [])

  useEffect(() => {
    return () => {
      revokeLocalPreview()
    }
  }, [revokeLocalPreview])

  // Auto-grow textarea cleanly
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const nextHeight = Math.min(el.scrollHeight, maxHeight)
    el.style.height = `${nextHeight}px`
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden'
  }, [text, maxHeight])

  // Reset transient composer state cleanly when switching channels/threads
  useEffect(() => {
    uploadSeqRef.current++
    setEmojiPickerOpen(false)
    setTrigger(null)
    setDismissedKey(null)
    setSelectedIndex(0)
    setUploadingFile(null)
    setPendingAttachment(null)
    setUploadError(null)
    setSendError(null)
    revokeLocalPreview()
  }, [contextKey, revokeLocalPreview])

  // Autocomplete candidates
  const suggestions = useMemo(() => {
    if (!trigger || dismissedKey === trigger.key) {
      return { kind: null as null, items: [] as Array<MentionCandidate | TaskAutocompleteItem> }
    }
    const q = trigger.query.trim().toLowerCase()

    if (trigger.kind === 'mention') {
      const matched = members.filter((m) => {
        if (!q) return true
        return (
          m.displayName.toLowerCase().includes(q) ||
          (m.email?.toLowerCase().includes(q) ?? false)
        )
      })
      matched.sort((a, b) => {
        const aStarts = q && a.displayName.toLowerCase().startsWith(q) ? 0 : 1
        const bStarts = q && b.displayName.toLowerCase().startsWith(q) ? 0 : 1
        if (aStarts !== bStarts) return aStarts - bStarts
        const aSelf = a.id === currentUserId ? 1 : 0
        const bSelf = b.id === currentUserId ? 1 : 0
        return aSelf - bSelf
      })
      return { kind: 'mention' as const, items: matched.slice(0, 8) }
    }

    const matchedTasks = tasks.filter((item) => {
      if (!q) return true
      return (
        item.code.toLowerCase().includes(q) ||
        item.task.title.toLowerCase().includes(q) ||
        item.projectName.toLowerCase().includes(q)
      )
    })
    matchedTasks.sort((a, b) => {
      if (!q) return 0
      const aCode = a.code.toLowerCase().startsWith(q) ? 0 : 1
      const bCode = b.code.toLowerCase().startsWith(q) ? 0 : 1
      return aCode - bCode
    })
    return { kind: 'task' as const, items: matchedTasks.slice(0, 8) }
  }, [trigger, dismissedKey, members, tasks, currentUserId])

  const autocompleteOpen = Boolean(suggestions.kind && suggestions.items.length > 0)
  const clampedIndex = autocompleteOpen
    ? Math.min(selectedIndex, suggestions.items.length - 1)
    : 0

  useEffect(() => {
    setSelectedIndex(0)
  }, [trigger?.kind, trigger?.query])

  useEffect(() => {
    if (!autocompleteOpen) return
    const activeEl = autocompleteItemRefs.current[clampedIndex]
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [autocompleteOpen, clampedIndex])

  const syncAutocompleteFromEl = (nextValue: string, el: HTMLTextAreaElement | null) => {
    const pos = el?.selectionStart ?? nextValue.length
    const nextTrigger = detectAutocomplete(nextValue, pos)
    setTrigger(nextTrigger)
    if (!nextTrigger || nextTrigger.key !== dismissedKey) {
      setDismissedKey(null)
    }
  }

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    const needsLeadingSpace =
      start > 0 && (snippet.startsWith('@') || snippet.startsWith('#')) && !/[\s(]/.test(text[start - 1] ?? '')
    const insertion = needsLeadingSpace ? ` ${snippet}` : snippet
    const nextText = text.slice(0, start) + insertion + text.slice(end)
    const nextPos = start + insertion.length

    setText(nextText)
    setSendError(null)
    onTyping?.()

    const nextTrigger = detectAutocomplete(nextText, nextPos)
    setTrigger(nextTrigger)
    setDismissedKey(null)
    setSelectedIndex(0)

    requestAnimationFrame(() => {
      const target = textareaRef.current
      if (!target) return
      target.focus()
      target.setSelectionRange(nextPos, nextPos)
    })
  }

  const selectSuggestion = (item: MentionCandidate | TaskAutocompleteItem) => {
    if (!trigger) return
    const token = suggestions.kind === 'mention'
      ? `@${(item as MentionCandidate).displayName} `
      : `#${(item as TaskAutocompleteItem).code} `

    const nextText = text.slice(0, trigger.start) + token + text.slice(trigger.end)
    const nextPos = trigger.start + token.length

    setText(nextText)
    setTrigger(null)
    setDismissedKey(null)
    setSelectedIndex(0)
    setSendError(null)
    onTyping?.()

    requestAnimationFrame(() => {
      const target = textareaRef.current
      if (!target) return
      target.focus()
      target.setSelectionRange(nextPos, nextPos)
    })
  }

  const startFileUpload = async (file: File) => {
    setUploadError(null)
    setSendError(null)

    if (file.size <= 0) {
      setUploadError({ message: 'Empty files (0 bytes) cannot be uploaded.' })
      return
    }
    if (file.size > 50 * 1024 * 1024) {
      setUploadError({ message: 'Files must be 50 MB or smaller.' })
      return
    }

    const seq = ++uploadSeqRef.current
    revokeLocalPreview()
    const localUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined
    localPreviewRef.current = localUrl

    setPendingAttachment(null)
    setUploadingFile(file)

    try {
      const uploaded = await chatStorageApi.uploadFile(file)
      if (uploadSeqRef.current !== seq) {
        if (localUrl) URL.revokeObjectURL(localUrl)
        return
      }
      setPendingAttachment({ file: uploaded, localPreviewUrl: localUrl })
      setUploadingFile(null)
    } catch (err: any) {
      if (uploadSeqRef.current !== seq) {
        if (localUrl) URL.revokeObjectURL(localUrl)
        return
      }
      revokeLocalPreview()
      const msg = err?.response?.data?.error || err?.message || 'Failed to upload attachment'
      setUploadingFile(null)
      setUploadError({ message: msg, retryFile: file })
    }
  }

  const removeAttachment = () => {
    uploadSeqRef.current++
    setUploadingFile(null)
    setPendingAttachment(null)
    setUploadError(null)
    revokeLocalPreview()
  }

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0]
    e.target.value = ''
    if (!picked) return
    void startFileUpload(picked)
  }

  const canSend = (Boolean(text.trim()) || Boolean(pendingAttachment)) && !sending && !uploadingFile

  const submit = async () => {
    if (!canSend) return
    const trimmed = text.trim()
    const attachmentSnapshot = pendingAttachment
    const finalContent = trimmed || `[Attachment: ${attachmentSnapshot!.file.name}]`

    setSending(true)
    setEmojiPickerOpen(false)
    setTrigger(null)
    setSendError(null)
    setText('')
    setPendingAttachment(null)

    try {
      await onSubmit(finalContent, attachmentSnapshot?.file.id)
      revokeLocalPreview()
    } catch (err: any) {
      setText(trimmed)
      setPendingAttachment(attachmentSnapshot)
      setSendError(err?.response?.data?.error || err?.message || 'Failed to send message')
    } finally {
      setSending(false)
    }
    textareaRef.current?.focus()
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (autocompleteOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedIndex((prev) => (prev + 1) % suggestions.items.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedIndex((prev) => (prev - 1 + suggestions.items.length) % suggestions.items.length)
        return
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        e.preventDefault()
        const targetItem = suggestions.items[clampedIndex]
        if (targetItem) selectSuggestion(targetItem)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (trigger) setDismissedKey(trigger.key)
        return
      }
    }

    if (e.key === 'Escape' && emojiPickerOpen) {
      e.preventDefault()
      e.stopPropagation()
      setEmojiPickerOpen(false)
      return
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void submit()
    }
  }

  return (
    <div className={variant === 'thread' ? 'chat-thread-composer' : 'chat-input-wrapper'}>
      <div className="chat-input-box">
        {/* Live @mention / #task autocomplete dropdown */}
        {autocompleteOpen && suggestions.kind && (
          <div
            className="chat-autocomplete-menu"
            role="listbox"
            aria-label={suggestions.kind === 'mention' ? 'Mention teammate' : 'Reference task'}
            onMouseDown={(e) => e.preventDefault()}
          >
            <div className="chat-autocomplete-header">
              <span>{suggestions.kind === 'mention' ? 'People' : 'Tasks'}</span>
              <span className="chat-autocomplete-hint-keys">↑↓ · Enter to select</span>
            </div>
            {(() => {
              const showTaskProjectName =
                suggestions.kind === 'task' &&
                new Set((suggestions.items as TaskAutocompleteItem[]).map((i) => i.task.projectId)).size > 1
              return suggestions.items.map((item, idx) => {
                const active = idx === clampedIndex
                if (suggestions.kind === 'mention') {
                  const member = item as MentionCandidate
                  const isSelf = member.id === currentUserId
                  return (
                    <button
                      key={member.id}
                      ref={(el) => { autocompleteItemRefs.current[idx] = el }}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`chat-autocomplete-item${active ? ' active' : ''}`}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => selectSuggestion(member)}
                    >
                      <Avatar name={member.displayName} size={22} />
                      <span className="chat-autocomplete-primary">
                        {member.displayName}
                        {isSelf && <span className="chat-autocomplete-self-tag">(you)</span>}
                      </span>
                      {member.email && (
                        <span className="chat-autocomplete-secondary">{member.email}</span>
                      )}
                    </button>
                  )
                }

                const taskItem = item as TaskAutocompleteItem
                return (
                  <button
                    key={taskItem.task.id}
                    ref={(el) => { autocompleteItemRefs.current[idx] = el }}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`chat-autocomplete-item${active ? ' active' : ''}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => selectSuggestion(taskItem)}
                  >
                    <span
                      className="chat-autocomplete-status-dot"
                      style={{ background: taskItem.statusColor }}
                    />
                    <span className="chat-autocomplete-code">{taskItem.code}</span>
                    <span className="chat-autocomplete-primary">{taskItem.task.title}</span>
                    {showTaskProjectName && (
                      <span className="chat-autocomplete-secondary chat-autocomplete-project">
                        {taskItem.projectName}
                      </span>
                    )}
                  </button>
                )
              })
            })()}
          </div>
        )}

        {/* Pending attachment chip or upload progress */}
        {(uploadingFile || pendingAttachment) && (
          <div className="chat-pending-attachments">
            {uploadingFile && (
              <div className="chat-pending-file-chip uploading">
                <Loader2 size={13} strokeWidth={2} className="spin" />
                <span className="chat-pending-file-name" title={uploadingFile.name}>
                  {uploadingFile.name}
                </span>
                <span className="chat-pending-file-meta">
                  {formatFileSize(uploadingFile.size)} · Uploading…
                </span>
                <button
                  type="button"
                  className="chat-pending-file-remove"
                  onClick={removeAttachment}
                  title="Cancel upload"
                  aria-label="Cancel upload"
                >
                  <X size={12} strokeWidth={2.25} />
                </button>
              </div>
            )}
            {pendingAttachment && (
              <div className="chat-pending-file-chip">
                {pendingAttachment.localPreviewUrl ? (
                  <img
                    src={pendingAttachment.localPreviewUrl}
                    alt={pendingAttachment.file.name}
                    className="chat-pending-file-thumb"
                  />
                ) : (
                  <FileText size={13} strokeWidth={1.85} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                )}
                <span className="chat-pending-file-name" title={pendingAttachment.file.name}>
                  {pendingAttachment.file.name}
                </span>
                <span className="chat-pending-file-meta">
                  {formatFileSize(pendingAttachment.file.size)}
                </span>
                <button
                  type="button"
                  className="chat-pending-file-remove"
                  onClick={removeAttachment}
                  title="Remove attachment"
                  aria-label="Remove attachment"
                >
                  <X size={12} strokeWidth={2.25} />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Inline upload/send error banner */}
        {(uploadError || sendError) && (
          <div className="chat-composer-error" role="alert">
            <AlertCircle size={13} strokeWidth={2} style={{ flexShrink: 0 }} />
            <span className="chat-composer-error-text">
              {uploadError?.message ?? sendError}
            </span>
            {uploadError?.retryFile && (
              <button
                type="button"
                className="chat-composer-error-action"
                onClick={() => void startFileUpload(uploadError.retryFile!)}
              >
                <RotateCcw size={11} strokeWidth={2} />
                <span>Retry</span>
              </button>
            )}
            <button
              type="button"
              className="chat-composer-error-dismiss"
              onClick={() => { setUploadError(null); setSendError(null) }}
              aria-label="Dismiss error"
            >
              <X size={12} strokeWidth={2} />
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          style={{ display: 'none' }}
          onChange={handleFileInputChange}
          aria-hidden="true"
          tabIndex={-1}
        />

        <textarea
          ref={textareaRef}
          className="chat-input"
          placeholder={placeholder}
          value={text}
          onChange={(e) => {
            const val = e.target.value
            setText(val)
            setSendError(null)
            syncAutocompleteFromEl(val, e.currentTarget)
            onTyping?.()
          }}
          onClick={(e) => syncAutocompleteFromEl(text, e.currentTarget)}
          onKeyUp={(e) => {
            if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
              syncAutocompleteFromEl(e.currentTarget.value, e.currentTarget)
            }
          }}
          onFocus={() => setIsFocused(true)}
          onBlur={() => {
            setIsFocused(false)
            setEmojiPickerOpen(false)
            setTrigger(null)
          }}
          onKeyDown={onKeyDown}
          rows={1}
        />

        <div className="chat-composer-footer">
          <div className="chat-composer-actions">
            <button
              type="button"
              className={`chat-composer-action-btn${uploadingFile || pendingAttachment ? ' active' : ''}`}
              title="Attach file"
              aria-label="Attach file"
              disabled={sending || Boolean(uploadingFile)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip size={16} strokeWidth={1.9} />
            </button>

            <div className="chat-composer-action-wrap">
              <button
                type="button"
                className={`chat-composer-action-btn${emojiPickerOpen ? ' active' : ''}`}
                title="Insert emoji"
                aria-label="Insert emoji"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setEmojiPickerOpen((o) => !o)
                  textareaRef.current?.focus()
                }}
              >
                <Smile size={16} strokeWidth={1.9} />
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
              className={`chat-composer-action-btn${trigger?.kind === 'mention' ? ' active' : ''}`}
              title="Mention teammate (@)"
              aria-label="Mention teammate (@)"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertAtCursor('@')}
            >
              <AtSign size={16} strokeWidth={1.9} />
            </button>

            <button
              type="button"
              className={`chat-composer-action-btn chat-composer-task-btn${trigger?.kind === 'task' ? ' active' : ''}`}
              title={`Reference a task (#${exampleCode})`}
              aria-label={`Reference a task (#${exampleCode})`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertAtCursor('#')}
            >
              <ListTodo size={15} strokeWidth={1.9} />
              <span className="chat-composer-task-label">Task</span>
            </button>
          </div>

          <button
            type="button"
            className="chat-send-btn"
            onClick={() => void submit()}
            disabled={!canSend}
            title={`${sendTitle} (${isMac ? 'Return' : 'Enter'})`}
            aria-label={submitAriaLabel}
          >
            {sending
              ? <Loader2 size={14} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} />
              : <Send size={14} strokeWidth={2} />}
          </button>
        </div>
      </div>

      <div className={`chat-input-hint${showHints && isFocused ? ' visible' : ''}`}>
        <span>
          <strong>{isMac ? 'Return' : 'Enter'}</strong> {variant === 'thread' ? 'to reply' : 'to send'} ·{' '}
          <strong>{isMac ? 'Shift + Return' : 'Shift + Enter'}</strong> new line
          {variant === 'channel' && (
            <>
              {' '}· Type <strong>@</strong> to mention · <strong>#{exampleCode}</strong> for tasks
            </>
          )}
        </span>
      </div>
    </div>
  )
}

function MessageInput({
  channelId,
  channelName,
  channelType,
  matchedProject,
  members,
  tasks,
}: {
  channelId: string
  channelName: string
  channelType: Channel['type']
  matchedProject: Project | null
  members: MentionCandidate[]
  tasks: TaskAutocompleteItem[]
}) {
  const sendMessage = useChatStore((s) => s.sendMessage)
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cleanChannelName = channelName.replace(/^#+/, '')
  const examplePrefix = matchedProject
    ? (matchedProject.key?.trim().toUpperCase() || deriveProjectPrefix(matchedProject.name))
    : 'MOB'
  const exampleCode = `${examplePrefix}-1`

  const handleTyping = useCallback(() => {
    messagesApi.typingStart(channelId)
    if (typingTimeout.current) clearTimeout(typingTimeout.current)
    typingTimeout.current = setTimeout(() => messagesApi.typingStop(channelId), 2000)
  }, [channelId])

  useEffect(() => {
    return () => {
      if (typingTimeout.current) clearTimeout(typingTimeout.current)
    }
  }, [channelId])

  const placeholder = channelType === 'DIRECT'
    ? `Message ${cleanChannelName}`
    : `Message #${cleanChannelName}`

  return (
    <ChatComposer
      contextKey={`channel:${channelId}`}
      placeholder={placeholder}
      sendTitle="Send"
      submitAriaLabel="Send message"
      maxHeight={160}
      showHints
      exampleCode={exampleCode}
      members={members}
      tasks={tasks}
      onTyping={handleTyping}
      onSubmit={(content, fileId) => sendMessage(channelId, content, fileId)}
      variant="channel"
    />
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
  onCreateTask,
  onOpenThread,
  linkedTasksByMsgId,
  taskStatusById,
  mentionNames,
  currentUserName,
}: {
  channel: Channel
  onCreateTask: (msg: ChatMessage) => void
  onOpenThread: (parentId: string) => void
  linkedTasksByMsgId: Record<string, { id: string; title: string; code: string }>
  taskStatusById: Record<string, TaskStatus>
  mentionNames: string[]
  currentUserName?: string | null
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

  const location = useLocation()
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const newDividerRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)
  const prevChannelIdRef = useRef<string | null>(null)
  const prevMsgCountRef = useRef(0)
  const handledHashRef = useRef<string | null>(null)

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
        if (location.hash.startsWith('#msg-')) {
          const targetEl = document.getElementById(location.hash.slice(1))
          if (targetEl && container.contains(targetEl)) {
            targetEl.scrollIntoView({ behavior: 'auto', block: 'center' })
            handledHashRef.current = `${channelId}:${location.hash}`
            const dist = container.scrollHeight - container.scrollTop - container.clientHeight
            const nearBottom = dist <= 80
            isNearBottomRef.current = nearBottom
            setIsScrolledUp(!nearBottom)
            return
          }
        }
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
  }, [channelId, msgs, messagesLoading, user?.id, location.hash])

  // Deep-scroll when clicking or landing on a #msg-<id> link within the loaded channel
  useEffect(() => {
    if (!location.hash.startsWith('#msg-')) return
    const key = `${channelId}:${location.hash}`
    if (handledHashRef.current === key) return
    const targetId = location.hash.slice(5)
    if (!msgs.some((m) => m.id === targetId)) return
    requestAnimationFrame(() => {
      const container = scrollContainerRef.current
      const targetEl = document.getElementById(`msg-${targetId}`)
      if (container && targetEl && container.contains(targetEl)) {
        handledHashRef.current = key
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' })
        const dist = container.scrollHeight - container.scrollTop - container.clientHeight
        const nearBottom = dist <= 80
        isNearBottomRef.current = nearBottom
        setIsScrolledUp(!nearBottom)
      }
    })
  }, [channelId, msgs, location.hash])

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

  return (
    <div className="chat-thread-stage">
      <div className="chat-thread" ref={scrollContainerRef} onScroll={handleThreadScroll}>
        <div className="chat-thread-inner">
          {msgs.length === 0 && (
            <p className="chat-thread-empty-note chat-thread-empty-state">
              No messages yet — send a note below to kick things off.
            </p>
          )}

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
                        linkedTaskStatus={
                          linkedTasksByMsgId[msg.id]
                            ? taskStatusById[linkedTasksByMsgId[msg.id].id]
                            : undefined
                        }
                        mentionNames={mentionNames}
                        currentUserName={currentUserName}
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
  linkedTasksByMsgId,
  taskStatusById,
  members,
  mentionNames,
  tasks,
  exampleCode,
}: {
  channel: Channel
  channelName: string
  parentMsg: ChatMessage
  onClose: () => void
  onCreateTask: (msg: ChatMessage) => void
  hasOpenModal: boolean
  linkedTasksByMsgId: Record<string, { id: string; title: string; code: string }>
  taskStatusById: Record<string, TaskStatus>
  members: MentionCandidate[]
  mentionNames: string[]
  tasks: TaskAutocompleteItem[]
  exampleCode: string
}) {
  const replies = useChatStore((s) => s.repliesByParentId[parentMsg.id] ?? EMPTY_MSGS)
  const loading = useChatStore((s) => s.repliesLoading[parentMsg.id] ?? false)
  const sendReply = useChatStore((s) => s.sendReply)
  const editMessage = useChatStore((s) => s.editMessage)
  const deleteMessage = useChatStore((s) => s.deleteMessage)
  const toggleReaction = useChatStore((s) => s.toggleReaction)
  const user = useAuthStore((s) => s.user)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')

  const repliesEndRef = useRef<HTMLDivElement>(null)

  const cleanName = channelName.replace(/^#+/, '')
  const subtitle = channel.type === 'DIRECT' ? cleanName : `#${cleanName}`

  useEffect(() => {
    if (replies.length > 0) {
      repliesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [replies.length])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !hasOpenModal && !editingId) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, hasOpenModal, editingId])

  const startEdit = (id: string, content: string) => { setEditingId(id); setEditText(content) }
  const cancelEdit = () => { setEditingId(null); setEditText('') }
  const saveEdit = async (id: string) => {
    if (!editText.trim()) return
    await editMessage(id, channel.id, editText.trim())
    cancelEdit()
  }

  const displayedReplyCount = Math.max(parentMsg._count?.replies ?? 0, replies.length)
  const rootDateStr = new Date(parentMsg.createdAt).toDateString()
  const showRootDateDivider = rootDateStr !== new Date().toDateString()
  const firstReply = replies[0]
  const firstReplyDateStr = firstReply ? new Date(firstReply.createdAt).toDateString() : null
  const firstReplyDiffersFromRoot = Boolean(firstReplyDateStr && firstReplyDateStr !== rootDateStr)
  const repliesCountLabel =
    displayedReplyCount === 0
      ? 'No replies yet'
      : `${displayedReplyCount} ${displayedReplyCount === 1 ? 'reply' : 'replies'}`
  const repliesHeaderLabel =
    firstReply && firstReplyDiffersFromRoot
      ? `${repliesCountLabel} · ${formatDate(firstReply.createdAt)}`
      : repliesCountLabel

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

      <div className="chat-thread-panel-stage">
        <div className="chat-thread-panel-body">
          {showRootDateDivider && (
            <div className="chat-date-divider">
              <span>{formatDate(parentMsg.createdAt)}</span>
            </div>
          )}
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
              linkedTask={linkedTasksByMsgId[parentMsg.id]}
              linkedTaskStatus={
                linkedTasksByMsgId[parentMsg.id]
                  ? taskStatusById[linkedTasksByMsgId[parentMsg.id].id]
                  : undefined
              }
              mentionNames={mentionNames}
              currentUserName={user?.displayName}
            />
          </div>

          <div className="chat-thread-replies-divider">
            <span>{repliesHeaderLabel}</span>
          </div>

          {loading && replies.length === 0 ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: '1.5rem' }}>
              <Loader2 size={18} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite', color: 'var(--text-secondary)' }} />
            </div>
          ) : (
            replies.map((reply, idx) => {
              const prevReply = idx > 0 ? replies[idx - 1] : undefined
              const replyDateStr = new Date(reply.createdAt).toDateString()
              const showDateDivider = Boolean(
                prevReply && replyDateStr !== new Date(prevReply.createdAt).toDateString()
              )
              const continued = !showDateDivider && isContinuation(prevReply, reply)

              return (
                <div key={reply.id}>
                  {showDateDivider && (
                    <div className="chat-date-divider">
                      <span>{formatDate(reply.createdAt)}</span>
                    </div>
                  )}
                  {editingId === reply.id ? (
                    <div className="chat-message">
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
                      msg={reply}
                      isMine={reply.authorId === user?.id}
                      isContinued={continued}
                      inThread
                      onEdit={startEdit}
                      onDelete={(id) => deleteMessage(id, channel.id)}
                      onReact={(id, emoji) => toggleReaction(id, channel.id, emoji)}
                      onCreateTask={onCreateTask}
                      linkedTask={linkedTasksByMsgId[reply.id]}
                      linkedTaskStatus={
                        linkedTasksByMsgId[reply.id]
                          ? taskStatusById[linkedTasksByMsgId[reply.id].id]
                          : undefined
                      }
                      mentionNames={mentionNames}
                      currentUserName={user?.displayName}
                    />
                  )}
                </div>
              )
            })
          )}
          <div ref={repliesEndRef} style={{ height: 1 }} />
        </div>
      </div>

      <ChatComposer
        contextKey={`thread:${channel.id}:${parentMsg.id}`}
        placeholder="Reply in thread…"
        sendTitle="Send reply"
        submitAriaLabel="Send reply"
        maxHeight={120}
        showHints
        exampleCode={exampleCode}
        members={members}
        tasks={tasks}
        onSubmit={(content, fileId) => sendReply(channel.id, parentMsg.id, content, fileId)}
        variant="thread"
      />
    </aside>
  )
}

// ---------------------------------------------------------------------------
// ChatPage
// ---------------------------------------------------------------------------

const EMPTY_MEMBERS: WorkspaceMember[] = []
const EMPTY_TASKS: Task[] = []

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
  const updateChannelDescription = useChatStore((s) => s.updateChannelDescription)
  const user = useAuthStore((s) => s.user)
  const workspaceId = useAuthStore((s) => s.tenant?.workspaceId)
  const setLabel = useBreadcrumbStore((s) => s.setLabel)
  const projects = useTaskStore((s) => s.projects)
  const fetchProjects = useTaskStore((s) => s.fetchProjects)
  const tasksByColumn = useTaskStore((s) => s.tasksByColumn)
  const setActiveProject = useTaskStore((s) => s.setActiveProject)
  const navigate = useNavigate()

  const cachedWorkspaceId = useWorkspaceDataStore((s) => s.cachedWorkspaceId)
  const cachedMembers = useWorkspaceDataStore((s) => s.members)
  const cachedAllTasks = useWorkspaceDataStore((s) => s.allTasks)
  const fetchMembers = useWorkspaceDataStore((s) => s.fetchMembers)
  const fetchAllTasks = useWorkspaceDataStore((s) => s.fetchAllTasks)
  const addAllTask = useWorkspaceDataStore((s) => s.addAllTask)
  const workspaceMembers = cachedWorkspaceId === workspaceId ? cachedMembers : EMPTY_MEMBERS
  const fetchedTasks = cachedWorkspaceId === workspaceId ? cachedAllTasks : EMPTY_TASKS
  const [editingTopic, setEditingTopic] = useState(false)
  const [topicDraft, setTopicDraft] = useState('')
  const [savingTopic, setSavingTopic] = useState(false)
  const [topicError, setTopicError] = useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const topicInputRef = useRef<HTMLInputElement>(null)
  const detailsWrapRef = useRef<HTMLDivElement>(null)
  const submittingTopicRef = useRef(false)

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

  // Load workspace members via shared SWR cache for @mention autocomplete and highlighting
  useEffect(() => {
    if (workspaceId) {
      void fetchMembers(workspaceId)
    }
  }, [workspaceId, fetchMembers])

  // Ensure projects and tasks across the workspace are cached for #task autocomplete
  useEffect(() => {
    if (projects.length === 0) {
      fetchProjects().catch(() => {})
    }
  }, [projects.length, fetchProjects])

  const projectsKey = useMemo(() => projects.map((p) => p.id).sort().join(','), [projects])

  useEffect(() => {
    const currentProjects = useTaskStore.getState().projects
    if (workspaceId && currentProjects.length > 0) {
      void fetchAllTasks(workspaceId, currentProjects)
    }
  }, [workspaceId, projectsKey, fetchAllTasks])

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

  const mentionMembers = useMemo<MentionCandidate[]>(() => {
    const byId = new Map<string, MentionCandidate>()
    for (const m of workspaceMembers) {
      byId.set(m.id, { id: m.id, displayName: m.displayName, email: m.email, role: m.role })
    }
    for (const ch of channels) {
      for (const cm of ch.members) {
        if (cm.user?.id && !byId.has(cm.user.id)) {
          byId.set(cm.user.id, { id: cm.user.id, displayName: cm.user.displayName })
        }
      }
    }
    return Array.from(byId.values()).sort((a, b) => {
      const aSelf = a.id === user?.id ? 1 : 0
      const bSelf = b.id === user?.id ? 1 : 0
      if (aSelf !== bSelf) return aSelf - bSelf
      return a.displayName.localeCompare(b.displayName)
    })
  }, [workspaceMembers, channels, user?.id])

  const mentionNames = useMemo(
    () => mentionMembers.map((m) => m.displayName),
    [mentionMembers]
  )

  const taskAutocompleteItems = useMemo<TaskAutocompleteItem[]>(() => {
    const byId = new Map<string, Task>()
    for (const t of fetchedTasks) {
      byId.set(t.id, t)
    }
    for (const t of Object.values(tasksByColumn).flat()) {
      byId.set(t.id, t)
    }
    const projById = new Map(projects.map((p) => [p.id, p]))
    const projIndexById = new Map(projects.map((p, idx) => [p.id, idx]))
    return Array.from(byId.values())
      .sort((a, b) => {
        const aMatched = matchedProject && a.projectId === matchedProject.id ? 0 : 1
        const bMatched = matchedProject && b.projectId === matchedProject.id ? 0 : 1
        if (aMatched !== bMatched) return aMatched - bMatched
        if (a.projectId !== b.projectId) {
          return (projIndexById.get(a.projectId) ?? 999) - (projIndexById.get(b.projectId) ?? 999)
        }
        const aSeq = a.seqId ?? Number.MAX_SAFE_INTEGER
        const bSeq = b.seqId ?? Number.MAX_SAFE_INTEGER
        if (aSeq !== bSeq) return aSeq - bSeq
        return a.title.localeCompare(b.title)
      })
      .map((task) => {
        const proj = projById.get(task.projectId) ?? null
        const statusMeta = STATUS_CONFIG[task.status] ?? STATUS_CONFIG.TODO
        return {
          task,
          code: formatTaskCode(task, proj),
          projectName: proj?.name ?? 'Project',
          statusColor: statusMeta.color,
        }
      })
  }, [fetchedTasks, tasksByColumn, projects, matchedProject])

  const matchedExampleCode = useMemo(() => {
    const prefix = matchedProject
      ? (matchedProject.key?.trim().toUpperCase() || deriveProjectPrefix(matchedProject.name))
      : 'MOB'
    return `${prefix}-1`
  }, [matchedProject])

  const taskStatusById = useMemo<Record<string, TaskStatus>>(() => {
    const map: Record<string, TaskStatus> = {}
    for (const item of taskAutocompleteItems) {
      map[item.task.id] = item.task.status
    }
    return map
  }, [taskAutocompleteItems])

  const creatorName = useMemo(() => {
    if (!activeChannel?.createdById) return null
    return (
      mentionMembers.find((m) => m.id === activeChannel.createdById)?.displayName ??
      activeChannel.members.find((cm) => cm.user.id === activeChannel.createdById)?.user.displayName ??
      null
    )
  }, [activeChannel, mentionMembers])

  const createdDateLabel = useMemo(() => {
    if (!activeChannel?.createdAt) return null
    return new Date(activeChannel.createdAt).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
  }, [activeChannel?.createdAt])

  useEffect(() => {
    setEditingTopic(false)
    setSavingTopic(false)
    setTopicError(null)
    setDetailsOpen(false)
    submittingTopicRef.current = false
  }, [activeChannelId])

  useEffect(() => {
    if (!detailsOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (detailsWrapRef.current && !detailsWrapRef.current.contains(e.target as Node)) {
        setDetailsOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setDetailsOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [detailsOpen])

  useEffect(() => {
    if (!topicError) return
    const timer = setTimeout(() => setTopicError(null), 4000)
    return () => clearTimeout(timer)
  }, [topicError])

  const openTopicEditor = useCallback(() => {
    if (!activeChannel || activeChannel.type === 'DIRECT') return
    setTopicDraft(activeChannel.description ?? '')
    setTopicError(null)
    submittingTopicRef.current = false
    setEditingTopic(true)
    requestAnimationFrame(() => {
      topicInputRef.current?.focus()
      topicInputRef.current?.select()
    })
  }, [activeChannel])

  const cancelTopicEdit = useCallback(() => {
    if (submittingTopicRef.current || savingTopic) return
    setEditingTopic(false)
  }, [savingTopic])

  const saveTopicEdit = async () => {
    if (!activeChannel || savingTopic) return
    const nextDesc = topicDraft.trim().slice(0, 300)
    const currDesc = (activeChannel.description ?? '').trim()
    if (nextDesc === currDesc) {
      setEditingTopic(false)
      return
    }
    submittingTopicRef.current = true
    setSavingTopic(true)
    setTopicError(null)
    try {
      await updateChannelDescription(activeChannel.id, nextDesc)
      setEditingTopic(false)
    } catch (err: any) {
      const apiErr = err?.response?.data?.error
      const msg =
        typeof apiErr === 'string' && apiErr
          ? apiErr
          : err?.response?.status === 403
            ? 'You do not have permission to edit this channel topic.'
            : 'Unable to update channel topic.'
      setTopicError(msg)
      setEditingTopic(false)
    } finally {
      submittingTopicRef.current = false
      setSavingTopic(false)
    }
  }

  return (
    <div className="chat-page">
      {/* ── Main area (fills full workspace shell) ── */}
      {activeChannel ? (
        <div className="chat-main">
          {/* Compact single-bar pinned header + Channel Details popover */}
          {(() => {
            const isDM = activeChannel.type === 'DIRECT'
            const cleanChannelTitle = activeChannelName.replace(/^#+/, '')
            const channelKindLabel =
              activeChannel.type === 'DIRECT'
                ? 'Direct message'
                : activeChannel.type === 'PRIVATE'
                  ? 'Private channel'
                  : 'Public channel'
            return (
              <div className="chat-header">
                <div className="chat-header-left">
                  <div className="chat-channel-intro-icon">
                    {isDM ? (
                      <AtSign size={14} strokeWidth={1.85} />
                    ) : (
                      <ChannelIcon type={activeChannel.type} size={14} />
                    )}
                  </div>
                  <h1 className="chat-header-name">
                    {cleanChannelTitle}
                  </h1>
                  <span className="chat-header-sep" aria-hidden="true">·</span>

                  {isDM ? (
                    <span className="chat-header-dm-note">
                      Private direct message
                    </span>
                  ) : editingTopic ? (
                    <input
                      ref={topicInputRef}
                      type="text"
                      className="chat-header-topic-input"
                      value={topicDraft}
                      maxLength={300}
                      placeholder="Add a topic… (Enter to save, Esc to cancel)"
                      disabled={savingTopic}
                      onChange={(e) => setTopicDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          void saveTopicEdit()
                        } else if (e.key === 'Escape') {
                          e.preventDefault()
                          e.stopPropagation()
                          setEditingTopic(false)
                        }
                      }}
                      onBlur={cancelTopicEdit}
                      autoFocus
                      aria-label="Channel topic"
                    />
                  ) : (
                    <div className="chat-header-topic-wrap">
                      <button
                        type="button"
                        className={`chat-header-topic-btn${activeChannel.description ? '' : ' empty'}`}
                        onClick={openTopicEditor}
                        title={
                          activeChannel.description
                            ? `${activeChannel.description} (click to edit)`
                            : 'Add a topic'
                        }
                      >
                        <span className="chat-header-topic-text">
                          {activeChannel.description || 'Add a topic'}
                        </span>
                        <Edit3 size={11} strokeWidth={1.85} className="chat-header-topic-edit-icon" />
                      </button>
                      {topicError && (
                        <div className="chat-header-topic-error" role="alert">
                          <span>{topicError}</span>
                          <button
                            type="button"
                            className="chat-header-topic-error-dismiss"
                            onClick={() => setTopicError(null)}
                            aria-label="Dismiss error"
                          >
                            <X size={11} strokeWidth={2} />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="chat-header-actions">
                  <div className="chat-details-wrap" ref={detailsWrapRef}>
                    <button
                      type="button"
                      className={`chat-header-details-btn${detailsOpen ? ' active' : ''}`}
                      onClick={() => setDetailsOpen((o) => !o)}
                      title={isDM ? 'Conversation details' : 'Channel details'}
                      aria-label={isDM ? 'Conversation details' : 'Channel details'}
                      aria-expanded={detailsOpen}
                    >
                      <Users size={13} strokeWidth={1.75} />
                      <span>
                        {activeChannel.members.length} {activeChannel.members.length === 1 ? 'member' : 'members'}
                      </span>
                      <Info size={12} strokeWidth={1.8} className="chat-header-details-info-icon" />
                    </button>

                    {detailsOpen && (
                      <div
                        className="chat-details-popover"
                        role="dialog"
                        aria-label={isDM ? 'Conversation details' : 'Channel details'}
                      >
                        <div className="chat-details-popover-head">
                          <div className="chat-details-popover-title-row">
                            <span className="chat-details-popover-title">
                              {isDM ? cleanChannelTitle : `#${cleanChannelTitle}`}
                            </span>
                            <span className="chat-details-popover-kind">{channelKindLabel}</span>
                          </div>
                          {!isDM && createdDateLabel && (
                            <div className="chat-details-popover-meta">
                              {creatorName
                                ? `Created by ${creatorName} on ${createdDateLabel}`
                                : `Created on ${createdDateLabel}`}
                            </div>
                          )}
                        </div>

                        {!isDM && (
                          <div className="chat-details-popover-section">
                            <div className="chat-details-popover-label">Topic</div>
                            {activeChannel.description ? (
                              <div className="chat-details-popover-desc-row">
                                <p className="chat-details-popover-desc">{activeChannel.description}</p>
                                <button
                                  type="button"
                                  className="chat-details-popover-edit"
                                  onClick={() => {
                                    setDetailsOpen(false)
                                    openTopicEditor()
                                  }}
                                >
                                  Edit
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="chat-details-popover-add"
                                onClick={() => {
                                  setDetailsOpen(false)
                                  openTopicEditor()
                                }}
                              >
                                Add a topic
                              </button>
                            )}
                          </div>
                        )}

                        <div className="chat-details-popover-section">
                          <div className="chat-details-popover-label">
                            Members · {activeChannel.members.length}
                          </div>
                          <div className="chat-details-member-list">
                            {activeChannel.members.map((m) => (
                              <div key={m.user.id} className="chat-details-member-row">
                                <Avatar name={m.user.displayName} size={20} />
                                <span className="chat-details-member-name">
                                  {m.user.displayName}
                                  {m.user.id === user?.id && (
                                    <span className="chat-autocomplete-self-tag">(you)</span>
                                  )}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {!isDM && (
                    <button
                      type="button"
                      className="chat-header-tasks-btn"
                      onClick={handleViewTasks}
                      title={matchedProject ? `View tasks in ${matchedProject.name}` : 'View tasks'}
                    >
                      <CheckSquare size={13} strokeWidth={1.85} />
                      {matchedProject ? (
                        <>
                          <span className="chat-header-tasks-label-full">{matchedProject.name} Tasks</span>
                          <span className="chat-header-tasks-label-short">Tasks</span>
                        </>
                      ) : (
                        <span>Tasks</span>
                      )}
                      <ChevronRight size={13} strokeWidth={2} />
                    </button>
                  )}
                </div>
              </div>
            )
          })()}

          {/* Messages */}
          <MessageThread
            channel={activeChannel}
            onCreateTask={(m) => setMsgToTaskSource(m)}
            onOpenThread={(parentId) => openThread(parentId)}
            linkedTasksByMsgId={linkedTasksByMsgId}
            taskStatusById={taskStatusById}
            mentionNames={mentionNames}
            currentUserName={user?.displayName}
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
            members={mentionMembers}
            tasks={taskAutocompleteItems}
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
            linkedTasksByMsgId={linkedTasksByMsgId}
            taskStatusById={taskStatusById}
            members={mentionMembers}
            mentionNames={mentionNames}
            tasks={taskAutocompleteItems}
            exampleCode={matchedExampleCode}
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
            if (workspaceId) {
              addAllTask(workspaceId, task)
            }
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
