import { Sun, Moon } from 'lucide-react'
import { useUIStore } from '@/stores/ui-store'
import type { Theme } from '@/stores/ui-store'

/**
 * Theme options — deliberately limited to Light and Dark.
 * System has been removed to keep Syncra's visual model explicit.
 * See: ui-store.ts → Theme type.
 */
const OPTIONS: { value: Theme; icon: React.ElementType; label: string }[] = [
  { value: 'light', icon: Sun,  label: 'Light' },
  { value: 'dark',  icon: Moon, label: 'Dark'  },
]

/**
 * ThemeSelector
 *
 * Two rendering modes:
 *  - default (no props)    : labelled pill group — used in account/preferences menus
 *  - compact               : icon-only toggle — used in compact contexts (auth screens, etc.)
 */
interface ThemeSelectorProps {
  /** When true, renders as 2 icon-only buttons without text labels */
  compact?: boolean
  onSelect?: () => void
}

export function ThemeSelector({ compact = false, onSelect }: ThemeSelectorProps) {
  const { theme, setTheme } = useUIStore()

  const handleSelect = (value: Theme) => {
    setTheme(value)
    onSelect?.()
  }

  if (compact) {
    return (
      <div
        role="group"
        aria-label="Theme preference"
        className="theme-selector-group compact"
      >
        {OPTIONS.map(({ value, icon: Icon, label }) => {
          const isActive = theme === value
          return (
            <button
              key={value}
              type="button"
              onClick={() => handleSelect(value)}
              title={label}
              aria-label={label}
              aria-pressed={isActive}
              className={`theme-selector-btn compact${isActive ? ' active' : ''}`}
            >
              <Icon size={13} strokeWidth={isActive ? 2 : 1.5} />
            </button>
          )
        })}
      </div>
    )
  }

  // Full labelled version — used in account/preference menus and auth screens
  return (
    <div
      role="group"
      aria-label="Theme preference"
      className="theme-selector-group"
    >
      {OPTIONS.map(({ value, icon: Icon, label }) => {
        const isActive = theme === value
        return (
          <button
            key={value}
            type="button"
            onClick={() => handleSelect(value)}
            title={label}
            aria-pressed={isActive}
            className={`theme-selector-btn${isActive ? ' active' : ''}`}
          >
            <Icon size={13} strokeWidth={isActive ? 2 : 1.5} />
            {label}
          </button>
        )
      })}
    </div>
  )
}
