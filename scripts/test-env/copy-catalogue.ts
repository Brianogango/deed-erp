#!/usr/bin/env node
/**
 * Copy the CATALOGUE from the live ERP into the TEST database: tax rates,
 * categories, brands, products, product photos (their links), price lists.
 * Nothing about customers, sales, money or staff is read.
 *
 *   SOURCE_DATABASE_URL=postgres://deed_readonly:…@localhost/deed_erp \
 *   DATABASE_URL=postgres://deed_test:…@localhost/deed_erp_test \
 *   pnpm test-env:copy-catalogue
 *
 * - The live database is only read, inside a READ ONLY transaction; use a
 *   read-only database user for SOURCE_DATABASE_URL as well.
 * - It only writes to a database whose name ends in _test (scripts/test-env/guard.ts).
 * - Rows already in the test database are left alone (safe to run again).
 * - Who created/validated a product is cleared: staff accounts are not copied.
 * - Photo files themselves are copied separately (docs/test-environment.md).
 */
import 'dotenv/config'
import pg from 'pg'
import { databaseNameFromUrl } from '../../lib/env/app-env'
import { fail, requireTestTarget } from './guard'

/** Copied in this order (parents first). Nothing else is ever read. */
const CATALOGUE_TABLES = ['tax_rates', 'categories', 'brands', 'products', 'product_images', 'price_lists', 'price_list_items'] as const

/** Columns that point at staff accounts: cleared, as staff are not copied. */
const STAFF_COLUMN = /(^|_)(created_by|updated_by|validated_by|approved_by|user_id)$/

type Col = { name: string; dataType: string }

async function columns(db: pg.Client, table: string): Promise<Col[]> {
  const { rows } = await db.query(
    `SELECT column_name AS name, data_type AS "dataType" FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
    [table],
  )
  return rows as Col[]
}

/** Categories reference their parent: insert parents before children. */
function parentsFirst(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const byId = new Map(rows.map(r => [String(r.id), r]))
  const done = new Set<string>()
  const out: Record<string, unknown>[] = []
  const visit = (r: Record<string, unknown>, depth = 0) => {
    const id = String(r.id)
    if (done.has(id) || depth > 50) return
    const parent = r.parent_id ? byId.get(String(r.parent_id)) : undefined
    if (parent) visit(parent, depth + 1)
    done.add(id)
    out.push(r)
  }
  rows.forEach(r => visit(r))
  return out
}

async function copyTable(src: pg.Client, dst: pg.Client, table: string): Promise<{ read: number; added: number }> {
  const [sCols, dCols] = await Promise.all([columns(src, table), columns(dst, table)])
  if (!sCols.length) return { read: 0, added: 0 }
  if (!dCols.length) fail(`The test database has no "${table}" table — run pnpm test-env:reset first.`)
  const dTypes = new Map(dCols.map(c => [c.name, c.dataType]))
  const cols = sCols.map(c => c.name).filter(n => dTypes.has(n))
  let { rows } = await src.query(`SELECT ${cols.map(c => `"${c}"`).join(', ')} FROM "${table}"`)
  if (table === 'categories') rows = parentsFirst(rows)
  let added = 0
  const BATCH = 200
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH)
    const values: unknown[] = []
    const tuples = batch.map(row => {
      const marks = cols.map(c => {
        let v = (row as Record<string, unknown>)[c]
        if (STAFF_COLUMN.test(c)) v = null
        const t = dTypes.get(c) || ''
        if (v !== null && v !== undefined && (t === 'json' || t === 'jsonb') && typeof v !== 'string') v = JSON.stringify(v)
        values.push(v)
        return `$${values.length}`
      })
      return `(${marks.join(', ')})`
    })
    const res = await dst.query(
      `INSERT INTO "${table}" (${cols.map(c => `"${c}"`).join(', ')}) VALUES ${tuples.join(', ')} ON CONFLICT DO NOTHING`,
      values,
    )
    added += res.rowCount ?? 0
  }
  return { read: rows.length, added }
}

async function main() {
  const target = requireTestTarget()
  const sourceUrl = String(process.env.SOURCE_DATABASE_URL || '').trim()
  if (!sourceUrl) fail('Set SOURCE_DATABASE_URL to the live database (a read-only user is best).')
  console.log(`Copying the catalogue: "${databaseNameFromUrl(sourceUrl)}" (read only) → "${target.name}"`)

  const src = new pg.Client({ connectionString: sourceUrl })
  const dst = new pg.Client({ connectionString: target.url })
  await src.connect()
  await dst.connect()
  try {
    // The live side can only be read in this session, whatever the user's rights.
    await src.query('BEGIN TRANSACTION READ ONLY')
    await dst.query('BEGIN')
    for (const table of CATALOGUE_TABLES) {
      const r = await copyTable(src, dst, table)
      console.log(`  ${table.padEnd(18)} ${String(r.read).padStart(6)} read  ${String(r.added).padStart(6)} added`)
    }
    await dst.query('COMMIT')
    await src.query('ROLLBACK')
    console.log(`\n✔ Catalogue copied. Next: pnpm test-env:seed (fake customers and stock).`)
  } catch (err) {
    await dst.query('ROLLBACK').catch(() => {})
    await src.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    await src.end()
    await dst.end()
  }
}

main().catch(err => fail(err instanceof Error ? err.message : String(err)))
