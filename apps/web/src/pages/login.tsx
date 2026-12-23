import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Eye,
  EyeOff,
  ArrowRight,
  Loader2,
  AlertCircle,
  ArrowUp,
  CheckCircle2,
  Hash,
  LayoutGrid,
  MessageSquare,
  ShieldCheck,
} from 'lucide-react'
import api from '@/lib/api'
import { requestGoogleAuthCode } from '@/lib/google-oauth'
import { useAuthStore } from '@/stores/auth-store'
import { ThemeSelector } from '@/components/theme-selector'
import { getAvatarColor, getInitials } from '@/lib/avatar'
import type { AuthUser, WorkspaceMembership, ApiSuccess } from '@/types'

const GOOGLE_CLIENT_ID = ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '').trim()

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Mode = 'login' | 'register'

interface FormState {
  displayName: string
  email: string
  password: string
}

interface FieldError {
  displayName?: string
  email?: string
  password?: string
  global?: string
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getSafeRedirectPath(state: unknown): string {
  if (!state || typeof state !== 'object' || !('from' in state)) {
    return '/workspace-select'
  }
  const from = (state as { from?: { pathname?: unknown; search?: unknown; hash?: unknown } }).from
  if (!from || typeof from !== 'object' || typeof from.pathname !== 'string') {
    return '/workspace-select'
  }
  const pathname = from.pathname
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.startsWith('/\\')) {
    return '/workspace-select'
  }
  if (pathname === '/login' || pathname.startsWith('/login/')) {
    return '/workspace-select'
  }
  const search = typeof from.search === 'string' && from.search.startsWith('?') ? from.search : ''
  const hash = typeof from.hash === 'string' && from.hash.startsWith('#') ? from.hash : ''
  const target = `${pathname}${search}${hash}`
  if (/^\/[\\/]|[\r\n]/.test(target)) {
    return '/workspace-select'
  }
  return target
}

function validate(mode: Mode, form: FormState): FieldError {
  const errors: FieldError = {}

  if (mode === 'register' && !form.displayName.trim()) {
    errors.displayName = 'Name is required'
  }

  if (!form.email.trim()) {
    errors.email = 'Email is required'
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
    errors.email = 'Enter a valid email address'
  }

  if (!form.password) {
    errors.password = 'Password is required'
  } else if (mode === 'register' && form.password.length < 8) {
    errors.password = 'Password must be at least 8 characters'
  }

  return errors
}

// ---------------------------------------------------------------------------
// AuthInput — labelled input with error state, eye toggle & Caps Lock hint
// ---------------------------------------------------------------------------

interface AuthInputProps {
  id: string
  label: string
  type: string
  value: string
  onChange: (v: string) => void
  error?: string
  autoComplete?: string
  placeholder?: string
  showToggle?: boolean
  disabled?: boolean
  capsLock?: boolean
  onCapsLockChange?: (active: boolean) => void
}

