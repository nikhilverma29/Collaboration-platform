import { useEffect, useMemo, useState } from 'react'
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
import { getAvatarColor, getInitials } from '@/lib/avatar'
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

function getLastUsedStorageKey(userId?: string): string {
  return `syncra_last_workspace_id:${userId ?? 'anon'}`
}

function readLastUsedWorkspaceId(userId?: string): string | null {
  try {
    return localStorage.getItem(getLastUsedStorageKey(userId))
  } catch {
    return null
  }
}

function saveLastUsedWorkspaceId(userId: string | undefined, workspaceId: string) {
  try {
    localStorage.setItem(getLastUsedStorageKey(userId), workspaceId)
  } catch {
    // ignore storage errors
  }
}

// ---------------------------------------------------------------------------
// Role icons + labels
// ---------------------------------------------------------------------------

const ROLE_META: Record<WorkspaceRole, { label: string; icon: React.ElementType; tone: string }> = {
  OWNER:    { label: 'Owner',   icon: Crown,     tone: 'owner' },
  ADMIN:    { label: 'Admin',   icon: Shield,    tone: 'admin' },
  MANAGER:  { label: 'Manager', icon: Briefcase, tone: 'manager' },
  EMPLOYEE: { label: 'Member',  icon: User,      tone: 'employee' },
}

// ---------------------------------------------------------------------------
// WorkspaceRow — compact single-band row (~72px)
// ---------------------------------------------------------------------------

interface WorkspaceRowProps {
  membership: WorkspaceMembership
  isLastUsed: boolean
  onSelect: (workspace: Workspace) => void
  loading: boolean
}

