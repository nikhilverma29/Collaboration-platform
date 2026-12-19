/**
 * Central type definitions for the Syncra web app.
 *
 * These types are derived directly from:
 * - The JWT payload shape in apps/api/src/lib/jwt.ts
 * - The Prisma model fields returned by workspace.service.ts
 * - The WorkspaceRole enum in packages/validators/src/rbac.ts
 *
 * Do NOT import from @prisma/client or @syncra/validators in the web app —
 * keep types co-located here and in sync with the backend manually.
 */

// ---------------------------------------------------------------------------
// RBAC — mirrors packages/validators/src/rbac.ts WorkspaceRole enum exactly
// ---------------------------------------------------------------------------

export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'MANAGER' | 'EMPLOYEE'

// ---------------------------------------------------------------------------
// User — shape returned by POST /api/auth/login and POST /api/auth/register
// ---------------------------------------------------------------------------

export interface AuthUser {
  id: string
  email: string
  displayName: string
  avatarUrl?: string | null
}

// ---------------------------------------------------------------------------
// Workspace — shape returned by GET /api/workspaces (listUserWorkspaces)
// Each item: { role, joinedAt, workspace: { id, name, slug, ... } }
// ---------------------------------------------------------------------------

export interface Workspace {
  id: string
  name: string
  slug: string
  logoUrl?: string | null
  inviteCode: string
  ownerId: string
  createdAt: string
  updatedAt: string
  _count?: { members: number }
}

export interface WorkspaceMembership {
  role: WorkspaceRole
  joinedAt: string
  workspace: Workspace
}

// ---------------------------------------------------------------------------
// Active Tenant Context — what gets set after POST /api/workspaces/:id/switch
// Mirrors the JWT payload: { userId, workspaceId, role, sessionId }
// ---------------------------------------------------------------------------

export interface TenantContext {
  workspaceId: string
  role: WorkspaceRole
  workspace: Workspace  // hydrated from the workspace list after switch
}

// ---------------------------------------------------------------------------
// API response envelope — all Syncra API responses follow this shape
// ---------------------------------------------------------------------------

export interface ApiSuccess<T> {
  success: true
  data: T
}

