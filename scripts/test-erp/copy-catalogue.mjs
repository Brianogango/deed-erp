#!/usr/bin/env node
/**
 * Copy the PRODUCT CATALOGUE from the live ERP into the TEST ERP
 * (docs/TEST_ERP.md), so the online store can be tried with real products.
 *
 * Copies: tax rates, categories, brands, products, product images and photos,
 * and what the store reads for stock: units available at the warehouse/shop
 * (serial, specs, accessories, price; no purchase or sale links) and bulk
 * quantities at the warehouse/shop, plus those units' test results with staff
 * names removed.
 *
 * Never copies customers, contacts, invoices, orders, payments, repairs,
 * users, settings or secrets. Re-running refreshes the copy (upsert by id).
 *
 *   cd /var/www/deed-erp-test
 *   SOURCE_DATABASE_URL='postgresql://…/deed_erp' node scripts/test-erp/copy-catalogue.mjs --dry-run
 *   SOURCE_DATABASE_URL='postgresql://…/deed_erp' node scripts/test-erp/copy-catalogue.mjs
 *
 * The TARGET is this folder's .env DATABASE_URL and must name a test database
 * (DEED_ENV=test, database name containing "test"). The live database is read
 * in a read-only transaction.
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import pg from 'pg'

const DRY = process.argv.includes('--dry-run')
const STOCK_LOCATIONS = new Set(['warehouse', 'shop'])

function readEnv(file) {
  const out = {}
  if (!existsSync(file)) return out
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const eq = t.indexOf('=')
    if (eq <= 0) continue
    let v = t.slice(eq + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    out[t.slice(0, eq).trim()] = v
  }
  return out
}
const dbName = url => String(url).replace(/[?#].*$/, '').split('/').pop() ?? ''
const fail = msg => { console.error(`copy-catalogue: ${msg}`); process.exit(1) }

// ── Which databases ─────────────────────────────────────────────────────────
const env = readEnv(resolve(process.cwd(), '.env'))
const TARGET = env.DATABASE_URL
const SOURCE = process.env.SOURCE_DATABASE_URL
if (env.DEED_ENV !== 'test') fail('run this from the test ERP folder: its .env must contain DEED_ENV=test')
if (!TARGET) fail('.env has no DATABASE_URL')
if (!/test/i.test(dbName(TARGET))) fail(`the target database "${dbName(TARGET)}" is not a test database (its name must contain "test")`)
if (!SOURCE) fail('set SOURCE_DATABASE_URL to the LIVE database (read-only use)')
if (SOURCE === TARGET || dbName(SOURCE) === dbName(TARGET)) fail('source and target are the same database')

const source = new pg.Client({ connectionString: SOURCE })
const target = new pg.Client({ connectionString: TARGET })

/** Columns both databases have for a table (the test schema may be newer or older). */
async function sharedColumns(table) {
  const q = `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`
  const [a, b] = await Promise.all([source.query(q, [table]), target.query(q, [table])])
  const inTarget = new Set(b.rows.map(r => r.column_name))
  return a.rows.map(r => r.column_name).filter(c => inTarget.has(c))
}

/** Upsert rows by id. `blank` columns are written as NULL (links to users and so on). */
async function upsert(table, rows, { blank = [] } = {}) {
  if (!rows.length) return 0
  const cols = await sharedColumns(table)
  if (!cols.includes('id')) throw new Error(`${table} has no id column`)
  const q = c => `"${c}"`
  const sql = `INSERT INTO ${table} (${cols.map(q).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})
    ON CONFLICT (id) DO UPDATE SET ${cols.filter(c => c !== 'id').map(c => `${q(c)} = EXCLUDED.${q(c)}`).join(', ')}`
  for (const row of rows) {
    await target.query(sql, cols.map(c => (blank.includes(c) ? null : (row[c] !== null && typeof row[c] === 'object' && !(row[c] instanceof Date) && !Buffer.isBuffer(row[c]) ? JSON.stringify(row[c]) : row[c]))))
  }
  return rows.length
}

async function stateKeys(keys) {
  if (!keys.length) return new Map()
  const { rows } = await source.query('SELECT key, value FROM app_state WHERE key = ANY($1)', [keys])
  return new Map(rows.map(r => [r.key, r.value]))
}
const parse = v => { try { return JSON.parse(v) } catch { return null } }

/** Staff names and ids in test records are replaced: the test ERP has no such users. */
function anonymiseStaff(value) {
  if (Array.isArray(value)) return value.map(anonymiseStaff)
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    if (/(By|To)Id$/.test(k)) out[k] = null
    else if (/(By|To)Name$/.test(k)) out[k] = v ? 'Test technician' : v
    else out[k] = anonymiseStaff(v)
  }
  return out
}

