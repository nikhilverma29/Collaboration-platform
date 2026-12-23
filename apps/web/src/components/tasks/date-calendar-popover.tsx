import { useState, useMemo } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { WEEKDAY_LABELS, toLocalDateKey, parseLocalDateKey } from '@/lib/date'

export interface DateCalendarPopoverProps {
  /** Local YYYY-MM-DD date key (empty string when unset) */
  value: string
  /** Called with local YYYY-MM-DD date key, or '' when cleared */
  onSelect: (dateKey: string) => void
  className?: string
}

export function DateCalendarPopover({ value, onSelect, className }: DateCalendarPopoverProps) {
  const [viewMonth, setViewMonth] = useState<{ year: number; month: number }>(() => {
    const base = parseLocalDateKey(value) ?? new Date()
    return { year: base.getFullYear(), month: base.getMonth() }
  })

  const todayKey = toLocalDateKey(new Date())

  const calendarDays = useMemo(() => {
    const firstDayOfWeek = new Date(viewMonth.year, viewMonth.month, 1).getDay()
    const cells: Array<{ key: string; date: Date; day: number; inMonth: boolean }> = []
    for (let i = 0; i < 42; i++) {
      const date = new Date(viewMonth.year, viewMonth.month, 1 - firstDayOfWeek + i)
      cells.push({
        key: toLocalDateKey(date),
        date,
        day: date.getDate(),
        inMonth: date.getMonth() === viewMonth.month,
      })
    }
    return cells
  }, [viewMonth.year, viewMonth.month])

  const viewMonthLabel = new Date(viewMonth.year, viewMonth.month, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  })

  const shiftMonth = (delta: number) => {
    setViewMonth((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1)
      return { year: next.getFullYear(), month: next.getMonth() }
    })
  }

  const rootClassName = className
    ? `modal-picker-popover modal-date-popover ${className}`
    : 'modal-picker-popover modal-date-popover'

  return (
    <div
      className={rootClassName}
      role="dialog"
      aria-label="Choose due date"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="modal-date-header">
        <button
          type="button"
          className="modal-date-nav-btn"
          aria-label="Previous month"
          onClick={() => shiftMonth(-1)}
        >
          <ChevronLeft size={14} strokeWidth={2} />
        </button>
        <span className="modal-date-title">{viewMonthLabel}</span>
        <button
          type="button"
          className="modal-date-nav-btn"
          aria-label="Next month"
          onClick={() => shiftMonth(1)}
        >
          <ChevronRight size={14} strokeWidth={2} />
        </button>
      </div>

      <div className="modal-date-weekdays" aria-hidden="true">
        {WEEKDAY_LABELS.map((label) => (
          <span key={label} className="modal-date-weekday">{label}</span>
        ))}
      </div>

      <div className="modal-date-grid">
        {calendarDays.map((cell) => {
          const isToday = cell.key === todayKey
          const isSelected = cell.key === value
          return (
            <button
              key={cell.key}
              type="button"
              aria-label={cell.date.toLocaleDateString('en-US', {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
                year: 'numeric',
              })}
              aria-pressed={isSelected}
              className={`modal-date-day${cell.inMonth ? '' : ' outside'}${isToday ? ' today' : ''}${isSelected ? ' selected' : ''}`}
              onClick={() => {
                setViewMonth({ year: cell.date.getFullYear(), month: cell.date.getMonth() })
                onSelect(cell.key)
              }}
            >
              {cell.day}
            </button>
          )
        })}
      </div>

      <div className="modal-date-footer">
        <button
          type="button"
          className="modal-date-action"
          onClick={() => onSelect(todayKey)}
        >
          Today
        </button>
        <button
          type="button"
          className="modal-date-action"
          disabled={!value}
          onClick={() => onSelect('')}
        >
          Clear
        </button>
      </div>
    </div>
  )
}
