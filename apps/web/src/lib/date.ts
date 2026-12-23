export const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const

export function toLocalDateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function parseLocalDateKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  const date = new Date(y, m - 1, d)
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    return null
  }
  return date
}

export function formatDueDateTrigger(key: string): string {
  const d = parseLocalDateKey(key)
  if (!d) return 'No due date'
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export function toLocalNoonIso(key: string): string | undefined {
  const d = parseLocalDateKey(key)
  if (!d) return undefined
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0).toISOString()
}

export function isoToLocalDateKey(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return toLocalDateKey(d)
}

export function formatDueRelative(iso: string): { label: string; urgent: boolean; tooltip: string } {
  const d = new Date(iso)
  if (isNaN(d.getTime())) {
    return { label: '', urgent: false, tooltip: '' }
  }

  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const dueDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const diffDays = Math.round((todayStart.getTime() - dueDayStart.getTime()) / 86400000)

  const sameYear = d.getFullYear() === now.getFullYear()
  const monDay = d.toLocaleDateString(
    'en-US',
    sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' }
  )
  const tooltip = d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })

  if (diffDays > 0) {
    return { label: `${diffDays}d late · ${monDay}`, urgent: true, tooltip }
  }
  if (diffDays === 0) {
    return { label: 'Today', urgent: true, tooltip }
  }
  if (diffDays === -1) {
    return { label: 'Tomorrow', urgent: false, tooltip }
  }
  return { label: monDay, urgent: false, tooltip }
}
