/**
 * Which ERP this is: the live one, or the test copy used to try the online
 * store (DEED_ENV=test, see docs/TEST_ERP.md).
 *
 * The test copy must never reach a real customer: email, SMS and WhatsApp
 * are refused there unless the recipient is on TEST_MESSAGES_ALLOWED_TO
 * (comma-separated phone numbers and email addresses, e.g. your own). Pure,
 * safe on the server and in the browser (the banner reads NEXT_PUBLIC_DEED_ENV).
 */

export function isTestErp(): boolean {
  return process.env.DEED_ENV === 'test' || process.env.NEXT_PUBLIC_DEED_ENV === 'test'
}

/** Kenyan-aware digits: 0712… / +254712… / 254712… → 254712… */
function phoneKey(v: string): string {
  let d = v.replace(/\D/g, '')
  if (d.startsWith('0') && d.length >= 9) d = `254${d.slice(1)}`
  else if (d.length === 9) d = `254${d}`
  return d
}

function allowList(): Set<string> {
  return new Set(
    String(process.env.TEST_MESSAGES_ALLOWED_TO ?? '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .map(s => (s.includes('@') ? s.toLowerCase() : phoneKey(s))),
  )
}

/**
 * Why a message may not be sent from this ERP, or null when it may. On the
 * live ERP always null. On the test copy every recipient must be allowed.
 */
export function testMessageBlock(recipients: string | string[] | null | undefined): string | null {
  if (!isTestErp()) return null
  const list = (Array.isArray(recipients) ? recipients : String(recipients ?? '').split(','))
    .map(s => s.trim())
    .filter(Boolean)
  if (!list.length) return 'Test ERP: no recipient'
  const allowed = allowList()
  const blocked = list.filter(r => !allowed.has(r.includes('@') ? r.toLowerCase() : phoneKey(r)))
  return blocked.length
    ? `Test ERP: messages to ${blocked.join(', ')} are not sent (add them to TEST_MESSAGES_ALLOWED_TO to allow)`
    : null
}

/**
 * On the test ERP, every database address the app may use must name a test
 * database (its name contains "test"). Returns the problem, or null when safe.
 * A database address already set in the server's environment wins over .env,
 * so without this a test copy could quietly open the live database.
 */
export function testDatabaseProblem(env: Record<string, string | undefined> = process.env): string | null {
  if (env.DEED_ENV !== 'test') return null
  const names = ['deed_erp_POSTGRES_URL', 'POSTGRES_URL', 'DATABASE_URL']
  const set = names.filter(n => env[n])
  if (!set.length) return 'Test ERP: no database address set'
  for (const n of set) {
    const db = String(env[n]).replace(/[?#].*$/, '').split('/').pop() ?? ''
    if (!/test/i.test(db)) return `Test ERP: ${n} points at database "${db}", which is not a test database (its name must contain "test")`
  }
  return null
}
