import type { Project, Task } from '@/types'

/**
 * Derive a fallback uppercase project prefix from a project name
 * matching the backend deriveProjectKey rules.
 */
export function deriveProjectPrefix(projectName?: string): string {
  const trimmed = projectName?.trim()
  if (!trimmed) return 'SYN'

  const prefixPart = trimmed.split(/[—–]/)[0] ?? trimmed
  const words = prefixPart.match(/[A-Za-z]+/g) ?? []

  let base = ''
  if (words.length >= 3) {
    base = words
      .slice(0, 5)
      .map((w) => w[0]!.toUpperCase())
      .join('')
  } else if (words.length >= 1) {
    base = words[0]!.slice(0, 3).toUpperCase()
  }

  if (base.length < 2) {
    base = trimmed.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase()
  }

  return base.length >= 2 ? base.slice(0, 6) : 'SYN'
}

export function getTaskPrefix(
  task: Pick<Task, 'projectKey' | 'project'>,
  project?: Pick<Project, 'name' | 'key'> | null
): string {
  const explicitKey = task.project?.key ?? task.projectKey ?? project?.key
  if (explicitKey && explicitKey.trim().length > 0) {
    return explicitKey.trim().toUpperCase()
  }
  const name = project?.name ?? task.project?.name
  return deriveProjectPrefix(name)
}

export function formatTaskCode(
  task: Pick<Task, 'id' | 'seqId' | 'projectKey' | 'project'>,
  project?: Pick<Project, 'name' | 'key'> | null
): string {
  const prefix = getTaskPrefix(task, project)
  const suffix = task.seqId != null ? String(task.seqId) : task.id.slice(-6).toUpperCase()
  return `${prefix}-${suffix}`
}

export function parseTaskCode(rawCode: string): { prefix: string; token: string } | null {
  const cleaned = rawCode.trim().replace(/^#/, '').toUpperCase()
  const match = /^([A-Z][A-Z0-9]{1,5})-([A-Z0-9]{1,6})$/.exec(cleaned)
  if (!match) return null
  return { prefix: match[1]!, token: match[2]! }
}
