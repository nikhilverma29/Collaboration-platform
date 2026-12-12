import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Search,
  Home,
  CheckSquare,
  MessageSquare,
  FileText,
  CalendarDays,
  Sparkles,
  Settings,
  ArrowRight,
  Clock,
  Folder,
  Hash,
  Lock,
  Plus,
} from 'lucide-react'
import { useTaskStore } from '@/stores/task-store'
import { useChatStore } from '@/stores/chat-store'

// ---------------------------------------------------------------------------
// Command palette data
// ---------------------------------------------------------------------------

interface CommandItem {
  id: string
  label: string
  description?: string
  icon: React.ElementType
  to?: string
  action?: () => void
  group: string
  keywords?: string[]
}

const NAV_ITEMS: CommandItem[] = [
  { id: 'home',     label: 'Go to Home',     icon: Home,          to: '/workspace/dashboard', group: 'Navigate', keywords: ['dashboard'] },
  { id: 'tasks',    label: 'Go to Tasks',    icon: CheckSquare,   to: '/workspace/tasks',     group: 'Navigate' },
  { id: 'chat',     label: 'Go to Chat',     icon: MessageSquare, to: '/workspace/chat',      group: 'Navigate' },
  { id: 'docs',     label: 'Go to Docs',     icon: FileText,      to: '/workspace/docs',      group: 'Navigate' },
  { id: 'calendar', label: 'Go to Calendar', icon: CalendarDays,  to: '/workspace/calendar',  group: 'Navigate' },
  { id: 'ai',       label: 'Go to AI',       icon: Sparkles,      to: '/workspace/ai',        group: 'Navigate', keywords: ['copilot', 'assistant'] },
  { id: 'settings', label: 'Open Settings',  icon: Settings,      to: '/workspace/settings',  group: 'Navigate' },
]

