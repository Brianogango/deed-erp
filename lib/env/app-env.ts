/**
 * Which copy of the ERP this is: the live one, or the test copy the
 * e-commerce site is tested against (erp-test.…, database deed_erp_test).
 *
 * APP_ENV=test (server) / NEXT_PUBLIC_APP_ENV=test (screens) marks the test
 * copy. The two must never touch each other's data, so:
 *   - the test copy only starts on a database whose name ends in "_test";
 *   - a live (production) build refuses to start on a "_test" database;
 *   - the test copy sends no real email, SMS or WhatsApp, and M-Pesa is
 *     always the Safaricom sandbox.
 *
 * Pure (no server-only imports): shared by the startup check, the screens
 * and the test-environment scripts.
 */

export type AppEnv = 'test' | 'live'

export function appEnv(env: Record<string, string | undefined> = process.env): AppEnv {
  const v = String(env.APP_ENV || env.NEXT_PUBLIC_APP_ENV || '').trim().toLowerCase()
  return v === 'test' || v === 'staging' ? 'test' : 'live'
}

export const isTestEnv = (env?: Record<string, string | undefined>) => appEnv(env) === 'test'

/** The database name in a postgres URL ("deed_erp_test"), or '' when it cannot be read. */
export function databaseNameFromUrl(url: string | undefined | null): string {
  const raw = String(url ?? '').trim()
  if (!raw) return ''
  try {
    const u = new URL(raw)
    return decodeURIComponent(u.pathname.replace(/^\//, '')).split('/')[0] ?? ''
  } catch {
    const m = raw.match(/\/([^/?#]+)(?:[?#].*)?$/)
    return m ? decodeURIComponent(m[1]) : ''
  }
}

export const isTestDatabaseName = (name: string) => /_test$/i.test(name.trim())

/** Every setting the app reads a database address from. */
export const DATABASE_URL_KEYS = ['DATABASE_URL', 'POSTGRES_URL', 'deed_erp_POSTGRES_URL', 'REPORTING_DATABASE_URL'] as const

/**
 * The startup check: null when this process may use these databases, else
 * why not. Development machines (NODE_ENV not production) may use any
 * database unless they say they are the test copy.
 */
export function databaseEnvProblem(env: Record<string, string | undefined> = process.env): string | null {
  const set = DATABASE_URL_KEYS
    .map(key => ({ key, url: String(env[key] ?? '').trim() }))
    .filter(x => x.url)
  if (!set.length) return null // nothing to protect; the app reports the missing URL itself
  for (const { key, url } of set) {
    const name = databaseNameFromUrl(url)
    const testDb = isTestDatabaseName(name)
    if (isTestEnv(env) && !testDb) {
      return `APP_ENV=test but ${key} points at "${name || 'an unnamed database'}". The test copy only runs on databases whose name ends in _test (e.g. deed_erp_test).`
    }
    if (!isTestEnv(env) && env.NODE_ENV === 'production' && testDb) {
      return `This is a live build but ${key} points at the test database "${name}". Set APP_ENV=test for the test copy, or point the live app at the live database.`
    }
  }
  return null
}

/**
 * Stored files (lib/infra/object-store.ts): the blob store defaults to the
 * live folder (/var/lib/deed-erp/blobs), so the test copy must name its own,
 * and every storage folder it uses must say "test" in its path.
 */
export function storageEnvProblem(env: Record<string, string | undefined> = process.env): string | null {
  if (!isTestEnv(env)) return null
  const blob = String(env.BLOB_STORE_DIR ?? '').trim()
  if (!blob) return 'APP_ENV=test needs its own BLOB_STORE_DIR (e.g. /var/lib/deed-erp-test/blobs); the default is the live folder.'
  for (const key of ['BLOB_STORE_DIR', 'UPLOADS_DIR', 'OBJECT_STORE_DIR'] as const) {
    const dir = String(env[key] ?? '').trim()
    if (dir && !/test/i.test(dir)) return `APP_ENV=test but ${key} is "${dir}". Test storage folders must have "test" in their path so they can never be the live ones.`
  }
  return null
}

