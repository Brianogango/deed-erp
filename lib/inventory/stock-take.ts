/**
 * Stock take by scanning. Pure rules shared by the screen and the server.
 *
 * - A count is for one place (and optionally one category).
 * - Serial sticker: that unit is found. Scanning it again changes nothing.
 * - Product barcode / SKU of a quantity product: +1 (or the total typed).
 * - A serial-tracked product's own barcode cannot say which unit it is, so
 *   it asks for the serial sticker instead.
 * - A unit booked to another place, or already sold / written off, is flagged
 *   as a problem; it is never counted silently.
 * - Codes the system does not know are kept to look into.
 */
import { codesEqual, normalizeScanCode } from '@/lib/barcode-scan'
import { inferTrackingMethod, isSerialTracking, isStockTracked } from '@/lib/inventory-identifiers'

export type StockTakeStatus = 'counting' | 'submitted' | 'closed' | 'discarded'

export type StockTakeUnit = { serialId: string; serial: string; productId: string; at: string; by: string }

export type StockTake = {
  id: string
  ref: string
  location: string
  category?: string
  status: StockTakeStatus
  startedBy: string
  startedById: string
  startedAt: string
  /** Quantity products: productId → counted. */
  counts: Record<string, number>
  /** Serial units scanned here. */
  units: StockTakeUnit[]
  unknownCodes: Array<{ code: string; at: string; by: string }>
  counters: string[]
  submittedAt?: string
  submittedBy?: string
  closedAt?: string
  closedBy?: string
  /** What was sent when it was closed. */
  outcome?: { adjustments: number; transfers: number; writeOffs: number; notes?: string }
  updatedAt: string
}

export type StockTakeOp =
  | { type: 'unit'; serialId: string; serial: string; productId: string }
  | { type: 'unit_remove'; serialId: string }
  | { type: 'add'; productId: string; qty: number }
  | { type: 'set'; productId: string; qty: number | null }
  | { type: 'unknown'; code: string }
  | { type: 'unknown_remove'; code: string }
  | { type: 'submit' }
  | { type: 'reopen' }
  | { type: 'close'; outcome: StockTake['outcome'] }
  | { type: 'discard' }

/** Apply one change. Returns the same object when nothing changed. */
export function applyStockTakeOp(take: StockTake, op: StockTakeOp, by: string, at: string): StockTake {
  const done = take.status === 'closed' || take.status === 'discarded'
  if (done) return take
  const counting = take.status === 'counting'
  const touch = (next: Partial<StockTake>): StockTake => ({
    ...take, ...next, updatedAt: at,
    counters: take.counters.includes(by) ? take.counters : [...take.counters, by],
  })
  switch (op.type) {
    case 'unit':
      if (!counting || take.units.some(u => u.serialId === op.serialId)) return take
      return touch({ units: [...take.units, { serialId: op.serialId, serial: op.serial, productId: op.productId, at, by }] })
    case 'unit_remove':
      if (!counting) return take
      return touch({ units: take.units.filter(u => u.serialId !== op.serialId) })
    case 'add': {
      if (!counting) return take
      const qty = Math.max(0, Math.floor((take.counts[op.productId] ?? 0) + op.qty))
      return touch({ counts: { ...take.counts, [op.productId]: qty } })
    }
    case 'set': {
      if (!counting) return take
      const counts = { ...take.counts }
      if (op.qty === null || !Number.isFinite(op.qty)) delete counts[op.productId]
      else counts[op.productId] = Math.max(0, Math.floor(op.qty))
      return touch({ counts })
    }
    case 'unknown': {
      const code = normalizeScanCode(op.code)
      if (!counting || !code || take.unknownCodes.some(c => codesEqual(c.code, code))) return take
      return touch({ unknownCodes: [...take.unknownCodes, { code, at, by }] })
    }
    case 'unknown_remove':
      return touch({ unknownCodes: take.unknownCodes.filter(c => !codesEqual(c.code, op.code)) })
    case 'submit':
      if (!counting) return take
      return touch({ status: 'submitted', submittedAt: at, submittedBy: by })
    case 'reopen':
      if (take.status !== 'submitted') return take
      return touch({ status: 'counting', submittedAt: undefined, submittedBy: undefined })
    case 'close':
      return touch({ status: 'closed', closedAt: at, closedBy: by, outcome: op.outcome })
    case 'discard':
      return touch({ status: 'discarded' })
  }
}

