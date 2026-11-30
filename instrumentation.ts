/**
 * Runs once when each server worker starts (Next.js instrumentation hook).
 * Production workers build their read-model caches before PM2 sends them
 * traffic (lib/warmup.server.ts). Set DEED_WARMUP=0 to skip.
 */
export async function register() {
  // The import must sit inside this check so the edge build leaves it out.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // The test copy and the live ERP never share a database: refuse to start
    // on the wrong one (lib/env/app-env.ts).
    const { databaseEnvProblem, isTestEnv, storageEnvProblem } = await import('./lib/env/app-env')
    const problem = databaseEnvProblem() ?? storageEnvProblem()
    if (problem) {
      console.error(`[startup] REFUSING TO START: ${problem}`)
      process.exit(1)
    }
    if (isTestEnv()) console.warn('[startup] TEST ENVIRONMENT — no real email, SMS or WhatsApp; M-Pesa is the sandbox.')
    const { startWarmup } = await import('./lib/warmup.server')
    startWarmup()
  }
}