function AuthInput({
  id,
  label,
  type: initialType,
  value,
  onChange,
  error,
  autoComplete,
  placeholder,
  showToggle = false,
  disabled = false,
  capsLock = false,
  onCapsLockChange,
}: AuthInputProps) {
  const [visible, setVisible] = useState(false)
  const type = showToggle ? (visible ? 'text' : 'password') : initialType

  function handleKeyEvent(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!onCapsLockChange) return
    onCapsLockChange(Boolean(e.getModifierState?.('CapsLock')))
  }

  return (
    <div className="form-field">
      <label className="form-label" htmlFor={id}>
        {label}
      </label>
      <div style={{ position: 'relative' }}>
        <input
          id={id}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={showToggle ? handleKeyEvent : undefined}
          onKeyUp={showToggle ? handleKeyEvent : undefined}
          onBlur={showToggle && onCapsLockChange ? () => onCapsLockChange(false) : undefined}
          className={`form-input${error ? ' error' : ''}`}
          autoComplete={autoComplete}
          placeholder={placeholder}
          disabled={disabled}
          style={showToggle ? { paddingRight: '2.75rem' } : undefined}
        />
        {showToggle && (
          <button
            type="button"
            className="auth-pwd-toggle"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? 'Hide password' : 'Show password'}
            tabIndex={-1}
          >
            {visible ? <EyeOff size={16} strokeWidth={1.85} /> : <Eye size={16} strokeWidth={1.85} />}
          </button>
        )}
      </div>
      {showToggle && capsLock && (
        <span className="auth-caps-hint" role="status">
          <AlertCircle size={12} strokeWidth={2} />
          Caps Lock is on
        </span>
      )}
      {error && (
        <span className="form-error">
          <AlertCircle size={11} />
          {error}
        </span>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// LoginPage
// ---------------------------------------------------------------------------

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { setUser, setMemberships } = useAuthStore()
  const redirectTo = getSafeRedirectPath(location.state)
  const isInviteRedirect = redirectTo.startsWith('/join/')

  const [mode, setMode] = useState<Mode>('login')
  const [form, setForm] = useState<FormState>({ displayName: '', email: '', password: '' })
  const [errors, setErrors] = useState<FieldError>({})
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [capsLockOn, setCapsLockOn] = useState(false)
  const isBusy = loading || googleLoading

  function field(key: keyof FormState) {
    return {
      value: form[key],
      onChange: (v: string) => {
        setForm((f) => ({ ...f, [key]: v }))
        if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }))
      },
    }
  }

  function switchMode(next: Mode) {
    if (isBusy) return
    setMode(next)
    setErrors({})
    setCapsLockOn(false)
    setForm({ displayName: '', email: '', password: '' })
  }

  async function finishAuth(userData: AuthUser) {
    setUser({ ...userData, avatarUrl: userData.avatarUrl ?? null })

    // Load workspace memberships before navigating
    try {
      const wsRes = await api.get<ApiSuccess<WorkspaceMembership[]>>('/workspaces')
      setMemberships(wsRes.data.data)
    } catch {
      // Non-fatal — workspace select page will retry
    }

    navigate(redirectTo, { replace: true })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (isBusy) return

    const fieldErrors = validate(mode, form)
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors)
      return
    }

    setLoading(true)
    setErrors({})

    try {
      if (mode === 'login') {
        const res = await api.post<ApiSuccess<AuthUser>>('/auth/login', {
          email: form.email,
          password: form.password,
        })
        await finishAuth(res.data.data)
      } else {
        const res = await api.post<ApiSuccess<AuthUser>>('/auth/register', {
          displayName: form.displayName,
          email: form.email,
          password: form.password,
        })
        await finishAuth(res.data.data)
      }
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ??
        err?.response?.data?.error ??
        (mode === 'login'
          ? 'Invalid email or password'
          : 'Registration failed. Please try again.')
      setErrors({ global: typeof msg === 'string' ? msg : 'Something went wrong' })
    } finally {
      setLoading(false)
    }
  }

  async function handleGoogleSignIn() {
    if (!GOOGLE_CLIENT_ID || isBusy) return
    setGoogleLoading(true)
    setErrors({})

    try {
      const code = await requestGoogleAuthCode(GOOGLE_CLIENT_ID)
      if (!code) return

      const res = await api.post<ApiSuccess<AuthUser>>('/auth/google', { code })
      await finishAuth(res.data.data)
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ??
        err?.response?.data?.error ??
        err?.message ??
        'Google sign-in failed. Please try again.'
      setErrors({ global: typeof msg === 'string' ? msg : 'Google sign-in failed. Please try again.' })
    } finally {
      setGoogleLoading(false)
    }
  }

  return (
    <div className="auth-shell">
      {/* Corner theme toggle */}
      <div className="auth-theme-toggle">
        <ThemeSelector compact />
      </div>

      {/* Left showcase panel (hidden <= 920px) */}
      <section className="auth-showcase" aria-label="About Syncra">
        <div className="auth-brand">
          <div className="auth-brand-mark" aria-hidden="true">S</div>
          <span className="auth-brand-wordmark">Syncra</span>
        </div>

        <div className="auth-showcase-body">
          <div className="auth-showcase-copy">
            <h2 className="auth-showcase-headline">
              One calm workspace for tasks, chat, and decisions.
            </h2>
            <p className="auth-showcase-sub">
              Keep projects, real-time conversations, and team roles aligned without tab chaos.
            </p>
          </div>

          <div className="auth-preview" aria-hidden="true">
            <div className="auth-preview-board">
              {/* Column 1: To Do */}
              <div className="auth-preview-col">
                <div className="auth-preview-col-head">
                  <span className="auth-preview-status-dot todo" />
                  <span>To Do</span>
                  <span className="auth-preview-count">2</span>
                </div>
                <div className="auth-preview-task">
                  <div className="auth-preview-task-top">
                    <span className="auth-preview-code">CPR-4</span>
                  </div>
                  <div className="auth-preview-task-title muted">Confirm CSV export</div>
                </div>
                <div className="auth-preview-task">
                  <div className="auth-preview-task-top">
                    <span className="auth-preview-code">MOB-2</span>
                  </div>
                  <div className="auth-preview-task-title">Biometric login</div>
                  <div className="auth-preview-tags">
                    <span className="auth-preview-tag frontend">Frontend</span>
                  </div>
                </div>
              </div>

              {/* Column 2: In Progress */}
              <div className="auth-preview-col">
                <div className="auth-preview-col-head">
                  <span className="auth-preview-status-dot in-progress" />
                  <span>In Progress</span>
                  <span className="auth-preview-count">1</span>
                </div>
                <div className="auth-preview-task active">
                  <div className="auth-preview-task-top">
                    <span className="auth-preview-code">CPR-1</span>
                    <span className="auth-preview-priority">
                      <ArrowUp size={10} strokeWidth={2.3} />
                      High
                    </span>
                  </div>
                  <div className="auth-preview-task-title">Add billing page empty states</div>
                  <div className="auth-preview-task-foot">
                    <div className="auth-preview-tags">
                      <span className="auth-preview-tag design">Design</span>
                      <span className="auth-preview-tag frontend">Frontend</span>
                    </div>
                    <div className="auth-preview-avatars">
                      <span
                        className="auth-preview-avatar"
                        style={{ background: getAvatarColor('Daniel') }}
                      >
                        {getInitials('Daniel')}
                      </span>
                      <span
                        className="auth-preview-avatar"
                        style={{ background: getAvatarColor('Maya') }}
                      >
                        {getInitials('Maya')}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Column 3: Done */}
              <div className="auth-preview-col auth-preview-col--done">
                <div className="auth-preview-col-head">
                  <span className="auth-preview-status-dot done" />
                  <span>Done</span>
                  <span className="auth-preview-count">1</span>
                </div>
                <div className="auth-preview-task done">
                  <div className="auth-preview-task-top">
                    <span className="auth-preview-code">IDI-1</span>
                    <CheckCircle2
                      size={11}
                      strokeWidth={2.2}
                      style={{ color: 'var(--success)', flexShrink: 0 }}
                    />
                  </div>
                  <div className="auth-preview-task-title done">Migrate CI to Actions</div>
                </div>
              </div>
            </div>

            <div className="auth-preview-chat">
              <div className="auth-preview-chat-head">
                <Hash size={12} strokeWidth={2} style={{ color: 'var(--text-tertiary)' }} />
                <span className="auth-preview-channel">design</span>
                <span className="auth-preview-chat-dot">·</span>
                <span className="auth-preview-chat-topic">Product &amp; UI</span>
              </div>
              <div className="auth-preview-msg">
                <span
                  className="auth-preview-msg-avatar"
                  style={{ background: getAvatarColor('Hannah') }}
                >
                  {getInitials('Hannah')}
                </span>
                <div className="auth-preview-msg-body">
                  <div className="auth-preview-msg-meta">
                    <span className="auth-preview-sender">Hannah</span>
                    <span className="auth-preview-time">Today</span>
                  </div>
                  <div className="auth-preview-msg-text">
                    <span className="auth-preview-mention">@Daniel</span> ready to review{' '}
                    <span className="auth-preview-ref">CPR-1</span> before handoff.
                  </div>
                  <span className="auth-preview-reply-pill">1 reply · Today</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="auth-capabilities">
          <span className="auth-cap-pill">
            <LayoutGrid size={12} strokeWidth={1.85} />
            Kanban boards
          </span>
          <span className="auth-cap-pill">
            <MessageSquare size={12} strokeWidth={1.85} />
            Real-time chat
          </span>
          <span className="auth-cap-pill">
            <ShieldCheck size={12} strokeWidth={1.85} />
            Role-based access
          </span>
        </div>
      </section>

      {/* Right auth form pane */}
      <main className="auth-form-pane">
        <div className="auth-card">
          {/* Compact brand header on narrow/mobile viewports */}
          <div className="auth-mobile-brand">
            <div className="auth-brand">
              <div className="auth-brand-mark" aria-hidden="true">S</div>
              <span className="auth-brand-wordmark">Syncra</span>
            </div>
            <p className="auth-mobile-tagline">
              Tasks, chat, and team roles in one calm workspace.
            </p>
          </div>

          <div className="auth-header">
            <h1 className="auth-title">
              {mode === 'login' ? 'Welcome back' : 'Create an account'}
            </h1>
            <p className="auth-subtitle">
              {mode === 'login'
                ? 'Sign in to your Syncra workspace'
                : 'Start collaborating with your team'}
            </p>
          </div>

          {isInviteRedirect && (
            <p className="auth-invite-banner">
              Sign in or create an account to accept your workspace invite
            </p>
          )}

          {/* Mode tabs */}
          <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
            {(['login', 'register'] as Mode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => switchMode(m)}
                disabled={isBusy}
                className={`auth-tab${mode === m ? ' active' : ''}`}
              >
                {m === 'login' ? 'Sign in' : 'Register'}
              </button>
            ))}
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} noValidate>
            <div className="auth-fields">
              {mode === 'register' && (
                <AuthInput
                  id="displayName"
                  label="Full name"
                  type="text"
                  autoComplete="name"
                  placeholder="Alex Johnson"
                  disabled={isBusy}
                  error={errors.displayName}
                  {...field('displayName')}
                />
              )}

              <AuthInput
                id="email"
                label="Email address"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                disabled={isBusy}
                error={errors.email}
                {...field('email')}
              />

              <AuthInput
                id="password"
                label="Password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter your password'}
                showToggle
                capsLock={capsLockOn}
                onCapsLockChange={setCapsLockOn}
                disabled={isBusy}
                error={errors.password}
                {...field('password')}
              />
            </div>

            {errors.global && (
              <div className="auth-global-error">
                <AlertCircle size={13} style={{ flexShrink: 0, marginTop: '0.125rem' }} />
                {errors.global}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary btn-full auth-submit"
              disabled={isBusy}
            >
              {loading ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <>
                  <span>{mode === 'login' ? 'Sign in' : 'Create account'}</span>
                  <ArrowRight size={14} strokeWidth={2} />
                </>
              )}
            </button>
          </form>

          {GOOGLE_CLIENT_ID && (
            <>
              <div className="auth-divider" aria-hidden="true">
                <span>or</span>
              </div>

              <button
                type="button"
                className="auth-google-btn"
                onClick={handleGoogleSignIn}
                disabled={isBusy}
              >
                {googleLoading ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Connecting…</span>
                  </>
                ) : (
                  <>
                    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                      />
                      <path
                        fill="#34A853"
                        d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                      />
                    </svg>
                    <span>Continue with Google</span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
