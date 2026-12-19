import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  User, Building2, Users, ChevronRight, Check,
  Loader2, AlertCircle, Copy, CheckCheck, Trash2,
  Shield, Crown, Eye, EyeOff, X, Link2, RotateCcw, Lock, LogOut,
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
  if (role === 'OWNER') return <Crown size={11} strokeWidth={2} style={{ color: 'var(--priority-high)' }} />
  if (role === 'ADMIN') return <Shield size={11} strokeWidth={2} style={{ color: 'var(--accent-brand)' }} />
  return <Eye size={11} strokeWidth={2} style={{ color: 'var(--text-tertiary)' }} />
}

function RoleBadge({ role }: { role: string }) {
  const colors: Record<string, string> = {
    OWNER:   'var(--priority-high)',
    ADMIN:   'var(--accent-brand)',
    MANAGER: 'var(--priority-medium)',
    EMPLOYEE:'var(--text-tertiary)',
  }
  const color = colors[role] ?? 'var(--text-tertiary)'
  const label = ROLE_LABELS[role] ?? (role.charAt(0) + role.slice(1).toLowerCase())
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: '0.25rem',
      fontSize: '0.5625rem', fontWeight: 600, letterSpacing: '0.03em',
      padding: '0.125rem 0.375rem', borderRadius: '0.25rem',
      background: `${color}14`, color,
    }}>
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
      padding: '0.5rem 0.75rem', borderRadius: '0.5rem', marginBottom: '0.25rem',
      background: type === 'success' ? 'var(--success-subtle)' : 'var(--error-subtle)',
      border: `1px solid ${type === 'success' ? 'var(--success)' : 'var(--error)'}30`,
      fontSize: '0.8125rem', color: type === 'success' ? 'var(--success)' : 'var(--error)',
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
    <div className="settings-sections">
      {/* Account details */}
      <div className="settings-card">
        <div className="settings-card-header">
          <h3 className="settings-card-title">Account details</h3>
          <p className="settings-card-desc">Your display name, avatar, and email address.</p>
        </div>
        <div className="settings-card-body">
          {status && <StatusBanner type={status.type} message={status.msg} />}
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '0.375rem' }}>
            <Avatar name={displayName || user?.displayName || '?'} size={52} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                {user?.displayName}
              </div>
              <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)', marginTop: '0.125rem' }}>
                {user?.email}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                Initials avatar generated from your display name
              </div>
            </div>
          </div>

          <div className="settings-field">
            <label className="settings-label" htmlFor="profile-display-name">Display Name</label>
            <input
              id="profile-display-name"
              className="settings-input"
              value={displayName}
              onChange={e => setDisplayName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && isNameDirty && saveProfile()}
              placeholder="Your display name"
            />
          </div>

          <div className="settings-field">
            <label className="settings-label" htmlFor="profile-email">Email address</label>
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
            <p className="settings-hint">Email cannot be changed from here.</p>
          </div>
        </div>
        <div className="settings-card-footer">
          <button className="settings-btn primary" onClick={saveProfile} disabled={saving || !isNameDirty}>
            {saving ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Check size={13} strokeWidth={2.5} />}
            Save Changes
          </button>
        </div>
      </div>

      {/* Password */}
      <div className="settings-card">
        <div className="settings-card-header">
          <h3 className="settings-card-title">Change Password</h3>
          <p className="settings-card-desc">Use a strong password with at least 8 characters.</p>
        </div>
        <div className="settings-card-body">
          {pwdStatus && <StatusBanner type={pwdStatus.type} message={pwdStatus.msg} />}
          <div className="settings-field">
            <label className="settings-label" htmlFor="settings-curr-pwd">Current Password</label>
            <SettingsPasswordInput
              id="settings-curr-pwd"
              value={currPwd}
              onChange={setCurrPwd}
              placeholder="Enter current password"
              autoComplete="current-password"
            />
          </div>
          <div className="settings-field">
            <label className="settings-label" htmlFor="settings-new-pwd">New Password</label>
            <SettingsPasswordInput
              id="settings-new-pwd"
              value={newPwd}
              onChange={setNewPwd}
              placeholder="At least 8 characters"
              autoComplete="new-password"
            />
          </div>
          <div className="settings-field">
            <label className="settings-label" htmlFor="settings-conf-pwd">Confirm New Password</label>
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
        <div className="settings-card-footer">
          <button className="settings-btn primary" onClick={changePassword} disabled={pwdSaving || !isPwdReady}>
            {pwdSaving ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Check size={13} strokeWidth={2.5} />}
            Update Password
          </button>
        </div>
      </div>

      {/* Session */}
      <div className="settings-card">
        <div className="settings-card-header">
          <h3 className="settings-card-title">Session</h3>
          <p className="settings-card-desc">Manage your current signed-in session on this device.</p>
        </div>
        <div className="settings-card-body">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
              Signed in as <strong style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{user?.email}</strong>
            </span>
            <button type="button" className="settings-btn secondary" onClick={handleLogout}>
              <LogOut size={13} strokeWidth={1.85} />
              Sign out
            </button>
          </div>
        </div>
      </div>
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
    <div className="settings-card">
      <div className="settings-card-header">
        <h3 className="settings-card-title">Invite Teammates</h3>
        <p className="settings-card-desc">
          Share this link or code with teammates. Opening the link lets them sign in or register and join automatically.
        </p>
      </div>
      <div className="settings-card-body">
        {regenStatus && <StatusBanner type={regenStatus.type} message={regenStatus.msg} />}
        <div className="settings-field">
          <label className="settings-label">Invite Link</label>
          <div style={{ display: 'flex', gap: '0.625rem', alignItems: 'center' }}>
            <div
              title={inviteLink || undefined}
              style={{
                flex: 1,
                minWidth: 0,
                padding: '0.625rem 0.875rem',
                background: 'var(--surface-1)',
                border: '1px solid var(--border-zone)',
                borderRadius: '0.4375rem',
                fontFamily: 'monospace',
                fontSize: '0.8125rem',
                color: 'var(--text-primary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {inviteLink || '—'}
            </div>
            <button
              className="settings-btn primary"
              onClick={copyInviteLink}
              disabled={!inviteLink}
              style={{ flexShrink: 0, minWidth: '6.75rem' }}
            >
              {copiedLink ? <CheckCheck size={13} strokeWidth={2.5} /> : <Link2 size={13} strokeWidth={1.75} />}
              {copiedLink ? 'Copied!' : 'Copy Link'}
            </button>
          </div>
        </div>

        <div className="settings-field">
          <label className="settings-label">Invite Code</label>
          <div style={{ display: 'flex', gap: '0.625rem', alignItems: 'center' }}>
            <div style={{
              flex: 1,
              minWidth: 0,
              padding: '0.625rem 0.875rem',
              background: 'var(--surface-1)',
              border: '1px solid var(--border-zone)',
              borderRadius: '0.4375rem',
              fontFamily: 'monospace',
              fontSize: '1rem',
              fontWeight: 700,
              letterSpacing: '0.15em',
              color: 'var(--accent-brand)',
            }}>
              {inviteCode || '—'}
            </div>
            <button
              className="settings-btn secondary"
              onClick={copyInviteCode}
              disabled={!inviteCode}
              style={{ flexShrink: 0, minWidth: '6.75rem' }}
            >
              {copiedCode ? <CheckCheck size={13} strokeWidth={2.5} style={{ color: 'var(--success)' }} /> : <Copy size={13} strokeWidth={1.75} />}
              {copiedCode ? 'Copied!' : 'Copy Code'}
            </button>
          </div>
        </div>
      </div>

      {canRegenerate && (
        <div className="settings-card-footer" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.625rem' }}>
          {confirmRegenerate ? (
            <>
              <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                Rotating will invalidate the current invite link immediately.
              </span>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <button
                  className="settings-btn secondary"
                  onClick={() => setConfirmRegenerate(false)}
                  disabled={regenerating}
                >
                  Cancel
                </button>
                <button
                  className="settings-btn primary"
                  onClick={handleRegenerate}
                  disabled={regenerating}
                >
                  {regenerating
                    ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} />
                    : <RotateCcw size={13} strokeWidth={2} />}
                  {regenerating ? 'Regenerating…' : 'Confirm Regenerate'}
                </button>
              </div>
            </>
          ) : (
            <button
              className="settings-btn secondary"
              onClick={() => {
                setRegenStatus(null)
                setConfirmRegenerate(true)
              }}
            >
              <RotateCcw size={13} strokeWidth={1.75} />
              Regenerate Link
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function WorkspaceSection() {
  const { tenant, setTenant } = useAuthStore()
  const workspace = tenant?.workspace
  const actorRole = tenant?.role ?? 'EMPLOYEE'
  const canEditWorkspace = actorRole === 'OWNER' || actorRole === 'ADMIN'
  const canInvite = actorRole === 'OWNER' || actorRole === 'ADMIN' || actorRole === 'MANAGER'

  const [name,    setName]   = useState(workspace?.name ?? '')
  const [saving,  setSaving]  = useState(false)
  const [status,  setStatus]  = useState<{ type: 'success'|'error'; msg: string } | null>(null)

  useEffect(() => {
    setName(workspace?.name ?? '')
  }, [workspace?.name])

  const save = async () => {
    if (!canEditWorkspace || !name.trim() || !workspace) return
    setSaving(true); setStatus(null)
    try {
      await workspaceSettingsApi.update(workspace.id, { name: name.trim() })
      if (tenant) {
        setTenant({ ...tenant, workspace: { ...workspace, name: name.trim() } })
      }
      setStatus({ type: 'success', msg: 'Workspace name updated' })
    } catch (e: any) {
      setStatus({ type: 'error', msg: e?.response?.data?.error ?? 'Failed to update workspace' })
    } finally { setSaving(false) }
  }

  return (
    <div className="settings-sections">
      <div className="settings-card">
        <div className="settings-card-header">
          <h3 className="settings-card-title">Workspace Settings</h3>
          <p className="settings-card-desc">Manage your workspace name and general configuration.</p>
        </div>
        <div className="settings-card-body">
          {status && <StatusBanner type={status.type} message={status.msg} />}
          <div className="settings-field">
            <label className="settings-label">Workspace Name</label>
            <input
              className="settings-input"
              value={name}
              disabled={!canEditWorkspace}
              onChange={e => setName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && canEditWorkspace && save()}
              placeholder="Workspace name"
              style={!canEditWorkspace ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
            />
          </div>
          <div className="settings-field">
            <label className="settings-label">Workspace Slug</label>
            <input className="settings-input" value={workspace?.slug ?? ''} disabled
              style={{ opacity: 0.6, cursor: 'not-allowed', fontFamily: 'monospace', fontSize: '0.8125rem' }} />
            <p className="settings-hint">Slug is permanent and cannot be changed.</p>
          </div>
          <div className="settings-field">
            <label className="settings-label">Workspace ID</label>
            <input className="settings-input" value={workspace?.id ?? ''} disabled
              style={{ opacity: 0.6, cursor: 'not-allowed', fontFamily: 'monospace', fontSize: '0.75rem' }} />
          </div>
        </div>
        <div className="settings-card-footer">
          {canEditWorkspace ? (
            <button className="settings-btn primary" onClick={save} disabled={saving || !name.trim()}>
              {saving ? <Loader2 size={13} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} /> : <Check size={13} strokeWidth={2.5} />}
              Save Changes
            </button>
          ) : (
            <p style={{ fontSize: '0.8125rem', color: 'var(--text-tertiary)', margin: 0 }}>
              Only workspace Admins and the Owner can edit workspace settings.
            </p>
          )}
        </div>
      </div>

      {canInvite && <InviteShareCard />}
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
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '3rem', gap: '0.5rem', color: 'var(--text-tertiary)' }}>
      <Loader2 size={18} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite' }} />
      <span style={{ fontSize: '0.875rem' }}>Loading members…</span>
    </div>
  )

  return (
    <div className="settings-sections">
      {canInvite && <InviteShareCard />}
      <div className="settings-card">
        <div className="settings-card-header">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <h3 className="settings-card-title">Members</h3>
              <p className="settings-card-desc">{members.length} {members.length === 1 ? 'person' : 'people'} in this workspace.</p>
            </div>
          </div>
        </div>

        {error && <div style={{ padding: '0 1rem' }}><StatusBanner type="error" message={error} /></div>}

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
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ fontSize: '0.875rem', fontWeight: 500, color: 'var(--text-primary)' }}>
                      {member.displayName}
                    </span>
                    {isSelf && (
                      <span style={{ fontSize: '0.5625rem', fontWeight: 600, padding: '0.0625rem 0.3125rem', borderRadius: '0.25rem', background: 'var(--surface-hover)', color: 'var(--text-tertiary)' }}>
                        You
                      </span>
                    )}
                    <RoleBadge role={member.role} />
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '0.0625rem' }}>
                    {member.email}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                  {canChangeRole && (
                    <select
                      value={member.role}
                      disabled={updatingRole === member.id}
                      onChange={e => changeMemberRole(member, e.target.value)}
                      aria-label={`Role for ${member.displayName}`}
                      style={{
                        background: 'var(--surface-1)',
                        color: 'var(--text-primary)',
                        border: '1px solid var(--border-zone)',
                        borderRadius: '0.375rem',
                        padding: '0.25rem 0.5rem',
                        fontSize: '0.75rem',
                        fontWeight: 500,
                        cursor: updatingRole === member.id ? 'wait' : 'pointer',
                        opacity: updatingRole === member.id ? 0.6 : 1,
                      }}
                    >
                      {assignableRoles.map(r => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  )}
                  <span style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                    Joined {new Date(member.joinedAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
                  </span>
                  {canRemove && (
                    removing === member.id ? (
                      <Loader2 size={14} strokeWidth={2} style={{ animation: 'spin 0.8s linear infinite', color: 'var(--text-tertiary)' }} />
                    ) : (
                      <button
                        className="settings-member-remove"
                        onClick={() => setConfirmRemove(member)}
                        title="Remove from workspace"
                      >
                        <Trash2 size={13} strokeWidth={1.75} />
                      </button>
                    )
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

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
  const { tenant } = useAuthStore()
  const [section, setSection] = useState<SettingsSection>('profile')
  const actorRole = tenant?.role ?? 'EMPLOYEE'
  const canInvite = actorRole === 'OWNER' || actorRole === 'ADMIN' || actorRole === 'MANAGER'

  const NAV: { id: SettingsSection; label: string; icon: React.ElementType; desc: string }[] = [
    { id: 'profile',   label: 'Profile',   icon: User,      desc: 'Your name and password' },
    { id: 'workspace', label: 'Workspace', icon: Building2, desc: canInvite ? 'Name and invite code' : 'Workspace details' },
    { id: 'members',   label: 'Members',   icon: Users,     desc: 'Manage team access' },
  ]

  return (
    <div className="settings-page">
      {/* Sidebar nav */}
      <aside className="settings-nav">
        <div className="settings-nav-header">Settings</div>
        {NAV.map(item => {
          const Icon = item.icon
          const active = section === item.id
          return (
            <button
              key={item.id}
              className={`settings-nav-item${active ? ' active' : ''}`}
              onClick={() => setSection(item.id)}
            >
              <div className="settings-nav-icon">
                <Icon size={14} strokeWidth={1.75} />
              </div>
              <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                <div className="settings-nav-label">{item.label}</div>
                <div className="settings-nav-desc">{item.desc}</div>
              </div>
              <ChevronRight size={12} strokeWidth={2} className="settings-nav-chevron" aria-hidden="true" />
            </button>
          )
        })}
      </aside>

      {/* Content */}
      <main className="settings-content">
        <div className="settings-inner">
          <div className="settings-section-title">
            {NAV.find(n => n.id === section)?.label}
          </div>
          {section === 'profile'   && <ProfileSection />}
          {section === 'workspace' && <WorkspaceSection />}
          {section === 'members'   && <MembersSection />}
        </div>
      </main>
    </div>
  )
}
