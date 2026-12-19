const AVATAR_PALETTE = [
  '#2563eb',
  '#0f766e',
  '#047857',
  '#7c3aed',
  '#be185d',
  '#4f46e5',
  '#0369a1',
  '#9333ea',
  '#c2410c',
  '#475569',
] as const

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
  const key = trimmed.toLowerCase()
  let hash = 5381
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) + hash) ^ key.charCodeAt(i)
  }
  return AVATAR_PALETTE[(hash >>> 0) % AVATAR_PALETTE.length]
}