// ---------------------------------------------------------------------------
// Command Palette
// ---------------------------------------------------------------------------

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const navigate = useNavigate()
  const [query, setQuery]       = useState('')
  const [cursor, setCursor]     = useState(0)
  const inputRef  = useRef<HTMLInputElement>(null)
  const listRef   = useRef<HTMLDivElement>(null)

  // Focus input when opened
  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 50)
      setQuery('')
      setCursor(0)
    }
  }, [open])

  const projects         = useTaskStore((s) => s.projects)
  const tasksByColumn    = useTaskStore((s) => s.tasksByColumn)
  const setActiveProject = useTaskStore((s) => s.setActiveProject)
  const channels         = useChatStore((s) => s.channels)
  const setActiveChannel = useChatStore((s) => s.setActiveChannel)

  const allItems = useMemo(() => {
    const q = query.trim().toLowerCase()

    // 1. Static Navigation items
    const navItems: CommandItem[] = NAV_ITEMS.map((item) => ({ ...item }))

    // 2. Quick Action commands
    const actionItems: CommandItem[] = [
      {
        id: 'act-new-task',
        label: 'Create new task',
        description: 'Open task creator in first column',
        icon: Plus,
        action: () => navigate('/workspace/tasks?action=new-task'),
        group: 'Actions',
        keywords: ['new task', 'create task', 'add task'],
      },
      {
        id: 'act-new-dm',
        label: 'Send direct message',
        description: 'Start a conversation with a teammate',
        icon: MessageSquare,
        action: () => navigate('/workspace/chat?action=new-dm'),
        group: 'Actions',
        keywords: ['message', 'dm', 'chat'],
      },
      {
        id: 'act-new-channel',
        label: 'Create new channel',
        description: 'Create a new discussion channel',
        icon: Hash,
        action: () => navigate('/workspace/chat?action=new-channel'),
        group: 'Actions',
        keywords: ['channel', 'chat'],
      },
      {
        id: 'act-new-project',
        label: 'Create new project',
        description: 'Add a new project to this workspace',
        icon: Folder,
        action: () => navigate('/workspace/tasks?action=new-project'),
        group: 'Actions',
        keywords: ['project', 'space'],
      },
    ]

    // 3. Project items
    const projectItems: CommandItem[] = projects.map((p) => ({
      id: `proj-${p.id}`,
      label: p.name,
      description: 'Project',
      icon: Folder,
      action: async () => {
        await setActiveProject(p.id)
        navigate('/workspace/tasks')
      },
      group: 'Projects',
      keywords: [p.name.toLowerCase()],
    }))

    // 4. Channel items
    const channelItems: CommandItem[] = channels.map((c) => ({
      id: `ch-${c.id}`,
      label: c.name ? `#${c.name}` : 'Direct Message',
      description: c.type === 'DIRECT' ? 'Direct Message' : c.type === 'PRIVATE' ? 'Private Channel' : 'Channel',
      icon: c.type === 'PRIVATE' ? Lock : Hash,
      action: async () => {
        await setActiveChannel(c.id)
        navigate('/workspace/chat')
      },
      group: 'Channels',
      keywords: [c.name?.toLowerCase() ?? ''],
    }))

    // 5. Task items (from currently loaded tasksByColumn)
    const flatTasks = Object.values(tasksByColumn).flat()
    const taskItems: CommandItem[] = flatTasks.map((t) => {
      const taskCode = t.seqId ? `SYN-${t.seqId}` : `SYN-${t.id.slice(-6).toUpperCase()}`
      return {
        id: `task-${t.id}`,
        label: t.title,
        description: `${taskCode} · ${t.status.replace('_', ' ')}`,
        icon: CheckSquare,
        action: () => {
          navigate(`/workspace/tasks?taskId=${t.id}`)
        },
        group: 'Tasks',
        keywords: [t.title.toLowerCase(), taskCode.toLowerCase(), t.labels?.toLowerCase() ?? ''],
      }
    })

    // If query is empty, show Quick Actions, Projects, and Top Channels as suggestions
    if (!q) {
      return [
        ...actionItems.slice(0, 2),
        ...projectItems.slice(0, 3),
        ...channelItems.slice(0, 3),
        ...navItems,
      ]
    }

    // When query is typed, filter across all pools
    const filterPool = (pool: CommandItem[]) =>
      pool.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.description?.toLowerCase().includes(q) ||
          item.keywords?.some((k) => k.toLowerCase().includes(q))
      )

    return [
      ...filterPool(taskItems),
      ...filterPool(channelItems),
      ...filterPool(projectItems),
      ...filterPool(actionItems),
      ...filterPool(navItems),
    ]
  }, [query, projects, tasksByColumn, channels, navigate, setActiveProject, setActiveChannel])

  const execute = useCallback((item: CommandItem) => {
    if (item.to) navigate(item.to)
    else item.action?.()
    onClose()
  }, [navigate, onClose])

  // Keyboard navigation
  useEffect(() => {
    if (!open) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return }
      if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(c + 1, allItems.length - 1)) }
      if (e.key === 'ArrowUp')   { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)) }
      if (e.key === 'Enter' && allItems[cursor]) execute(allItems[cursor])
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [open, cursor, allItems, execute, onClose])

  // Scroll cursor into view
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-idx="${cursor}"]`) as HTMLElement
    el?.scrollIntoView({ block: 'nearest' })
  }, [cursor])

  if (!open) return null

  // Group items
  const groups = allItems.reduce<Record<string, CommandItem[]>>((acc, item) => {
    if (!acc[item.group]) acc[item.group] = []
    acc[item.group].push(item)
    return acc
  }, {})

  let globalIdx = 0

  return (
    <>
      {/* Backdrop */}
      <div
        style={{
          position: 'fixed', inset: 0,
          background: 'var(--scrim-backdrop)',
          zIndex: 200,
          backdropFilter: 'blur(6px)',
          WebkitBackdropFilter: 'blur(6px)',
        }}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Centered Panel Container */}
      <div
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 201,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'flex-start',
          paddingTop: '12vh',
          paddingInline: '1rem',
          pointerEvents: 'none',
        }}
      >
        <div
          role="dialog"
          aria-label="Command palette"
          aria-modal="true"
          style={{
            width: 'min(38rem, 100%)',
            background: 'var(--surface-overlay)',
            border: '1px solid var(--border-elevated)',
            borderRadius: '0.875rem',
            boxShadow: 'var(--shadow-xl)',
            overflow: 'hidden',
            pointerEvents: 'auto',
            animation: 'slideInUp 0.18s var(--ease-spring) both',
          }}
        >
        {/* Search input */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.625rem',
          padding: '0.75rem 1rem',
          borderBottom: '1px solid var(--border-subtle)',
        }}>
          <Search size={16} strokeWidth={1.75} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setCursor(0) }}
            placeholder="Search or jump to anything…"
            style={{
              flex: 1,
              background: 'none',
              border: 'none',
              outline: 'none',
              fontSize: '0.9375rem',
              color: 'var(--text-primary)',
            }}
            aria-label="Search"
          />
          <kbd style={{
            padding: '0.125rem 0.375rem',
            borderRadius: '0.25rem',
            background: 'var(--surface-hover)',
            border: '1px solid var(--border-zone)',
            fontSize: '0.625rem',
            fontWeight: 600,
            color: 'var(--text-tertiary)',
            fontFamily: 'inherit',
          }}>ESC</kbd>
        </div>

        {/* Results list */}
        <div
          ref={listRef}
          style={{ maxHeight: '22rem', overflowY: 'auto', padding: '0.375rem' }}
          role="listbox"
        >
          {allItems.length === 0 && (
            <div style={{
              padding: '2rem 1rem',
              textAlign: 'center',
              fontSize: '0.8125rem',
              color: 'var(--text-tertiary)',
            }}>
              No results for "{query}"
            </div>
          )}

          {Object.entries(groups).map(([group, items]) => (
            <div key={group}>
              <div style={{
                padding: '0.375rem 0.625rem 0.1875rem',
                fontSize: '0.625rem',
                fontWeight: 600,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                color: 'var(--text-disabled)',
                display: 'flex',
                alignItems: 'center',
                gap: '0.375rem',
              }}>
                {group === 'Recent' && <Clock size={9} strokeWidth={2} />}
                {group}
              </div>

              {items.map((item) => {
                const idx = globalIdx++
                const isActive = idx === cursor
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    data-idx={idx}
                    role="option"
                    aria-selected={isActive}
                    onClick={() => execute(item)}
                    onMouseEnter={() => setCursor(idx)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.625rem',
                      width: '100%',
                      padding: '0.5rem 0.625rem',
                      borderRadius: '0.4375rem',
                      border: 'none',
                      cursor: 'pointer',
                      background: isActive ? 'var(--surface-hover)' : 'transparent',
                      transition: 'background 0.1s',
                      textAlign: 'left',
                    }}
                  >
                    <div style={{
                      width: '1.625rem',
                      height: '1.625rem',
                      borderRadius: '0.375rem',
                      background: isActive ? 'var(--surface-active)' : 'var(--surface-1)',
                      border: '1px solid var(--border-subtle)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      transition: 'background 0.1s',
                    }}>
                      <Icon size={12} strokeWidth={1.75} style={{ color: isActive ? 'var(--accent-brand)' : 'var(--text-secondary)' }} />
                    </div>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '0.8125rem', fontWeight: 450, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.label}
                      </div>
                      {item.description && (
                        <div style={{ fontSize: '0.6875rem', color: 'var(--text-tertiary)', marginTop: '0.0625rem' }}>
                          {item.description}
                        </div>
                      )}
                    </div>

                    {isActive && (
                      <ArrowRight size={12} strokeWidth={2} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        {/* Footer hint */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '1rem',
          padding: '0.5rem 1rem',
          borderTop: '1px solid var(--border-subtle)',
          fontSize: '0.6875rem',
          color: 'var(--text-disabled)',
        }}>
          {[['↑↓', 'navigate'], ['↵', 'open'], ['esc', 'close']].map(([key, label]) => (
            <span key={label} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <kbd style={{
                padding: '0.0625rem 0.3125rem',
                borderRadius: '0.25rem',
                background: 'var(--surface-hover)',
                border: '1px solid var(--border-zone)',
                fontSize: '0.625rem',
                fontWeight: 600,
                color: 'var(--text-tertiary)',
                fontFamily: 'inherit',
              }}>{key}</kbd>
              {label}
            </span>
          ))}
        </div>
        </div>
      </div>
    </>
  )
}