await source.connect()
await target.connect()
try {
  await source.query('BEGIN TRANSACTION READ ONLY')

  // ── Database tables ───────────────────────────────────────────────────────
  const products = (await source.query('SELECT * FROM products')).rows
  const productIds = new Set(products.map(p => p.id))
  const taxIds = [...new Set(products.map(p => p.tax_rate_id).filter(Boolean))]
  const taxRates = taxIds.length ? (await source.query('SELECT * FROM tax_rates WHERE id = ANY($1)', [taxIds])).rows : []
  const categories = (await source.query('SELECT * FROM categories')).rows
  const brands = (await source.query('SELECT * FROM brands')).rows
  const images = (await source.query('SELECT * FROM product_images')).rows.filter(i => productIds.has(i.product_id))

  // ── What the store reads for stock and photos (app_state) ──────────────────
  const photoKeys = [...productIds].map(id => `product_photos_${id}`)
  const state = await stateKeys(['deed_products', 'deed_serials', 'deed_bulkStock', 'deed_unitTests', ...photoKeys])
  const screenProducts = (parse(state.get('deed_products')) ?? []).filter(p => productIds.has(String(p?.id)))
  const units = (parse(state.get('deed_serials')) ?? [])
    .filter(s => s?.status === 'available' && STOCK_LOCATIONS.has(String(s?.location)) && productIds.has(String(s?.productId)))
    // Only what the store shows about a unit: no purchase, sale, repair or customer links.
    .map(s => ({
      id: s.id, serial: s.serial, barcode: s.barcode ?? s.serial, productId: s.productId, productName: s.productName, sku: s.sku,
      location: s.location, status: 'available', receivedDate: s.receivedDate,
      ...(s.specs ? { specs: s.specs } : {}),
      ...(Array.isArray(s.accessories) ? { accessories: s.accessories } : {}),
      ...(typeof s.salePriceOverride === 'number' ? { salePriceOverride: s.salePriceOverride } : {}),
    }))
  const unitIds = new Set(units.map(u => u.id))
  const bulk = (parse(state.get('deed_bulkStock')) ?? [])
    .filter(b => productIds.has(String(b?.productId)) && STOCK_LOCATIONS.has(String(b?.location)) && Number(b?.qty) > 0)
    .map(b => ({ productId: b.productId, location: b.location, qty: Number(b.qty) }))
  const unitTests = anonymiseStaff((parse(state.get('deed_unitTests')) ?? []).filter(t => unitIds.has(String(t?.serialId))))
  const photos = photoKeys.filter(k => state.has(k))

  await source.query('COMMIT')

  console.log(`From ${dbName(SOURCE)} (read-only) to ${dbName(TARGET)}:`)
  console.table({
    'tax rates': taxRates.length, categories: categories.length, brands: brands.length, products: products.length,
    'product images': images.length, 'product photos': photos.length, 'units in stock (warehouse/shop)': units.length,
    'bulk stock rows': bulk.length, 'unit test results': unitTests.length,
  })
  if (DRY) { console.log('Dry run: nothing written.'); process.exit(0) }

  // ── Write, all or nothing ─────────────────────────────────────────────────
  await target.query('BEGIN')
  await upsert('tax_rates', taxRates)
  // Categories: parents may come after children, so link parents in a second pass.
  await upsert('categories', categories, { blank: ['parent_id'] })
  for (const c of categories.filter(c => c.parent_id)) await target.query('UPDATE categories SET parent_id = $1 WHERE id = $2', [c.parent_id, c.id])
  await upsert('brands', brands)
  // Products: the people who created / validated them are not users of the test ERP.
  await upsert('products', products, { blank: ['created_by', 'validated_by'] })
  await upsert('product_images', images)
  const now = new Date().toISOString()
  const put = (key, value) => target.query(
    'INSERT INTO app_state (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
    [key, typeof value === 'string' ? value : JSON.stringify(value), now])
  await target.query('CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)')
  await put('deed_products', screenProducts)
  await put('deed_serials', units)
  await put('deed_bulkStock', bulk)
  await put('deed_unitTests', unitTests)
  for (const k of photos) await put(k, state.get(k))
  await target.query('COMMIT')
  console.log('Catalogue copied. Restart the test ERP so it reads it: pm2 restart deed-erp-test')
} catch (err) {
  await target.query('ROLLBACK').catch(() => {})
  await source.query('ROLLBACK').catch(() => {})
  console.error('copy-catalogue failed, nothing was written:', err instanceof Error ? err.message : err)
  process.exitCode = 1
} finally {
  await source.end().catch(() => {})
  await target.end().catch(() => {})
}
