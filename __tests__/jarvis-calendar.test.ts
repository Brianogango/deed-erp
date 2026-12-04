import { describe, expect, it } from 'vitest'
import { diaCalendar, diaCalendarPrompt } from '@/lib/jarvis/calendar'

const period = (now: Date, label: string) => diaCalendar(now).periods.find(p => p.label.startsWith(label))

describe('Dia calendar', () => {
  // Friday 4 Dec 2026, 10:00 Nairobi.
  const fri = new Date('2026-12-04T07:00:00Z')

  it('knows today in Nairobi', () => {
    const c = diaCalendar(fri)
    expect(c.today).toBe('2026-12-04')
    expect(c.long).toBe('Friday 4 December 2026')
    expect(c.time).toBe('10:00')
  })
  it('starts last week on Monday and ends it on Sunday', () => {
    expect(period(fri, 'Last week')).toMatchObject({ from: '2026-11-23', to: '2026-11-29' })
    expect(period(fri, 'This week')).toMatchObject({ from: '2026-11-30', to: '2026-12-04' })
  })
  it('works out months, quarters and years', () => {
    expect(period(fri, 'Last month')).toMatchObject({ from: '2026-11-01', to: '2026-11-30' })
    expect(period(fri, 'Last quarter')).toMatchObject({ from: '2026-07-01', to: '2026-09-30' })
    expect(period(fri, 'Last year')).toMatchObject({ from: '2025-01-01', to: '2025-12-31' })
    expect(period(fri, 'Yesterday')).toMatchObject({ from: '2026-12-03', to: '2026-12-03' })
  })
  it('uses the Nairobi date just after midnight, not UTC', () => {
    // 00:30 Monday 7 Dec in Nairobi is still Sunday 6 Dec in UTC.
    const c = diaCalendar(new Date('2026-12-06T21:30:00Z'))
    expect(c.today).toBe('2026-12-07')
    expect(c.weekday).toBe('Monday')
    expect(period(new Date('2026-12-06T21:30:00Z'), 'Last week')).toMatchObject({ from: '2026-11-30', to: '2026-12-06' })
  })
  it('crosses into the new year', () => {
    const jan = new Date('2027-01-02T09:00:00Z')
    expect(period(jan, 'Last month')).toMatchObject({ from: '2026-12-01', to: '2026-12-31' })
    expect(period(jan, 'Last quarter')).toMatchObject({ from: '2026-10-01', to: '2026-12-31' })
  })
  it('writes the dates into the prompt', () => {
    const p = diaCalendarPrompt(fri)
    expect(p).toContain('Friday 4 December 2026')
    expect(p).toContain('Last week (Monday to Sunday): 2026-11-23 → 2026-11-29')
  })
})