function WorkspaceRow({ membership, isLastUsed, onSelect, loading }: WorkspaceRowProps) {
  const { workspace, role } = membership
  const meta = ROLE_META[role] ?? ROLE_META.EMPLOYEE
  const RoleIcon = meta.icon
  const initial = getInitials(workspace.name)
  const memberCount = workspace._count?.members
  const hasMemberCount = typeof memberCount === 'number'

  return (
    <button
      type="button"
      onClick={() => onSelect(workspace)}
      disabled={loading}
      className={`ws-select-row${isLastUsed ? ' last-used' : ''}`}
    >
      <div
        className="ws-select-avatar"
        style={workspace.logoUrl ? undefined : { background: getAvatarColor(workspace.name) }}
      >
        {workspace.logoUrl ? (
          <img src={workspace.logoUrl} alt={workspace.name} className="ws-select-avatar-img" />
        ) : (
          initial
        )}
      </div>

      <div className="ws-select-row-body">
        <div className="ws-select-row-title-line">
          <span className="ws-select-row-name">{workspace.name}</span>
          <span className={`ws-select-role-badge ${meta.tone}`}>
            <RoleIcon size={10} strokeWidth={2.1} />
            {meta.label}
          </span>
          {isLastUsed && <span className="ws-select-last-pill">Last used</span>}
        </div>
        <div className="ws-select-row-meta">
          <span className="ws-select-row-slug">syncra.app/{workspace.slug}</span>
          {hasMemberCount && (
            <>
              <span className="ws-select-meta-sep" aria-hidden="true">·</span>
              <span className="ws-select-row-members">{memberCount} {memberCount === 1 ? 'member' : 'members'}</span>
            </>
          )}
        </div>
      </div>

      <div className="ws-select-row-action">
        {loading ? (
          <Loader2 size={15} className="animate-spin" />
        ) : (
          <>
            {isLastUsed && <span className="ws-select-continue">Continue</span>}
            <ArrowRight size={16} strokeWidth={1.85} className="ws-select-row-arrow" />
          </>
        )}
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

  const [lastUsedWorkspaceId, setLastUsedWorkspaceId] = useState<string | null>(() =>
    readLastUsedWorkspaceId(user?.id)
  )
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

  useEffect(() => {
    setLastUsedWorkspaceId(readLastUsedWorkspaceId(user?.id))
  }, [user?.id])

  // Always refresh memberships so member counts and roles stay accurate.
  // Preloaded memberships immediately mark the view ready so skeletons never get stuck.
  useEffect(() => {
    if (useAuthStore.getState().memberships.length > 0) {
      setHasFetched(true)
    }

    let cancelled = false

    async function fetchMemberships() {
      try {
        const res = await api.get<ApiSuccess<WorkspaceMembership[]>>('/workspaces')
        if (!cancelled) {
          setMemberships(res.data.data)
          setFetchError(null)
          setHasFetched(true)
        }
      } catch {
        if (!cancelled) {
          if (useAuthStore.getState().memberships.length === 0) {
            setFetchError('Could not load your workspaces. Please refresh.')
          }
          setHasFetched(true)
        }
      }
    }

    fetchMemberships()
    return () => { cancelled = true }
  }, [setMemberships])

  const sortedMemberships = useMemo(() => {
    if (!lastUsedWorkspaceId) return memberships
    const lastIdx = memberships.findIndex((m) => m.workspace.id === lastUsedWorkspaceId)
    if (lastIdx <= 0) return memberships
    const copy = [...memberships]
    const [last] = copy.splice(lastIdx, 1)
    copy.unshift(last)
    return copy
  }, [memberships, lastUsedWorkspaceId])

  async function handleSelect(workspace: Workspace, explicitMembership?: WorkspaceMembership) {
    setLoadingWorkspace(workspace.id)
    try {
      await api.post(`/workspaces/${workspace.id}/switch`)
      saveLastUsedWorkspaceId(user?.id, workspace.id)
      setLastUsedWorkspaceId(workspace.id)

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

  // Only show skeletons when we have nothing loaded yet and are still waiting
  const isLoading = !hasFetched && !fetchError && memberships.length === 0
  const hasWorkspaces = memberships.length > 0

  return (
    <div className="ws-select-shell">
      {/* Shared top chrome matching /login */}
      <header className="ws-select-topbar">
        <div className="auth-brand">
          <div className="auth-brand-mark" aria-hidden="true">S</div>
          <span className="auth-brand-wordmark">Syncra</span>
        </div>
        <ThemeSelector />
      </header>

      <main className="ws-select-main">
        <div className="ws-select-card">
          {/* Card Header + account/sign-out */}
          <div className="ws-select-header">
            <h1 className="ws-select-title">Choose a workspace</h1>
            <div className="ws-select-account-row">
              <span className="ws-select-signed-in">
                Signed in as{' '}
                <strong className="ws-select-email">{user?.email}</strong>
              </span>
              <span className="ws-select-meta-sep" aria-hidden="true">·</span>
              <button
                type="button"
                className="ws-select-signout-btn"
                onClick={handleLogout}
              >
                <LogOut size={12} strokeWidth={2} style={{ flexShrink: 0 }} />
                <span>Not you? Sign out</span>
              </button>
            </div>
          </div>

          {/* Fetch Error */}
          {fetchError && (
            <div className="ws-select-error-banner">
              <AlertCircle size={14} style={{ flexShrink: 0 }} />
              <span>{fetchError}</span>
            </div>
          )}

          {/* Loading skeletons — strictly only when 0 rows loaded */}
          {isLoading && (
            <div className="ws-select-list">
              {[1, 2].map((n) => (
                <div
                  key={n}
                  className="skeleton"
                  style={{ height: '4.625rem', borderRadius: '0.625rem' }}
                />
              ))}
            </div>
          )}

          {/* Workspace rows */}
          {hasWorkspaces && (
            <div className="ws-select-list">
              {sortedMemberships.map((m) => (
                <WorkspaceRow
                  key={m.workspace.id}
                  membership={m}
                  isLastUsed={m.workspace.id === lastUsedWorkspaceId}
                  onSelect={handleSelect}
                  loading={loadingWorkspace === m.workspace.id}
                />
              ))}
            </div>
          )}

          {/* New-user welcome empty state */}
          {!isLoading && !fetchError && !hasWorkspaces && !creating && !joining && (
            <div className="ws-select-empty">
              <p className="ws-select-empty-title">Welcome to Syncra</p>
              <p className="ws-select-empty-desc">
                You&apos;re not part of any workspace yet. Create your own or join a team with an invite code.
              </p>
              <div className="ws-select-empty-actions">
                <button
                  type="button"
                  className="btn btn-primary ws-select-empty-btn"
                  onClick={() => {
                    setJoining(false)
                    setInviteInput('')
                    setJoinError(null)
                    setCreating(true)
                  }}
                >
                  <Plus size={15} strokeWidth={2} style={{ flexShrink: 0 }} />
                  <span>Create your workspace</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary ws-select-empty-btn"
                  onClick={() => {
                    setCreating(false)
                    setCreateName('')
                    setCreateError(null)
                    setJoining(true)
                  }}
                >
                  <UserPlus size={15} strokeWidth={2} style={{ flexShrink: 0 }} />
                  <span>Join with invite code</span>
                </button>
              </div>
            </div>
          )}

          {/* Create or Join inline form / returning-user secondary actions */}
          {creating ? (
            <form onSubmit={handleCreate} className="ws-select-inline-form">
              <h2 className="ws-select-form-title">Create a workspace</h2>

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

              <div className="ws-select-form-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => { setCreating(false); setCreateName(''); setCreateError(null) }}
                  disabled={createLoading}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={createLoading}
                >
                  {createLoading ? <Loader2 size={14} className="animate-spin" /> : 'Create'}
                </button>
              </div>
            </form>
          ) : joining ? (
            <form onSubmit={handleJoin} className="ws-select-inline-form">
              <h2 className="ws-select-form-title">Join with invite code</h2>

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

              <div className="ws-select-form-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => { setJoining(false); setInviteInput(''); setJoinError(null) }}
                  disabled={joinLoading}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={joinLoading}
                >
                  {joinLoading ? <Loader2 size={14} className="animate-spin" /> : 'Join workspace'}
                </button>
              </div>
            </form>
          ) : hasWorkspaces ? (
            <>
              <div className="ws-select-divider" aria-hidden="true" />
              <div className="ws-select-secondary-actions">
                <button
                  type="button"
                  className="ws-select-action-btn"
                  onClick={() => {
                    setJoining(false)
                    setInviteInput('')
                    setJoinError(null)
                    setCreating(true)
                  }}
                >
                  <Plus size={15} strokeWidth={2} style={{ flexShrink: 0 }} />
                  <span>Create new workspace</span>
                </button>
                <button
                  type="button"
                  className="ws-select-action-btn"
                  onClick={() => {
                    setCreating(false)
                    setCreateName('')
                    setCreateError(null)
                    setJoining(true)
                  }}
                >
                  <UserPlus size={15} strokeWidth={2} style={{ flexShrink: 0 }} />
                  <span>Join with invite code</span>
                </button>
              </div>
            </>
          ) : null}
        </div>
      </main>
    </div>
  )
}
