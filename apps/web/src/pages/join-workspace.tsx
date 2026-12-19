import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Loader2, AlertCircle, ArrowLeft } from 'lucide-react'
import api from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { ThemeSelector } from '@/components/theme-selector'
import type { ApiSuccess, Workspace, WorkspaceMembership } from '@/types'

// ---------------------------------------------------------------------------
// StrictMode-safe join coordinator (prevents duplicate POST /workspaces/join)
// ---------------------------------------------------------------------------

interface JoinOutcome {
  memberships?: WorkspaceMembership[]
  membership?: WorkspaceMembership
  fallbackSelect?: boolean
  error?: string
}

const pendingJoins = new Map<string, Promise<JoinOutcome>>()

function runJoinOnce(cacheKey: string, inviteCode: string): Promise<JoinOutcome> {
  const inFlight = pendingJoins.get(cacheKey)
  if (inFlight) return inFlight

  const promise = (async (): Promise<JoinOutcome> => {
    try {
      const joinRes = await api.post<ApiSuccess<{ workspace: Workspace }>>('/workspaces/join', {
        inviteCode,
      })
      const wsRes = await api.get<ApiSuccess<WorkspaceMembership[]>>('/workspaces')
      const memberships = wsRes.data.data
      const joinedWs = joinRes.data.data?.workspace
      const matched =
        memberships.find((m) => m.workspace.id === joinedWs?.id) ??
        memberships.find((m) => m.workspace.inviteCode === inviteCode)

      if (!matched) {
        return { memberships, fallbackSelect: true }
      }

      await api.post(`/workspaces/${matched.workspace.id}/switch`)
      return { memberships, membership: matched }
    } catch (err: any) {
      const rawMsg =
        err?.response?.data?.error?.message ??
        err?.response?.data?.error ??
        'Failed to join workspace'
      const msg = typeof rawMsg === 'string' ? rawMsg : 'Failed to join workspace'

      if (msg.toLowerCase().includes('already a member')) {
        try {
          const wsRes = await api.get<ApiSuccess<WorkspaceMembership[]>>('/workspaces')
          const memberships = wsRes.data.data
          const matched = memberships.find((m) => m.workspace.inviteCode === inviteCode)
          if (matched) {
            await api.post(`/workspaces/${matched.workspace.id}/switch`)
            return { memberships, membership: matched }
          }
          return { memberships, fallbackSelect: true }
        } catch {
          return { fallbackSelect: true }
        }
      }

      return { error: msg }
    }
  })().finally(() => {
    pendingJoins.delete(cacheKey)
  })

  pendingJoins.set(cacheKey, promise)
  return promise
}

// ---------------------------------------------------------------------------
// JoinWorkspacePage
// ---------------------------------------------------------------------------

export default function JoinWorkspacePage() {
  const { inviteCode } = useParams<{ inviteCode: string }>()
  const navigate = useNavigate()
  const { user, setMemberships, setTenant } = useAuthStore()

  const [error, setError] = useState<string | null>(null)
  const triggeredKeyRef = useRef<string | null>(null)

  useEffect(() => {
    const code = (inviteCode ?? '').trim()
    if (!code) {
      setError('This invite link is missing an invite code.')
      return
    }

    const cacheKey = `${user?.id ?? 'anon'}:${code}`
    let active = true

    if (triggeredKeyRef.current !== cacheKey) {
      triggeredKeyRef.current = cacheKey
    }

    runJoinOnce(cacheKey, code).then((outcome) => {
      if (!active) return

      if (outcome.memberships) {
        setMemberships(outcome.memberships)
      }
      if (outcome.membership) {
        setTenant({
          workspaceId: outcome.membership.workspace.id,
          role: outcome.membership.role,
          workspace: outcome.membership.workspace,
        })
        navigate('/workspace/dashboard', { replace: true })
        return
      }
      if (outcome.fallbackSelect) {
        navigate('/workspace-select', { replace: true })
        return
      }
      setError(outcome.error ?? 'Invalid invite code')
    })

    return () => {
      active = false
    }
  }, [inviteCode, user?.id, navigate, setMemberships, setTenant])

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
      {/* Subtle background glow */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: '-20%',
          left: '50%',
          transform: 'translateX(-50%)',
          width: '40rem',
          height: '30rem',
          background: 'radial-gradient(ellipse at center, var(--accent-ghost) 0%, transparent 70%)',
          pointerEvents: 'none',
          zIndex: 0,
        }}
      />

      <div
        className="animate-scale-in"
        style={{
          position: 'relative',
          zIndex: 1,
          width: '100%',
          maxWidth: '24rem',
          background: 'var(--surface-card)',
          border: '1px solid var(--border-card)',
          borderRadius: '0.875rem',
          padding: '2rem',
          boxShadow: 'var(--shadow-xl)',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '1rem',
        }}
      >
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
          }}
        >
          S
        </div>

        {error ? (
          <>
            <div
              style={{
                width: '2.25rem',
                height: '2.25rem',
                borderRadius: '50%',
                background: 'var(--error-subtle)',
                color: 'var(--error)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <AlertCircle size={18} strokeWidth={2} />
            </div>
            <div>
              <h1
                style={{
                  fontSize: '1.0625rem',
                  fontWeight: 700,
                  color: 'var(--text-primary)',
                  letterSpacing: '-0.015em',
                  margin: 0,
                }}
              >
                Unable to join workspace
              </h1>
              <p
                style={{
                  fontSize: '0.8125rem',
                  color: 'var(--text-secondary)',
                  marginTop: '0.375rem',
                  lineHeight: 1.5,
                }}
              >
                {error}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-full"
              onClick={() => navigate('/workspace-select', { replace: true })}
              style={{ marginTop: '0.25rem', gap: '0.375rem' }}
            >
              <ArrowLeft size={14} strokeWidth={2} />
              <span>Go to workspace select</span>
            </button>
          </>
        ) : (
          <>
            <Loader2
              size={22}
              strokeWidth={2}
              className="spin"
              style={{ color: 'var(--accent-brand)' }}
            />
            <div>
              <h1
                style={{
                  fontSize: '1.0625rem',
                  fontWeight: 700,
                  color: 'var(--text-primary)',
                  letterSpacing: '-0.015em',
                  margin: 0,
                }}
              >
                Joining workspace…
              </h1>
              <p
                style={{
                  fontSize: '0.8125rem',
                  color: 'var(--text-secondary)',
                  marginTop: '0.375rem',
                }}
              >
                Accepting your invite and preparing your workspace.
              </p>
            </div>
          </>
        )}
      </div>

      <div style={{ marginTop: '1.5rem', zIndex: 1, position: 'relative' }}>
        <ThemeSelector />
      </div>
    </div>
  )
}
