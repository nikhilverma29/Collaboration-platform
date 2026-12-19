import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  User, Building2, Users, ChevronDown, Check,
  Loader2, AlertCircle, Copy, CheckCheck, Trash2,
  ShieldCheck, Crown, Briefcase, Eye, EyeOff, X, Link2, RotateCcw, Lock, LogOut,
} from 'lucide-react'
import api from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { userApi, workspaceSettingsApi } from '@/lib/settings-api'
import type { WorkspaceMember } from '@/lib/settings-api'
import { getAvatarColor, getInitials } from '@/lib/avatar'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type SettingsSection = 'profile' | 'workspace' | 'members'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  EMPLOYEE: 'Member',
}

const ROLE_RANK: Record<string, number> = {
  EMPLOYEE: 1,
  MANAGER: 2,
  ADMIN: 3,
  OWNER: 4,
}

function RoleIcon({ role }: { role: string }) {
  if (role === 'OWNER') return <Crown size={11} strokeWidth={2} />
  if (role === 'ADMIN') return <ShieldCheck size={11} strokeWidth={2} />
  if (role === 'MANAGER') return <Briefcase size={11} strokeWidth={2} />
  return <User size={11} strokeWidth={2} />
}

function RoleBadge({ role }: { role: string }) {
  const tone =
    role === 'OWNER'
      ? 'owner'
      : role === 'ADMIN'
        ? 'admin'
        : role === 'MANAGER'
          ? 'manager'
          : 'employee'
  const label = ROLE_LABELS[role] ?? (role.charAt(0) + role.slice(1).toLowerCase())
  return (
    <span className={`settings-role-badge ${tone}`}>
      <RoleIcon role={role} />
      {label}
    </span>
  )
}

function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%',
      border: '1.5px solid rgba(255, 255, 255, 0.16)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: Math.max(11, Math.round(size * 0.38)), fontWeight: 700, color: '#fff',
      background: getAvatarColor(name),
      flexShrink: 0, letterSpacing: '-0.01em', lineHeight: 1,
    }}>
      {getInitials(name)}
    </div>
  )
}

function StatusBanner({ type, message }: { type: 'success' | 'error'; message: string }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '0.5rem',
      padding: '0.5rem 0.75rem', borderRadius: '0.5rem', marginBottom: '0.5rem',
      background: type === 'success' ? 'var(--success-subtle)' : 'var(--error-subtle)',
      border: `1px solid ${type === 'success' ? 'var(--success)' : 'var(--error)'}30`,
      fontSize: '13px', color: type === 'success' ? 'var(--success)' : 'var(--error)',
    }}>
      {type === 'success' ? <Check size={13} strokeWidth={2.5} /> : <AlertCircle size={13} strokeWidth={2} />}
      {message}
    </div>
  )
}