// ── What the system expects at the place ─────────────────────────────────────

type ProductLike = {
  id: string; name: string; sku?: string; barcode?: string; category?: string; isActive?: boolean
  trackingMethod?: string; requiresSerial?: boolean; unit?: string
}
type SerialLike = { id: string; serial: string; barcode?: string; intakeTag?: string; productId: string; productName?: string; location: string; status: string; soldDate?: string }
type BulkLike = { productId: string; location: string; qty: number }

/** Statuses of a unit that is physically ours on a shelf somewhere. */
const ON_HAND = new Set(['available', 'assigned', 'under_repair', 'refurbishment', 'reconfiguration', 'in_stock'])

export const isSerialProduct = (p: ProductLike | undefined) => !!p && isSerialTracking(inferTrackingMethod({
  trackingMethod: p.trackingMethod as never, category: p.category, requiresSerial: p.requiresSerial, unit: p.unit,
}))

const isStocked = (p: ProductLike) => isStockTracked(inferTrackingMethod({
  trackingMethod: p.trackingMethod as never, category: p.category, requiresSerial: p.requiresSerial, unit: p.unit,
}))

export type ExpectedRow = {
  productId: string
  name: string
  serialTracked: boolean
  expected: number
  /** Serial units booked to this place. */
  expectedUnits: Array<{ serialId: string; serial: string }>
}

/** Products with stock at the place (and in the category), with what is expected. */
export function expectedAtPlace(input: {
  location: string
  category?: string
  products: ProductLike[]
  serials: SerialLike[]
  bulkStock: BulkLike[]
}): ExpectedRow[] {
  const unitsByProduct = new Map<string, Array<{ serialId: string; serial: string }>>()
  for (const s of input.serials) {
    if (s.location !== input.location || !ON_HAND.has(s.status)) continue
    const list = unitsByProduct.get(s.productId) ?? []
    list.push({ serialId: s.id, serial: s.serial })
    unitsByProduct.set(s.productId, list)
  }
  const bulk = new Map<string, number>()
  for (const b of input.bulkStock) if (b.location === input.location) bulk.set(b.productId, (bulk.get(b.productId) ?? 0) + (Number(b.qty) || 0))

  const rows: ExpectedRow[] = []
  for (const p of input.products) {
    if (p.isActive === false || !isStocked(p)) continue
    if (input.category && p.category !== input.category) continue
    const serialTracked = isSerialProduct(p)
    const units = serialTracked ? unitsByProduct.get(p.id) ?? [] : []
    const expected = serialTracked ? units.length : Math.max(0, bulk.get(p.id) ?? 0)
    if (expected <= 0) continue
    rows.push({ productId: p.id, name: p.name, serialTracked, expected, expectedUnits: units })
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name))
}

// ── Reading a scan ───────────────────────────────────────────────────────────

export type ScanResult =
  | { kind: 'unit'; serialId: string; serial: string; productId: string; productName: string; problem?: { type: 'wrong_place'; bookedTo: string } | { type: 'gone'; status: string } }
  | { kind: 'quantity'; productId: string; productName: string }
  | { kind: 'needs_serial'; productId: string; productName: string }
  | { kind: 'unknown'; code: string }

export function readStockTakeScan(input: {
  code: string
  location: string
  products: ProductLike[]
  serials: SerialLike[]
}): ScanResult {
  const code = normalizeScanCode(input.code)
  if (!code) return { kind: 'unknown', code: '' }
  // A unit's sticker first: its serial, its label barcode or its intake tag.
  const units = input.serials.filter(s => codesEqual(s.serial, code) || codesEqual(s.barcode, code) || codesEqual(s.intakeTag, code))
  // Prefer the unit that is ours and here, then ours anywhere.
  const unit = units.find(s => ON_HAND.has(s.status) && s.location === input.location)
    ?? units.find(s => ON_HAND.has(s.status))
    ?? units[0]
  if (unit) {
    const productName = input.products.find(p => p.id === unit.productId)?.name ?? unit.productName ?? 'Unit'
    const base = { kind: 'unit' as const, serialId: unit.id, serial: unit.serial, productId: unit.productId, productName }
    if (!ON_HAND.has(unit.status)) return { ...base, problem: { type: 'gone', status: unit.status } }
    if (unit.location !== input.location) return { ...base, problem: { type: 'wrong_place', bookedTo: unit.location } }
    return base
  }
  const product = input.products.find(p => p.isActive !== false && (codesEqual(p.barcode, code) || codesEqual(p.sku, code)))
    ?? input.products.find(p => codesEqual(p.barcode, code) || codesEqual(p.sku, code))
  if (product) {
    return isSerialProduct(product)
      ? { kind: 'needs_serial', productId: product.id, productName: product.name }
      : { kind: 'quantity', productId: product.id, productName: product.name }
  }
  return { kind: 'unknown', code }
}

