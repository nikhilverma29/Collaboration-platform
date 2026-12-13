export function getInitials(name?: string): string {
  const trimmed = name?.trim()
  if (!trimmed) return '?'
  return (
    trimmed
      .split(/\s+/)
      .map((n) => n[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?'
  )
}

export function getAvatarColor(name?: string): string {
  const trimmed = name?.trim()
  if (!trimmed) return 'var(--surface-active)'
  const hue = trimmed.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360
  return `oklch(0.58 0.17 ${hue})`
}
