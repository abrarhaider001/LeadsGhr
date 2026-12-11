import * as React from 'react'
import { cn } from '../../lib/utils'

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const

function parseDay(value: string | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year!, month! - 1, day!)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatDay(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function monthLabel(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

function buildCells(month: Date): (Date | null)[] {
  const first = startOfMonth(month)
  const startPad = first.getDay()
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cells: (Date | null)[] = Array.from({ length: startPad }, () => null)
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(new Date(month.getFullYear(), month.getMonth(), day))
  }
  while (cells.length % 7 !== 0) cells.push(null)
  return cells
}

export type CalendarProps = {
  value?: string
  onChange?: (value: string) => void
  min?: string
  max?: string
  className?: string
  /** Controlled visible month as YYYY-MM-01; defaults from value or today. */
  month?: string
  onMonthChange?: (month: string) => void
}

/** Month grid calendar. Values are local calendar days as `YYYY-MM-DD`. */
export function Calendar({
  value,
  onChange,
  min,
  max,
  className,
  month: monthProp,
  onMonthChange,
}: CalendarProps) {
  const selected = parseDay(value)
  const minDate = parseDay(min)
  const maxDate = parseDay(max)
  const today = React.useMemo(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate())
  }, [])
  const [internalMonth, setInternalMonth] = React.useState(() =>
    startOfMonth(selected ?? today),
  )
  const month = monthProp ? startOfMonth(parseDay(monthProp) ?? today) : internalMonth

  function setMonth(next: Date) {
    const normalized = startOfMonth(next)
    if (onMonthChange) onMonthChange(formatDay(normalized))
    else setInternalMonth(normalized)
  }

  // Sync the visible month only when the selected value string changes — not on every
  // render (parseDay returns a new Date each time, which would lock month navigation).
  React.useEffect(() => {
    if (monthProp) return
    const next = parseDay(value)
    if (next) setInternalMonth(startOfMonth(next))
  }, [monthProp, value])

  const cells = buildCells(month)

  function isDisabled(date: Date): boolean {
    if (minDate && date < minDate) return true
    if (maxDate && date > maxDate) return true
    return false
  }

  return (
    <div className={cn('la-calendar', className)} role="application" aria-label="Calendar">
      <div className="la-calendar-nav">
        <button
          type="button"
          className="la-calendar-nav-btn"
          aria-label="Previous month"
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
        >
          <span aria-hidden="true">‹</span>
        </button>
        <p className="la-calendar-month">{monthLabel(month)}</p>
        <button
          type="button"
          className="la-calendar-nav-btn"
          aria-label="Next month"
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
        >
          <span aria-hidden="true">›</span>
        </button>
      </div>
      <div className="la-calendar-weekdays" aria-hidden="true">
        {WEEKDAYS.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <div className="la-calendar-grid" role="grid" aria-label={monthLabel(month)}>
        {cells.map((date, index) =>
          date ? (
            <button
              key={formatDay(date)}
              type="button"
              role="gridcell"
              className={cn(
                'la-calendar-day',
                sameDay(date, today) && 'is-today',
                selected && sameDay(date, selected) && 'is-selected',
              )}
              aria-selected={selected ? sameDay(date, selected) : false}
              aria-current={sameDay(date, today) ? 'date' : undefined}
              disabled={isDisabled(date)}
              onClick={() => onChange?.(formatDay(date))}
            >
              {date.getDate()}
            </button>
          ) : (
            <span key={`empty-${index}`} className="la-calendar-day is-empty" />
          ),
        )}
      </div>
    </div>
  )
}

export { formatDay as formatCalendarDay, parseDay as parseCalendarDay, monthLabel as calendarMonthLabel }
