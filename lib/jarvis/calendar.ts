/**
 * Today's date and the usual report periods, in Nairobi time, written out
 * for Dia so "last week" or "last month" starts on the right day. Weeks run
 * Monday to Sunday, as in the ERP's reports. Pure.
 */

const EAT_MS = 3 * 3600_000
const DAY = 86_400_000

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** A calendar day as a UTC-midnight Date, so arithmetic ignores time zones. */
const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d))
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const add = (d: Date, n: number) => new Date(d.getTime() + n * DAY)

export type DiaPeriod = { label: string; from: string; to: string }

export function diaCalendar(now: Date = new Date()) {
  const k = new Date(now.getTime() + EAT_MS)
  const today = day(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate())
  const y = today.getUTCFullYear()
  const m = today.getUTCMonth()
  const monday = add(today, -((today.getUTCDay() + 6) % 7))
  const q = Math.floor(m / 3)
  const lastQ = q === 0 ? { y: y - 1, q: 3 } : { y, q: q - 1 }

  const periods: DiaPeriod[] = [
    { label: 'Today', from: ymd(today), to: ymd(today) },
    { label: 'Yesterday', from: ymd(add(today, -1)), to: ymd(add(today, -1)) },
    { label: 'This week (Monday to today)', from: ymd(monday), to: ymd(today) },
    { label: 'Last week (Monday to Sunday)', from: ymd(add(monday, -7)), to: ymd(add(monday, -1)) },
    { label: 'Last 7 days', from: ymd(add(today, -6)), to: ymd(today) },
    { label: 'This month', from: ymd(day(y, m, 1)), to: ymd(today) },
    { label: 'Last month', from: ymd(day(y, m - 1, 1)), to: ymd(day(y, m, 0)) },
    { label: 'Last 30 days', from: ymd(add(today, -29)), to: ymd(today) },
    { label: 'This quarter', from: ymd(day(y, q * 3, 1)), to: ymd(today) },
    { label: 'Last quarter', from: ymd(day(lastQ.y, lastQ.q * 3, 1)), to: ymd(day(lastQ.y, lastQ.q * 3 + 3, 0)) },
    { label: 'This year', from: ymd(day(y, 0, 1)), to: ymd(today) },
    { label: 'Last year', from: ymd(day(y - 1, 0, 1)), to: ymd(day(y - 1, 11, 31)) },
  ]

  return {
    today: ymd(today),
    weekday: DAYS[today.getUTCDay()],
    long: `${DAYS[today.getUTCDay()]} ${today.getUTCDate()} ${MONTHS[m]} ${y}`,
    time: `${String(k.getUTCHours()).padStart(2, '0')}:${String(k.getUTCMinutes()).padStart(2, '0')}`,
    periods,
  }
}

/** The block Dia reads at the top of every conversation turn. */
export function diaCalendarPrompt(now: Date = new Date()): string {
  const c = diaCalendar(now)
  return `Today's date:
- It is ${c.long}, ${c.time} Nairobi time (${c.today}). Use this — never your own idea of the date.
- Weeks run Monday to Sunday. Ready-made periods (from → to, both included):
${c.periods.map(p => `  - ${p.label}: ${p.from} → ${p.to}`).join('\n')}
- For "last week's report", "this month", "yesterday" and the like, use these dates and say the period in your answer (e.g. "Last week, 23–29 Nov"). For a named month or date ("in October", "since the 5th") work it out from today. Never ask the user for dates you can work out.`
}
