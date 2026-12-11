import * as React from 'react'
import { cn } from '../../lib/utils'
import { Calendar, calendarMonthLabel, parseCalendarDay } from './calendar'

function displayDate(value: string): string {
  const date = parseCalendarDay(value)
  if (!date) return ''
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export type DatePickerProps = {
  id?: string
  value: string
  onChange: (value: string) => void
  min?: string
  max?: string
  placeholder?: string
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

/** Field + popover calendar. Value is a local day as `YYYY-MM-DD`. */
export function DatePicker({
  id,
  value,
  onChange,
  min,
  max,
  placeholder = 'Choose a date',
  disabled = false,
  className,
  'aria-label': ariaLabel = 'Date',
}: DatePickerProps) {
  const root = React.useRef<HTMLDivElement>(null)
  const [open, setOpen] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const label = value ? displayDate(value) : placeholder
  const selected = parseCalendarDay(value)

  return (
    <div className={cn('la-date-picker', className)} ref={root}>
      <button
        id={id}
        type="button"
        className={cn('la-date-picker-trigger', !value && 'is-placeholder')}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{label}</span>
        <svg
          className="la-date-picker-icon"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
          <path d="M8 3.5v3M16 3.5v3M3.5 10h17" />
        </svg>
      </button>
      {open ? (
        <div
          className="la-date-picker-popover"
          role="dialog"
          aria-label={selected ? calendarMonthLabel(selected) : 'Choose a date'}
        >
          <Calendar
            value={value || undefined}
            min={min}
            max={max}
            onChange={(next) => {
              onChange(next)
              setOpen(false)
            }}
          />
        </div>
      ) : null}
    </div>
  )
}
