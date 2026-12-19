import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Plus,
  Loader2,
  ArrowRight,
  Crown,
  Shield,
  Briefcase,
  User,
  LogOut,
  AlertCircle,
  UserPlus,
} from 'lucide-react'
import api from '@/lib/api'
import { ThemeSelector } from '@/components/theme-selector'
import { useAuthStore } from '@/stores/auth-store'
import type { ApiSuccess, Workspace, WorkspaceMembership, WorkspaceRole } from '@/types'

function extractInviteCode(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''

  const extractFromPath = (path: string) => {
    const match = path.match(/\/join\/([^/?#]+)/i)
    if (!match?.[1]) return ''
    try {
      return decodeURIComponent(match[1]).trim()
    } catch {
      return match[1].trim()
    }
  }

  if (trimmed.includes('://')) {
    try {
      const url = new URL(trimmed)
      const extracted = extractFromPath(url.pathname)
      if (extracted) return extracted
    } catch {
      // fall through
    }
  }

  if (trimmed.includes('/join/')) {
    const extracted = extractFromPath(trimmed)
    if (extracted) return extracted
  }

  return trimmed
}

// ---------------------------------------------------------------------------
// Role icons + labels
// ---------------------------------------------------------------------------

const ROLE_META: Record<WorkspaceRole, { label: string; icon: React.ElementType; color: string }> = {
  OWNER:    { label: 'Owner',   icon: Crown,    color: 'var(--accent-brand)' },
  ADMIN:    { label: 'Admin',   icon: Shield,   color: 'var(--priority-medium)' },
  MANAGER:  { label: 'Manager', icon: Briefcase,color: 'var(--success)' },
  EMPLOYEE: { label: 'Member',  icon: User,     color: 'var(--text-secondary)' },
}

// ---------------------------------------------------------------------------
// WorkspaceCard
// ---------------------------------------------------------------------------

interface WorkspaceCardProps {
  membership: WorkspaceMembership
  onSelect: (workspace: Workspace) => void
  loading: boolean
}

function WorkspaceCard({ membership, onSelect, loading }: WorkspaceCardProps) {
  const { workspace, role } = membership
  const meta = ROLE_META[role]
  const RoleIcon = meta.icon

  const initial = workspace.name[0]?.toUpperCase() ?? '?'

  return (
    <button
      onClick={() => onSelect(workspace)}
      disabled={loading}
      style={{
        background: 'var(--surface-card)',
        border: '1px solid var(--border-card)',
        borderRadius: '0.75rem',
        padding: '1.25rem',
        textAlign: 'left',
        cursor: loading ? 'wait' : 'pointer',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.875rem',
        transition: 'all var(--duration-fast) var(--ease-standard)',
        width: '100%',
        opacity: loading ? 0.6 : 1,
      }}
      onMouseEnter={(e) => {
        if (!loading) {
          const el = e.currentTarget
          el.style.borderColor = 'var(--accent-brand)'
          el.style.boxShadow = '0 0 0 3px var(--accent-ghost)'
          el.style.transform = 'translateY(-1px)'
        }
      }}
      onMouseLeave={(e) => {
        const el = e.currentTarget
        el.style.borderColor = 'var(--border-card)'
        el.style.boxShadow = 'none'
        el.style.transform = 'none'
      }}
    >
      {/* Header row */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
        {/* Workspace avatar */}
        <div
          style={{
            width: '2.5rem',
            height: '2.5rem',
            borderRadius: '0.5rem',
            background: 'var(--accent-ghost)',
            border: '1px solid var(--border-zone)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '1rem',
            fontWeight: 800,
            color: 'var(--accent-brand)',
            flexShrink: 0,
            letterSpacing: '-0.02em',
          }}
        >
          {workspace.logoUrl ? (
            <img
              src={workspace.logoUrl}
              alt={workspace.name}
              style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '0.4375rem' }}
            />
          ) : (
            initial
          )}
        </div>

        {/* Name + slug */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: '0.9375rem',
              fontWeight: 600,
              color: 'var(--text-primary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {workspace.name}
          </div>
          <div
            style={{
              fontSize: '0.75rem',
              color: 'var(--text-tertiary)',
              marginTop: '0.1875rem',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            syncra.app/{workspace.slug}
          </div>
        </div>

        {/* Arrow */}
        <ArrowRight
          size={16}
          strokeWidth={1.75}
          style={{ color: 'var(--text-disabled)', flexShrink: 0, marginTop: '0.1875rem' }}
        />
      </div>

      {/* Role badge */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.3125rem',
            padding: '0.1875rem 0.5rem',
            borderRadius: '0.25rem',
            background: `${meta.color}14`,
            border: `1px solid ${meta.color}30`,
            fontSize: '0.6875rem',
            fontWeight: 600,
            color: meta.color,
          }}
        >
          <RoleIcon size={10} strokeWidth={2} />
          {meta.label}
        </div>
      </div>
    </button>
  )
}

// ---------------------------------------------------------------------------
// WorkspaceSelectPage
// ---------------------------------------------------------------------------

export default function WorkspaceSelectPage() {
  const navigate = useNavigate()
  const { user, memberships, setMemberships, setTenant, logout } = useAuthStore()

  const [loadingWorkspace, setLoadingWorkspace] = useState<string | null>(null)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [hasFetched, setHasFetched] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createName, setCreateName] = useState('')
  const [createError, setCreateError] = useState<string | null>(null)
  const [createLoading, setCreateLoading] = useState(false)
  const [joining, setJoining] = useState(false)
  const [inviteInput, setInviteInput] = useState('')
  const [joinError, setJoinError] = useState<string | null>(null)
  const [joinLoading, setJoinLoading] = useState(false)

  // Fetch memberships on mount if not already loaded
  useEffect(() => {
    if (memberships.length > 0) return

    let cancelled = false

    async function fetchMemberships() {
      try {
        const res = await api.get<ApiSuccess<WorkspaceMembership[]>>('/workspaces')
        if (!cancelled) {
          setMemberships(res.data.data)
          setHasFetched(true)
        }
      } catch {
        if (!cancelled) {
          setFetchError('Could not load your workspaces. Please refresh.')
          setHasFetched(true)
        }
      }
    }

    fetchMemberships()
    return () => { cancelled = true }
  }, [])

  async function handleSelect(workspace: Workspace, explicitMembership?: WorkspaceMembership) {
    setLoadingWorkspace(workspace.id)
    try {
      await api.post(`/workspaces/${workspace.id}/switch`)
      // Use explicit fresh membership when called right after create/join to avoid stale state closure
      const membership =
        explicitMembership ?? memberships.find((m) => m.workspace.id === workspace.id)
      if (membership) {
        setTenant({
          workspaceId: workspace.id,
          role: membership.role,
          workspace: membership.workspace,
        })
      } else {
        const wsRes = await api.get<ApiSuccess<WorkspaceMembership[]>>('/workspaces')
        setMemberships(wsRes.data.data)
        const fresh = wsRes.data.data.find((m) => m.workspace.id === workspace.id)
        if (fresh) {
          setTenant({
            workspaceId: workspace.id,
            role: fresh.role,
            workspace: fresh.workspace,
          })
        }
      }
      navigate('/workspace/dashboard', { replace: true })
    } catch {
      setLoadingWorkspace(null)
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!createName.trim()) {
      setCreateError('Workspace name is required')
      return
    }

    setCreateLoading(true)
    setCreateError(null)

    try {
      const res = await api.post<ApiSuccess<Workspace>>('/workspaces', {
        name: createName.trim(),
        slug: createName.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''),
      })
      // Refresh memberships and pass fresh membership explicitly
      const wsRes = await api.get<ApiSuccess<WorkspaceMembership[]>>('/workspaces')
      setMemberships(wsRes.data.data)
      const createdMembership = wsRes.data.data.find((m) => m.workspace.id === res.data.data.id)
      await handleSelect(createdMembership?.workspace ?? res.data.data, createdMembership)
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ??
        err?.response?.data?.error ??
        'Failed to create workspace'
      setCreateError(typeof msg === 'string' ? msg : 'Failed to create workspace')
    } finally {
      setCreateLoading(false)
    }
  }

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault()
    const inviteCode = extractInviteCode(inviteInput)
    if (!inviteCode) {
      setJoinError('Invite code or link is required')
      return
    }

    setJoinLoading(true)
    setJoinError(null)

    try {
      const res = await api.post<ApiSuccess<{ workspace: Workspace }>>('/workspaces/join', {
        inviteCode,
      })
      const wsRes = await api.get<ApiSuccess<WorkspaceMembership[]>>('/workspaces')
      setMemberships(wsRes.data.data)
      const joinedWs = res.data.data?.workspace
      const matched =
        wsRes.data.data.find((m) => m.workspace.id === joinedWs?.id) ??
        wsRes.data.data.find((m) => m.workspace.inviteCode === inviteCode)
      if (!matched) {
        setJoinError('Joined workspace could not be loaded. Try selecting it below.')
        return
      }
      await handleSelect(matched.workspace, matched)
    } catch (err: any) {
      const rawMsg =
        err?.response?.data?.error?.message ??
        err?.response?.data?.error ??
        'Failed to join workspace'
      const msg = typeof rawMsg === 'string' ? rawMsg : 'Failed to join workspace'

      if (msg.toLowerCase().includes('already a member')) {
        try {
          const wsRes = await api.get<ApiSuccess<WorkspaceMembership[]>>('/workspaces')
          setMemberships(wsRes.data.data)
          const matched = wsRes.data.data.find((m) => m.workspace.inviteCode === inviteCode)
          if (matched) {
            await handleSelect(matched.workspace, matched)
            return
          }
        } catch {
          // Fall through to showing error message
        }
      }

      setJoinError(msg)
    } finally {
      setJoinLoading(false)
    }
  }

  async function handleLogout() {
    try { await api.post('/auth/logout') } catch { /* ignore */ }
    logout()
    navigate('/login', { replace: true })
  }

  // Loading = fetch hasn't completed yet (distinct from having 0 results)
  const isLoading = !hasFetched && !fetchError

  return (
    <div
      style={{
        minHeight: '100dvh',
        background: 'var(--background)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1.5rem',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Background glow */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: '-20%',
          left: '50%',
          transform: 'translateX(-50%)',
          width: '50rem',
          height: '35rem',
          background: 'radial-gradient(ellipse at center, var(--accent-ghost) 0%, transparent 65%)',
          pointerEvents: 'none',
          zIndex: 0,
        }}
      />

      {/* Content */}
      <div
        className="animate-fade-in"
        style={{
          position: 'relative',
          zIndex: 1,
          width: '100%',
          maxWidth: '28rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '1.5rem',
        }}
      >
        {/* Header */}
        <div style={{ textAlign: 'center' }}>
          <div
            style={{
              width: '2.5rem',
              height: '2.5rem',
              borderRadius: '0.625rem',
              background: 'var(--accent-brand)',
              color: 'var(--accent-foreground)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: '1.1rem',
              letterSpacing: '-0.03em',
              margin: '0 auto 1rem',
            }}
          >
            S
          </div>
          <h1
            style={{
              fontSize: '1.25rem',
              fontWeight: 700,
              color: 'var(--text-primary)',
              letterSpacing: '-0.015em',
            }}
          >
            Choose a workspace
          </h1>
          <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', marginTop: '0.3125rem' }}>
            Signed in as{' '}
            <strong style={{ color: 'var(--text-primary)' }}>{user?.email}</strong>
          </p>
        </div>

        {/* Error */}
        {fetchError && (
          <div
            style={{
              padding: '0.75rem',
              borderRadius: '0.5rem',
              background: 'var(--error-subtle)',
              border: '1px solid var(--error)',
              fontSize: '0.8125rem',
              color: 'var(--error)',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
            }}
          >
            <AlertCircle size={14} />
            {fetchError}
          </div>
        )}

        {/* Loading skeleton */}
        {isLoading && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {[1, 2].map((n) => (
              <div
                key={n}
                className="skeleton"
                style={{ height: '6rem', borderRadius: '0.75rem' }}
              />
            ))}
          </div>
        )}

        {/* Workspace list */}
        {memberships.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.625rem' }}>
            {memberships.map((m) => (
              <WorkspaceCard
                key={m.workspace.id}
                membership={m}
                onSelect={handleSelect}
                loading={loadingWorkspace === m.workspace.id}
              />
            ))}
          </div>
        )}

        {/* No workspaces */}
        {!isLoading && !fetchError && memberships.length === 0 && !creating && !joining && (
          <div
            style={{
              textAlign: 'center',
              padding: '2rem 1rem',
              color: 'var(--text-secondary)',
              fontSize: '0.875rem',
            }}
          >
            You're not part of any workspace yet.
          </div>
        )}

        {/* Create or Join workspace */}
        {creating ? (
          <form
            onSubmit={handleCreate}
            style={{
              background: 'var(--surface-card)',
              border: '1px solid var(--border-card)',
              borderRadius: '0.75rem',
              padding: '1.25rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.875rem',
            }}
          >
            <h2 style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              Create a workspace
            </h2>

            <div className="form-field">
              <label className="form-label" htmlFor="ws-name">Workspace name</label>
              <input
                id="ws-name"
                type="text"
                className={`form-input${createError ? ' error' : ''}`}
                placeholder="e.g. Acme Inc"
                value={createName}
                onChange={(e) => {
                  setCreateName(e.target.value)
                  setCreateError(null)
                }}
                disabled={createLoading}
                autoFocus
              />
              {createError && (
                <span className="form-error">
                  <AlertCircle size={11} />
                  {createError}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => { setCreating(false); setCreateName(''); setCreateError(null) }}
                disabled={createLoading}
                style={{ flex: 1 }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={createLoading}
                style={{ flex: 1 }}
              >
                {createLoading ? <Loader2 size={14} className="animate-spin" /> : 'Create'}
              </button>
            </div>
          </form>
        ) : joining ? (
          <form
            onSubmit={handleJoin}
            style={{
              background: 'var(--surface-card)',
              border: '1px solid var(--border-card)',
              borderRadius: '0.75rem',
              padding: '1.25rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.875rem',
            }}
          >
            <h2 style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              Join with invite code
            </h2>

            <div className="form-field">
              <label className="form-label" htmlFor="ws-invite">Invite code or link</label>
              <input
                id="ws-invite"
                type="text"
                className={`form-input${joinError ? ' error' : ''}`}
                placeholder="Paste invite code or /join/... link"
                value={inviteInput}
                onChange={(e) => {
                  setInviteInput(e.target.value)
                  setJoinError(null)
                }}
                disabled={joinLoading}
                autoFocus
              />
              {joinError && (
                <span className="form-error">
                  <AlertCircle size={11} />
                  {joinError}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => { setJoining(false); setInviteInput(''); setJoinError(null) }}
                disabled={joinLoading}
                style={{ flex: 1 }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={joinLoading}
                style={{ flex: 1 }}
              >
                {joinLoading ? <Loader2 size={14} className="animate-spin" /> : 'Join workspace'}
              </button>
            </div>
          </form>
        ) : (
          <div style={{ display: 'flex', gap: '0.625rem', flexWrap: 'wrap' }}>
            <button
              className="btn btn-secondary"
              onClick={() => {
                setJoining(false)
                setInviteInput('')
                setJoinError(null)
                setCreating(true)
              }}
              style={{ flex: '1 1 11rem', gap: '0.5rem' }}
            >
              <Plus size={15} strokeWidth={2} />
              Create new workspace
            </button>
            <button
              className="btn btn-secondary"
              onClick={() => {
                setCreating(false)
                setCreateName('')
                setCreateError(null)
                setJoining(true)
              }}
              style={{ flex: '1 1 11rem', gap: '0.5rem' }}
            >
              <UserPlus size={15} strokeWidth={2} />
              Join with invite code
            </button>
          </div>
        )}

        {/* Logout */}
        <button
          onClick={handleLogout}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.375rem',
            fontSize: '0.75rem',
            color: 'var(--text-tertiary)',
            cursor: 'pointer',
            background: 'none',
            border: 'none',
            padding: '0.25rem',
            transition: 'color var(--duration-fast) var(--ease-standard)',
            margin: '0 auto',
          }}
          onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--error)')}
          onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--text-tertiary)')}
        >
          <LogOut size={12} />
          Sign out
        </button>

        {/* Theme selector */}
        <div style={{ marginTop: '1.25rem', display: 'flex', justifyContent: 'center' }}>
          <ThemeSelector />
        </div>
      </div>
    </div>
  )
}