export interface ApiError {
  success: false
  error: string | object
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError

// ---------------------------------------------------------------------------
// Project & Tasks — mirrors Prisma schema fields
// ---------------------------------------------------------------------------

export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'
export type TaskStatus   = 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE' | 'CANCELLED'

export interface TaskAssignee {
  id: string
  displayName: string
  avatarUrl?: string | null
}

export interface TaskProjectRef {
  id: string
  name: string
  key?: string | null
}

export interface Task {
  id: string
  seqId?: number
  workspaceId: string
  projectId: string
  projectKey?: string | null
  project?: TaskProjectRef | null
  columnId: string
  title: string
  description?: string | null
  priority: TaskPriority
  status: TaskStatus
  labels?: string | null
  assigneeId?: string | null
  assignee?: TaskAssignee | null
  reporterId: string
  reporter?: TaskAssignee | null
  dueDate?: string | null
  position: number
  isArchived: boolean
  createdAt: string
  updatedAt: string
}

export interface Column {
  id: string
  boardId: string
  name: string
  position: number
  tasks?: Task[]
}

export interface Board {
  id: string
  projectId: string
  name: string
  columns: Column[]
}

export interface Project {
  id: string
  workspaceId: string
  name: string
  key?: string | null
  nextSeq?: number
  description?: string | null
  isArchived: boolean
  createdById: string
  createdAt: string
  updatedAt: string
  boards?: Board[]
}

export interface CreateTaskInput {
  projectId: string
  columnId: string
  title: string
  description?: string
  priority?: TaskPriority
  status?: TaskStatus
  labels?: string
  assigneeId?: string | null
  dueDate?: string | null
}

export interface UpdateTaskInput {
  title?: string
  description?: string
  priority?: TaskPriority
  status?: TaskStatus
  labels?: string
  assigneeId?: string | null
  dueDate?: string | null
  isArchived?: boolean
}

// ---------------------------------------------------------------------------
// Tag Color & Labels System
// ---------------------------------------------------------------------------

export interface TagColorStyle {
  bg: string
  text: string
  border: string
}

export function getTagColor(tagName: string): TagColorStyle {
  const norm = tagName.trim().toLowerCase()

  // 1. Bug / Defect / Fix / Error (Red)
  if (/bug|defect|fix|issue|error|fail|broken/.test(norm)) {
    return {
      bg: 'var(--tag-red-bg)',
      text: 'var(--tag-red-text)',
      border: 'var(--tag-red-border)',
    }
  }

  // 2. Design / UI/UX / Figma / Style (Pink / Rose — checked before UI/Frontend so UI/UX matches Design)
  if (/design|ui\/ux|ux|figma|brand|style|theme|asset/.test(norm)) {
    return {
      bg: 'var(--tag-pink-bg)',
      text: 'var(--tag-pink-text)',
      border: 'var(--tag-pink-border)',
    }
  }

  // 3. Frontend / Feature / Client / UI / React (Sky / Cyan)
  if (/feature|frontend|client|ui|web|app|react/.test(norm)) {
    return {
      bg: 'var(--tag-sky-bg)',
      text: 'var(--tag-sky-text)',
      border: 'var(--tag-sky-border)',
    }
  }

  // 4. Backend / API / Database / Infra (Emerald)
  if (/backend|api|database|db|server|endpoint|sql|node|infra/.test(norm)) {
    return {
      bg: 'var(--tag-emerald-bg)',
      text: 'var(--tag-emerald-text)',
      border: 'var(--tag-emerald-border)',
    }
  }

  // 5. P0 / Urgent / Security (Amber)
  if (/p0|urgent|security|sec|crit|alert|blocker/.test(norm)) {
    return {
      bg: 'var(--tag-amber-bg)',
      text: 'var(--tag-amber-text)',
      border: 'var(--tag-amber-border)',
    }
  }

  // 6. Refactor / Perf / Test / QA (Indigo / Violet)
  if (/refactor|perf|test|qa/.test(norm)) {
    return {
      bg: 'var(--tag-violet-bg)',
      text: 'var(--tag-violet-text)',
      border: 'var(--tag-violet-border)',
    }
  }

  // 7. Documentation / Wiki / Guide (Teal)
  if (/doc|readme|wiki|guide/.test(norm)) {
    return {
      bg: 'var(--tag-teal-bg)',
      text: 'var(--tag-teal-text)',
      border: 'var(--tag-teal-border)',
    }
  }

  // 8. Default / Custom (Neutral Slate)
  return {
    bg: 'var(--tag-slate-bg)',
    text: 'var(--tag-slate-text)',
    border: 'var(--tag-slate-border)',
  }
}

export function parseTags(labels: string | null | undefined): string[] {
  if (!labels) return []
  try {
    const parsed = JSON.parse(labels)
    if (Array.isArray(parsed)) return parsed.filter((t): t is string => typeof t === 'string')
  } catch {}
  // Fallback: treat as comma-separated plain string
  return labels.split(',').map((s) => s.trim()).filter(Boolean)
}

export function getTaskTags(task: { title: string; labels?: string | null }): string[] {
  const parsed = parseTags(task.labels)
  if (parsed.length > 0) return parsed

  // Fallback inferred tags from task title for seed tasks
  const t = task.title.toLowerCase()
  const tags: string[] = []

  if (/bug|error|broken|fail|crash|fix/.test(t)) {
    tags.push('Bug')
  }
  if (/ui|design|layout|css|theme|drawer|modal|view/.test(t)) {
    tags.push('Design')
  }
  if (/api|endpoint|backend|db|database|auth|server/.test(t)) {
    tags.push('Backend')
  }
  if (/front|client|component|page|button|input|toolbar|board|list/.test(t)) {
    tags.push('Frontend')
  }
  if (/doc|readme|guide|spec/.test(t)) {
    tags.push('Documentation')
  }
  if (/p0|urgent|critical|security/.test(t)) {
    tags.push('P0')
  }

  return tags.length > 0 ? tags : ['Frontend']
}

