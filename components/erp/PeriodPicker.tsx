'use client'

import { PERIODS, periodOf, periodRange } from '@/lib/finance/period-range'

/**
 * Pick a run of days: one tap for Today … This year, or type From and To.
 * Dates are YYYY-MM-DD in local time; the screen decides what falls in them.
 */
export function PeriodPicker({ from, to, onChange, label = 'Period' }: {
  from: string
  to: string
  onChange: (range: { from: string; to: string }) => void
  label?: string
}) {
  const active = periodOf(from, to)
  const today = periodRange('today').to
  const setFrom = (v: string) => { if (v) onChange({ from: v, to: to && v > to ? v : to }) }
  const setTo = (v: string) => { if (v) onChange({ from: from && v < from ? v : from, to: v }) }
  return (
    <div className="period-picker" role="group" aria-label={label}>
      <div className="period-picker__chips">
        {PERIODS.map(p => (
          <button key={p.id} type="button" aria-pressed={active === p.id}
            className={`period-picker__chip${active === p.id ? ' is-on' : ''}`}
            onClick={() => onChange(periodRange(p.id))}>{p.label}</button>
        ))}
      </div>
      <div className="period-picker__dates">
        <label><span>From</span><input type="date" className="form-input" value={from} max={today} onChange={e => setFrom(e.target.value)} /></label>
        <label><span>To</span><input type="date" className="form-input" value={to} max={today} onChange={e => setTo(e.target.value)} /></label>
      </div>
    </div>
  )
}
