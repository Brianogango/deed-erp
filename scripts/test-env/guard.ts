/**
 * Every test-environment script starts here: it only ever writes to a
 * database whose name ends in "_test", and never to the database it copies
 * from. See docs/test-environment.md.
 */
import { DATABASE_URL_KEYS, databaseNameFromUrl, isTestDatabaseName } from '../../lib/env/app-env'

export function requireTestTarget(): { url: string; name: string } {
  const url = String(process.env.DATABASE_URL || '').trim()
  const name = databaseNameFromUrl(url)
  if (!url) fail('DATABASE_URL is not set. Point it at the test database (e.g. …/deed_erp_test).')
  if (!isTestDatabaseName(name)) {
    fail(`DATABASE_URL points at "${name || 'an unnamed database'}". These scripts only write to a database whose name ends in _test.`)
  }
  // The app (and prisma.config.ts) also read these: none may point elsewhere.
  for (const key of DATABASE_URL_KEYS) {
    const other = String(process.env[key] || '').trim()
    if (other && !isTestDatabaseName(databaseNameFromUrl(other))) fail(`${key} points at "${databaseNameFromUrl(other)}". Every database address must be a _test database here.`)
  }
  const source = String(process.env.SOURCE_DATABASE_URL || '').trim()
  if (source && databaseNameFromUrl(source) === name) fail('SOURCE_DATABASE_URL and DATABASE_URL are the same database.')
  return { url, name }
}

export function fail(message: string): never {
  console.error(`\n✖ ${message}\n`)
  process.exit(1)
}
