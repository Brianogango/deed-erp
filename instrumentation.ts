/**
 * Runs once when each server worker starts (Next.js instrumentation hook).
 * Production workers build their read-model caches before PM2 sends them
 * traffic (lib/warmup.server.ts). Set DEED_WARMUP=0 to skip.
 *
 * The test ERP (DEED_ENV=test) refuses to start unless every database address
 * names a test database, so it can never open the live one (lib/deed-env.ts).
 */
export async function register() {
  // The import must sit inside this check so the edge build leaves it out.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { testDatabaseProblem } = await import('./lib/deed-env')
    const problem = testDatabaseProblem()
    if (problem) {
      console.error(`[deed-env] ${problem}. Refusing to start.`)
      process.exit(1)
    }
    const { startWarmup } = await import('./lib/warmup.server')
    startWarmup()
  }
}
