#!/usr/bin/env node
/**
 * Wipe the TEST database and rebuild it empty from prisma/schema.prisma.
 * Refuses to run unless DATABASE_URL's database name ends in "_test".
 *
 *   pnpm test-env:reset            (asks you to type the database name)
 *   pnpm test-env:reset --yes      (no question; for scripts)
 *
 * Then: pnpm test-env:copy-catalogue && pnpm test-env:seed
 */
import 'dotenv/config'
import { spawnSync } from 'node:child_process'
import readline from 'node:readline/promises'
import { requireTestTarget, fail } from './guard'

async function main() {
  const { url, name } = requireTestTarget()
  if (!process.argv.includes('--yes')) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    const typed = await rl.question(`This deletes EVERYTHING in "${name}". Type the database name to go on: `)
    rl.close()
    if (typed.trim() !== name) fail('Name did not match — nothing was changed.')
  }
  console.log(`Rebuilding "${name}" from prisma/schema.prisma…`)
  // --url: prisma.config.ts would otherwise prefer POSTGRES_URL over
  // DATABASE_URL; the reset must hit exactly the database checked above.
  const r = spawnSync('npx', ['prisma', 'db', 'push', '--force-reset', '--accept-data-loss', '--url', url], {
    stdio: 'inherit',
    env: process.env,
    shell: process.platform === 'win32',
  })
  if (r.status !== 0) fail('prisma db push failed (see above).')
  console.log(`\n✔ "${name}" is empty and up to date. Next: pnpm test-env:copy-catalogue && pnpm test-env:seed`)
}

main().catch(err => fail(err instanceof Error ? err.message : String(err)))