function SettingsPasswordInput({
  id,
  value,
  onChange,
  placeholder,
  autoComplete,
  onKeyDown,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  placeholder: string
  autoComplete?: string
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void
}) {
  const [visible, setVisible] = useState(false)

  return (
    <div className="settings-input-wrap">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        className="settings-input"
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        autoComplete={autoComplete}
        style={{ paddingRight: '2.75rem' }}
      />
      <button
        type="button"
        className="settings-pwd-toggle"
        onClick={() => setVisible(v => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? <EyeOff size={16} strokeWidth={1.85} /> : <Eye size={16} strokeWidth={1.85} />}
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Section: Profile
// ---------------------------------------------------------------------------

function ProfileSection() {
  const navigate = useNavigate()
  const { user, setUser, logout } = useAuthStore()
  const [displayName, setDisplayName] = useState(user?.displayName ?? '')
  const [saving,  setSaving]  = useState(false)
  const [status,  setStatus]  = useState<{ type: 'success'|'error'; msg: string } | null>(null)

  // Password change
  const [currPwd,  setCurrPwd]  = useState('')
  const [newPwd,   setNewPwd]   = useState('')
  const [confPwd,  setConfPwd]  = useState('')
  const [pwdSaving, setPwdSaving] = useState(false)
  const [pwdStatus, setPwdStatus] = useState<{ type: 'success'|'error'; msg: string } | null>(null)

  const trimmedName = displayName.trim()
  const isNameDirty = trimmedName.length > 0 && trimmedName !== (user?.displayName ?? '').trim()
  const isPwdReady = Boolean(currPwd && newPwd && confPwd)

  const saveProfile = async () => {
    if (!isNameDirty) return
    setSaving(true); setStatus(null)
    try {
      const updated = await userApi.updateProfile({ displayName: trimmedName })
      setUser(updated)
      setStatus({ type: 'success', msg: 'Profile updated successfully' })
    } catch (e: any) {
      setStatus({ type: 'error', msg: e?.response?.data?.error ?? 'Failed to update profile' })
    } finally { setSaving(false) }
  }

  const changePassword = async () => {
    if (!isPwdReady) { setPwdStatus({ type: 'error', msg: 'All fields are required' }); return }
    if (newPwd !== confPwd) { setPwdStatus({ type: 'error', msg: 'New passwords do not match' }); return }
    if (newPwd.length < 8)  { setPwdStatus({ type: 'error', msg: 'Password must be at least 8 characters' }); return }
    setPwdSaving(true); setPwdStatus(null)
    try {
      await userApi.changePassword({ currentPassword: currPwd, newPassword: newPwd })
      setPwdStatus({ type: 'success', msg: 'Password changed successfully' })
      setCurrPwd(''); setNewPwd(''); setConfPwd('')
    } catch (e: any) {
      setPwdStatus({ type: 'error', msg: e?.response?.data?.error ?? 'Failed to change password' })
    } finally { setPwdSaving(false) }
  }

  const handleLogout = async () => {
    try { await api.post('/auth/logout') } catch { /* ignore */ }
    logout()
    navigate('/login', { replace: true })
  }

  return (
    <div>
      {/* Account */}
      <section className="settings-section">
        <div className="settings-section-head">
          <h2 className="settings-section-heading">Account</h2>
        </div>
        {status && <StatusBanner type={status.type} message={status.msg} />}

        <div className="settings-row">
          <div className="settings-row-meta">
            <span className="settings-row-label">Avatar</span>
            <span className="settings-row-desc">Generated from your display name</span>
          </div>
          <div className="settings-row-control end">
            <Avatar name={displayName || user?.displayName || '?'} size={40} />
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-meta">
            <label className="settings-row-label" htmlFor="profile-display-name">Display name</label>
            <span className="settings-row-desc">Shown across chat, tasks, and mentions</span>
          </div>
          <div className="settings-row-control">
            <input
              id="profile-display-name"
              className="settings-input"
              value={displayName}
              onChange={e => setDisplayName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && isNameDirty && saveProfile()}
              placeholder="Your display name"
            />
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-meta">
            <label className="settings-row-label" htmlFor="profile-email">Email address</label>
            <span className="settings-row-desc">Cannot be changed from here</span>
          </div>
          <div className="settings-row-control">
            <div className="settings-input-wrap">
              <input
                id="profile-email"
                className="settings-input"
                value={user?.email ?? ''}
                disabled
                style={{ paddingRight: '2.25rem' }}
              />
              <Lock size={13} strokeWidth={1.85} className="settings-input-lock" aria-hidden="true" />
            </div>
          </div>
        </div>

        <div className="settings-section-actions">
          <button type="button" className="settings-btn primary" onClick={saveProfile} disabled={saving || !isNameDirty}>
            {saving ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Check size={13} strokeWidth={2.5} />}
            Save Changes
          </button>
        </div>
      </section>

      {/* Password */}
      <section className="settings-section">
        <div className="settings-section-head">
          <h2 className="settings-section-heading">Password</h2>
          <p className="settings-section-sub">Use a strong password with at least 8 characters.</p>
        </div>
        {pwdStatus && <StatusBanner type={pwdStatus.type} message={pwdStatus.msg} />}

        <div className="settings-row">
          <div className="settings-row-meta">
            <label className="settings-row-label" htmlFor="settings-curr-pwd">Current password</label>
            <span className="settings-row-desc">Verify your identity before changing</span>
          </div>
          <div className="settings-row-control">
            <SettingsPasswordInput
              id="settings-curr-pwd"
              value={currPwd}
              onChange={setCurrPwd}
              placeholder="Enter current password"
              autoComplete="current-password"
            />
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-meta">
            <label className="settings-row-label" htmlFor="settings-new-pwd">New password</label>
            <span className="settings-row-desc">At least 8 characters</span>
          </div>
          <div className="settings-row-control">
            <SettingsPasswordInput
              id="settings-new-pwd"
              value={newPwd}
              onChange={setNewPwd}
              placeholder="At least 8 characters"
              autoComplete="new-password"
            />
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-meta">
            <label className="settings-row-label" htmlFor="settings-conf-pwd">Confirm password</label>
            <span className="settings-row-desc">Re-enter your new password</span>
          </div>
          <div className="settings-row-control">
            <SettingsPasswordInput
              id="settings-conf-pwd"
              value={confPwd}
              onChange={setConfPwd}
              placeholder="Repeat new password"
              autoComplete="new-password"
              onKeyDown={e => e.key === 'Enter' && isPwdReady && changePassword()}
            />
          </div>
        </div>

        <div className="settings-section-actions">
          <button type="button" className="settings-btn primary" onClick={changePassword} disabled={pwdSaving || !isPwdReady}>
            {pwdSaving ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Check size={13} strokeWidth={2.5} />}
            Update Password
          </button>
        </div>
      </section>

      {/* Session */}
      <section className="settings-section">
        <div className="settings-session-row">
          <span style={{ fontSize: '13.5px', color: 'var(--text-secondary)' }}>
            Signed in as <strong style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{user?.email}</strong>
          </span>
          <button type="button" className="settings-btn secondary" onClick={handleLogout}>
            <LogOut size={13} strokeWidth={1.85} />
            Sign out
          </button>
        </div>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Section: Workspace
// ---------------------------------------------------------------------------

function InviteShareCard() {
  const { tenant, setTenant, memberships, setMemberships } = useAuthStore()
  const actorRole = tenant?.role ?? 'EMPLOYEE'
  const canInvite = actorRole === 'OWNER' || actorRole === 'ADMIN' || actorRole === 'MANAGER'
  const canRegenerate = actorRole === 'OWNER' || actorRole === 'ADMIN'

  const inviteCode = tenant?.workspace?.inviteCode ?? ''
  const inviteLink = inviteCode && typeof window !== 'undefined'
    ? `${window.location.origin}/join/${inviteCode}`
    : ''
  const [copiedLink, setCopiedLink] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  const [confirmRegenerate, setConfirmRegenerate] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [regenStatus, setRegenStatus] = useState<{ type: 'success' | 'error'; msg: string } | null>(null)

  if (!canInvite) return null

  const copyInviteLink = () => {
    if (!inviteLink) return
    navigator.clipboard.writeText(inviteLink)
    setCopiedLink(true)
    setTimeout(() => setCopiedLink(false), 2000)
  }

  const copyInviteCode = () => {
    if (!inviteCode) return
    navigator.clipboard.writeText(inviteCode)
    setCopiedCode(true)
    setTimeout(() => setCopiedCode(false), 2000)
  }

  const handleRegenerate = async () => {
    if (!tenant?.workspaceId) return
    setRegenerating(true)
    setRegenStatus(null)
    try {
      const { inviteCode: nextCode } = await workspaceSettingsApi.regenerateInviteCode(tenant.workspaceId)
      setTenant({
        ...tenant,
        workspace: { ...tenant.workspace, inviteCode: nextCode },
      })
      setMemberships(
        memberships.map((m) =>
          m.workspace.id === tenant.workspaceId
            ? { ...m, workspace: { ...m.workspace, inviteCode: nextCode } }
            : m
        )
      )
      setConfirmRegenerate(false)
      setRegenStatus({ type: 'success', msg: 'Invite link regenerated. Previous links are now invalid.' })
    } catch (e: any) {
      setRegenStatus({ type: 'error', msg: e?.response?.data?.error ?? 'Failed to regenerate invite link' })
    } finally {
      setRegenerating(false)
    }
  }

  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <h2 className="settings-section-heading">Invite teammates</h2>
        <p className="settings-section-sub">Share a link or code to add members to this workspace.</p>
      </div>
      {regenStatus && <StatusBanner type={regenStatus.type} message={regenStatus.msg} />}

      <div className="settings-row wide-control">
        <div className="settings-row-meta">
          <span className="settings-row-label">Invite link</span>
          <span className="settings-row-desc">Anyone with this link joins as a Member</span>
        </div>
        <div className="settings-row-control">
          <div className="settings-copy-row">
            <div className="settings-invite-value" title={inviteLink || undefined}>
              {inviteLink || '—'}
            </div>
            <button
              type="button"
              className="settings-btn primary settings-invite-btn"
              onClick={copyInviteLink}
              disabled={!inviteLink}
            >
              {copiedLink ? <CheckCheck size={13} strokeWidth={2.5} /> : <Link2 size={13} strokeWidth={1.75} />}
              {copiedLink ? 'Copied!' : 'Copy Link'}
            </button>
          </div>
        </div>
      </div>

      <div className="settings-row wide-control">
        <div className="settings-row-meta">
          <span className="settings-row-label">Invite code</span>
          <span className="settings-row-desc">Share this code on the workspace chooser</span>
        </div>
        <div className="settings-row-control">
          <div className="settings-copy-row">
            <div className="settings-invite-value code">
              {inviteCode || '—'}
            </div>
            <button
              type="button"
              className="settings-btn secondary settings-invite-btn"
              onClick={copyInviteCode}
              disabled={!inviteCode}
            >
              {copiedCode ? <CheckCheck size={13} strokeWidth={2.5} style={{ color: 'var(--success)' }} /> : <Copy size={13} strokeWidth={1.75} />}
              {copiedCode ? 'Copied!' : 'Copy Code'}
            </button>
          </div>
        </div>
      </div>

      {canRegenerate && (
        <>
          <div className="settings-row wide-control">
            <div className="settings-row-meta">
              <span className="settings-row-label">Reset invite link</span>
              <span className="settings-row-desc">Links stay active until regenerated</span>
            </div>
            <div className="settings-row-control end">
              {!confirmRegenerate && (
                <button
                  type="button"
                  className="settings-btn danger-outline"
                  onClick={() => {
                    setRegenStatus(null)
                    setConfirmRegenerate(true)
                  }}
                >
                  <RotateCcw size={13} strokeWidth={1.75} />
                  Regenerate Link &amp; Code
                </button>
              )}
            </div>
          </div>

          {confirmRegenerate && (
            <div className="settings-regen-confirm">
              <span style={{ fontSize: '12.5px', color: 'var(--text-primary)', lineHeight: 1.45, flex: '1 1 16rem' }}>
                This immediately invalidates the current invite link and code. Anyone who hasn&apos;t joined yet will need the new one.
              </span>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexShrink: 0 }}>
                <button
                  type="button"
                  className="settings-btn secondary"
                  onClick={() => setConfirmRegenerate(false)}
                  disabled={regenerating}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="settings-btn danger"
                  onClick={handleRegenerate}
                  disabled={regenerating}
                >
                  {regenerating
                    ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} />
                    : <RotateCcw size={13} strokeWidth={2} />}
                  {regenerating ? 'Regenerating…' : 'Confirm Regenerate'}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function WorkspaceSection() {
  const { tenant, setTenant } = useAuthStore()
  const workspace = tenant?.workspace
  const actorRole = tenant?.role ?? 'EMPLOYEE'
  const canEditWorkspace = actorRole === 'OWNER' || actorRole === 'ADMIN'

  const [name,       setName]       = useState(workspace?.name ?? '')
  const [saving,     setSaving]     = useState(false)
  const [status,     setStatus]     = useState<{ type: 'success'|'error'; msg: string } | null>(null)
  const [copiedSlug, setCopiedSlug] = useState(false)
  const [copiedId,   setCopiedId]   = useState(false)

  useEffect(() => {
    setName(workspace?.name ?? '')
  }, [workspace?.name])

  const trimmedName = name.trim()
  const isNameDirty = trimmedName.length > 0 && trimmedName !== (workspace?.name ?? '').trim()

  const save = async () => {
    if (!canEditWorkspace || !isNameDirty || !workspace) return
    setSaving(true); setStatus(null)
    try {
      await workspaceSettingsApi.update(workspace.id, { name: trimmedName })
      if (tenant) {
        setTenant({ ...tenant, workspace: { ...workspace, name: trimmedName } })
      }
      setStatus({ type: 'success', msg: 'Workspace name updated' })
    } catch (e: any) {
      setStatus({ type: 'error', msg: e?.response?.data?.error ?? 'Failed to update workspace' })
    } finally { setSaving(false) }
  }

  const copySlug = () => {
    if (!workspace?.slug) return
    navigator.clipboard.writeText(workspace.slug)
    setCopiedSlug(true)
    setTimeout(() => setCopiedSlug(false), 2000)
  }

  const copyWorkspaceId = () => {
    if (!workspace?.id) return
    navigator.clipboard.writeText(workspace.id)
    setCopiedId(true)
    setTimeout(() => setCopiedId(false), 2000)
  }

  return (
    <div>
      <section className="settings-section">
        <div className="settings-section-head">
          <h2 className="settings-section-heading">General</h2>
        </div>
        {status && <StatusBanner type={status.type} message={status.msg} />}

        <div className="settings-row">
          <div className="settings-row-meta">
            <label className="settings-row-label" htmlFor="ws-settings-name">Workspace name</label>
            <span className="settings-row-desc">Displayed in the topbar and sidebar</span>
          </div>
          <div className="settings-row-control">
            <input
              id="ws-settings-name"
              className="settings-input"
              value={name}
              disabled={!canEditWorkspace}
              onChange={e => setName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && canEditWorkspace && isNameDirty && save()}
              placeholder="Workspace name"
            />
          </div>
        </div>

        <div className="settings-row wide-control">
          <div className="settings-row-meta">
            <label className="settings-row-label" htmlFor="ws-settings-slug">Workspace slug</label>
            <span className="settings-row-desc">Permanent URL identifier</span>
          </div>
          <div className="settings-row-control">
            <div className="settings-copy-row">
              <input
                id="ws-settings-slug"
                className="settings-input"
                value={workspace?.slug ?? ''}
                disabled
                style={{ flex: 1, minWidth: 0, fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: '12.5px' }}
              />
              <button
                type="button"
                className="settings-btn secondary settings-copy-btn"
                onClick={copySlug}
                disabled={!workspace?.slug}
              >
                {copiedSlug ? <CheckCheck size={13} strokeWidth={2.5} style={{ color: 'var(--success)' }} /> : <Copy size={13} strokeWidth={1.75} />}
                {copiedSlug ? 'Copied!' : 'Copy'}
              </button>
            </div>
          </div>
        </div>

        <div className="settings-row wide-control">
          <div className="settings-row-meta">
            <label className="settings-row-label" htmlFor="ws-settings-id">Workspace ID</label>
            <span className="settings-row-desc">Used for API and support</span>
          </div>
          <div className="settings-row-control">
            <div className="settings-copy-row">
              <input
                id="ws-settings-id"
                className="settings-input"
                value={workspace?.id ?? ''}
                disabled
                style={{ flex: 1, minWidth: 0, fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: '12px' }}
              />
              <button
                type="button"
                className="settings-btn secondary settings-copy-btn"
                onClick={copyWorkspaceId}
                disabled={!workspace?.id}
              >
                {copiedId ? <CheckCheck size={13} strokeWidth={2.5} style={{ color: 'var(--success)' }} /> : <Copy size={13} strokeWidth={1.75} />}
                {copiedId ? 'Copied!' : 'Copy'}
              </button>
            </div>
          </div>
        </div>

        <div className="settings-section-actions">
          {canEditWorkspace ? (
            <button type="button" className="settings-btn primary" onClick={save} disabled={saving || !isNameDirty}>
              {saving ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Check size={13} strokeWidth={2.5} />}
              Save Changes
            </button>
          ) : (
            <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', margin: 0 }}>
              Only workspace Admins and the Owner can edit workspace settings.
            </p>
          )}
        </div>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Section: Members
// ---------------------------------------------------------------------------

function MembersSection() {
  const { tenant, user } = useAuthStore()
  const [members,  setMembers]  = useState<WorkspaceMember[]>([])
  const [loading,  setLoading]  = useState(true)
  const [removing, setRemoving] = useState<string | null>(null)
  const [updatingRole, setUpdatingRole] = useState<string | null>(null)
  const [error,    setError]    = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<WorkspaceMember | null>(null)

  const actorRole = tenant?.role ?? 'EMPLOYEE'
  const actorRank = ROLE_RANK[actorRole] ?? 1
  const canInvite = actorRole === 'OWNER' || actorRole === 'ADMIN' || actorRole === 'MANAGER'
  const assignableRoles = actorRole === 'OWNER'
    ? (['ADMIN', 'MANAGER', 'EMPLOYEE'] as const)
    : (['MANAGER', 'EMPLOYEE'] as const)

  useEffect(() => {
    if (!tenant?.workspaceId) return
    setLoading(true)
    workspaceSettingsApi.getMembers(tenant.workspaceId)
      .then(setMembers)
      .catch(() => setError('Failed to load members'))
      .finally(() => setLoading(false))
  }, [tenant?.workspaceId])

  const changeMemberRole = async (member: WorkspaceMember, newRole: string) => {
    if (!tenant?.workspaceId || newRole === member.role) return
    setUpdatingRole(member.id)
    setError(null)
    try {
      const updated = await workspaceSettingsApi.updateMemberRole(tenant.workspaceId, member.id, newRole)
      setMembers(prev => prev.map(x => (x.id === member.id ? { ...x, role: updated.role } : x)))
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'Failed to update member role')
    } finally {
      setUpdatingRole(null)
    }
  }

  const removeMember = async (member: WorkspaceMember) => {
    if (!tenant?.workspaceId) return
    setRemoving(member.id); setConfirmRemove(null); setError(null)
    try {
      await workspaceSettingsApi.removeMember(tenant.workspaceId, member.id)
      setMembers(m => m.filter(x => x.id !== member.id))
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'Failed to remove member')
    } finally { setRemoving(null) }
  }

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '3rem', gap: '0.5rem', color: 'var(--text-secondary)' }}>
      <Loader2 size={18} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} />
      <span style={{ fontSize: '13.5px' }}>Loading members…</span>
    </div>
  )

  return (
    <div>
      {canInvite && <InviteShareCard />}
      <section className="settings-section">
        <div className="settings-section-head">
          <h2 className="settings-section-heading">Team directory</h2>
          <p className="settings-section-sub">{members.length} {members.length === 1 ? 'person' : 'people'} in this workspace.</p>
        </div>

        {error && <div style={{ marginTop: '0.75rem' }}><StatusBanner type="error" message={error} /></div>}

        <div className="settings-member-list">
          {members.map(member => {
            const isSelf = member.id === user?.id
            const isOwner = member.role === 'OWNER'
            const targetRank = ROLE_RANK[member.role] ?? 1
            const canChangeRole = actorRank >= 3 && !isSelf && !isOwner && actorRank > targetRank
            const canRemove = actorRank >= 3 && !isSelf && !isOwner && actorRank > targetRank

            return (
              <div key={member.id} className="settings-member-row">
                <Avatar name={member.displayName} size={34} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '13.5px', fontWeight: 500, color: 'var(--text-primary)' }}>
                      {member.displayName}
                    </span>
                    {isSelf && (
                      <span style={{ fontSize: '10.5px', fontWeight: 600, padding: '1px 5px', borderRadius: '0.25rem', background: 'var(--surface-hover)', color: 'var(--text-secondary)' }}>
                        You
                      </span>
                    )}
                    {!canChangeRole && <RoleBadge role={member.role} />}
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '0.0625rem' }}>
                    {member.email}
                  </div>
                </div>
                <div className="settings-member-meta-right">
                  {canChangeRole && (
                    <div className="settings-role-select-wrap">
                      <select
                        className="settings-role-select"
                        value={member.role}
                        disabled={updatingRole === member.id}
                        onChange={e => changeMemberRole(member, e.target.value)}
                        aria-label={`Role for ${member.displayName}`}
                      >
                        {assignableRoles.map(r => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={13} strokeWidth={1.9} className="settings-role-select-chevron" aria-hidden="true" />
                    </div>
                  )}
                  <span className="settings-member-joined">
                    Joined {new Date(member.joinedAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
                  </span>
                  <div className="settings-member-action-slot">
                    {canRemove && (
                      removing === member.id ? (
                        <Loader2 size={14} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite', color: 'var(--text-secondary)' }} />
                      ) : (
                        <button
                          type="button"
                          className="settings-member-remove"
                          onClick={() => setConfirmRemove(member)}
                          title="Remove from workspace"
                          aria-label={`Remove ${member.displayName}`}
                        >
                          <Trash2 size={13} strokeWidth={1.75} />
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Confirm remove dialog */}
      {confirmRemove && (
        <>
          <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim-backdrop)', zIndex: 300, backdropFilter: 'blur(3px)' }}
            onClick={() => setConfirmRemove(null)} />
          <div className="modal" style={{ zIndex: 301, maxWidth: '24rem' }}>
            <div className="modal-header">
              <span className="modal-title">Remove Member</span>
              <button className="modal-close" onClick={() => setConfirmRemove(null)}><X size={14} strokeWidth={2} /></button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                Remove <strong style={{ color: 'var(--text-primary)' }}>{confirmRemove.displayName}</strong> from{' '}
                <strong style={{ color: 'var(--text-primary)' }}>{tenant?.workspace.name}</strong>? They will lose access to all projects and data.
              </p>
            </div>
            <div className="modal-footer">
              <button className="modal-btn secondary" onClick={() => setConfirmRemove(null)}>Cancel</button>
              <button
                className="modal-btn"
                onClick={() => removeMember(confirmRemove)}
                style={{ background: 'var(--error)', color: '#fff' }}
              >
                <Trash2 size={13} strokeWidth={2} /> Remove
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// SettingsPage
// ---------------------------------------------------------------------------

export function SettingsPage() {
  const [section, setSection] = useState<SettingsSection>('profile')

  const NAV: { id: SettingsSection; label: string; icon: React.ElementType; desc: string }[] = [
    { id: 'profile',   label: 'Profile',   icon: User,      desc: 'Manage your account details, password, and active session.' },
    { id: 'workspace', label: 'Workspace', icon: Building2, desc: 'Manage your workspace name, slug, and unique identifier.' },
    { id: 'members',   label: 'Members',   icon: Users,     desc: 'Invite teammates and manage workspace roles and access.' },
  ]

  const currentNav = NAV.find(n => n.id === section) ?? NAV[0]

  return (
    <div className="settings-page">
      {/* Sleek flat sidebar nav */}
      <aside className="settings-nav">
        <div className="settings-nav-header">Settings</div>
        {NAV.map(item => {
          const Icon = item.icon
          const active = section === item.id
          return (
            <button
              key={item.id}
              type="button"
              className={`settings-nav-item${active ? ' active' : ''}`}
              onClick={() => setSection(item.id)}
            >
              <Icon size={15} strokeWidth={1.85} style={{ flexShrink: 0 }} />
              <span>{item.label}</span>
            </button>
          )
        })}
      </aside>

      {/* Open canvas content */}
      <main className="settings-content">
        <div className="settings-inner">
          <header className="settings-page-header">
            <h1 className="settings-section-title">{currentNav.label}</h1>
            <p className="settings-section-desc">{currentNav.desc}</p>
          </header>
          {section === 'profile'   && <ProfileSection />}
          {section === 'workspace' && <WorkspaceSection />}
          {section === 'members'   && <MembersSection />}
        </div>
      </main>
    </div>
  )
}