// ── Results ──────────────────────────────────────────────────────────────────

export type ResultRow = {
  productId: string
  name: string
  serialTracked: boolean
  expected: number
  /** null: not counted (quantity product never scanned or typed). */
  counted: number | null
  diff: number
  missingUnits: Array<{ serialId: string; serial: string }>
}

export type UnitProblem = { serialId: string; serial: string; productId: string; productName: string; type: 'wrong_place' | 'gone'; detail: string }

export function stockTakeResults(input: {
  take: Pick<StockTake, 'counts' | 'units' | 'location'>
  expected: ExpectedRow[]
  products: ProductLike[]
  serials: SerialLike[]
}): { rows: ResultRow[]; problems: UnitProblem[] } {
  const { take } = input
  const productName = (id: string) => input.products.find(p => p.id === id)?.name ?? 'Product'
  const serialById = new Map(input.serials.map(s => [s.id, s]))
  const scannedIds = new Set(take.units.map(u => u.serialId))
  const rows = new Map<string, ResultRow>()

  for (const e of input.expected) {
    if (e.serialTracked) {
      // Units booked elsewhere are problems (moved here or not), not part of this count.
      const missingUnits = e.expectedUnits.filter(u => !scannedIds.has(u.serialId))
      const here = e.expectedUnits.length - missingUnits.length
      rows.set(e.productId, { productId: e.productId, name: e.name, serialTracked: true, expected: e.expected, counted: here, diff: here - e.expected, missingUnits })
    } else {
      const counted = take.counts[e.productId] ?? null
      rows.set(e.productId, { productId: e.productId, name: e.name, serialTracked: false, expected: e.expected, counted, diff: counted === null ? 0 : counted - e.expected, missingUnits: [] })
    }
  }
  // Found but not expected here.
  for (const [productId, counted] of Object.entries(take.counts)) {
    if (rows.has(productId)) continue
    rows.set(productId, { productId, name: productName(productId), serialTracked: false, expected: 0, counted, diff: counted, missingUnits: [] })
  }
  const problems: UnitProblem[] = []
  for (const u of take.units) {
    const s = serialById.get(u.serialId)
    if (s && !ON_HAND.has(s.status)) {
      problems.push({ serialId: u.serialId, serial: u.serial, productId: u.productId, productName: productName(u.productId), type: 'gone', detail: `recorded as ${s.status.replace(/_/g, ' ')}${s.soldDate ? ` on ${s.soldDate.slice(0, 10)}` : ''}` })
      continue
    }
    if (s && s.location !== take.location) {
      problems.push({ serialId: u.serialId, serial: u.serial, productId: u.productId, productName: productName(u.productId), type: 'wrong_place', detail: s.location })
      continue
    }
    if (!rows.has(u.productId)) {
      rows.set(u.productId, { productId: u.productId, name: productName(u.productId), serialTracked: true, expected: 0, counted: 0, diff: 0, missingUnits: [] })
    }
  }
  return { rows: [...rows.values()].sort((a, b) => a.name.localeCompare(b.name)), problems }
}

export function summariseResults(rows: ResultRow[], problems: UnitProblem[]) {
  return {
    matched: rows.filter(r => r.counted !== null && r.diff === 0 && !r.missingUnits.length).length,
    short: rows.filter(r => r.diff < 0).length,
    over: rows.filter(r => r.diff > 0).length,
    notCounted: rows.filter(r => r.counted === null).length,
    unitsMissing: rows.reduce((n, r) => n + r.missingUnits.length, 0),
    problems: problems.length,
  }
}

/** Products and units checked so far, for the progress bar. */
export function stockTakeProgress(take: Pick<StockTake, 'counts' | 'units'>, expected: ExpectedRow[]) {
  const unitProducts = new Set(take.units.map(u => u.productId))
  const checked = expected.filter(e => e.serialTracked ? unitProducts.has(e.productId) : take.counts[e.productId] !== undefined).length
  return { checked, total: expected.length }
}
