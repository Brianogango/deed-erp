/**
 * Deed Commerce catalogue — what the online store reads from the ERP.
 *
 * The ERP stays the source of truth: the store asks for products, the
 * retail (walk-in) price, where each one can be collected, and — for
 * serial-tracked machines — the exact units with their test record (the
 * "unit passport"). Cost, supplier and reseller prices never leave here.
 *
 * Pure: the routes load the data and pass it in.
 */
import type { UnitTest } from '@/lib/inventory/unit-tests'
import { latestFinishedTest } from '@/lib/inventory/unit-tests'

/** Places a customer can collect from, in the order the store shows them. */
export const COMMERCE_LOCATIONS = ['warehouse', 'shop'] as const
export type CommerceLocation = typeof COMMERCE_LOCATIONS[number]

export interface CommerceSerial {
  id: string
  serial: string
  productId: string
  status: string
  location: string
  specs?: string
  accessories?: string[]
  salePriceOverride?: number
}

export interface UnitPassport {
  unitId: string
  /** Only the last characters; the full serial is for the receipt and warranty. */
  serial: string
  location: CommerceLocation
  price: number
  grade: 'A' | 'B' | 'C' | null
  batteryHealth: number | null
  storageHealth: number | null
  checksPassed: number
  checksTotal: number
  checks: { label: string; result: 'pass' | 'fail' | 'na' | null }[]
  cosmeticNotes: string[]
  testedAt: string | null
  specs: string | null
  accessories: string[]
}

export const maskSerial = (serial: string) => {
  const s = String(serial || '').trim()
  return s.length <= 3 ? '•••' : `••${s.slice(-3)}`
}

const isCommerceLocation = (l: string): l is CommerceLocation => (COMMERCE_LOCATIONS as readonly string[]).includes(l)

/** A unit the store may sell: available, at a place customers can collect from. */
export function isSellableUnit(s: Pick<CommerceSerial, 'status' | 'location'>): boolean {
  return String(s.status || '').toLowerCase() === 'available' && isCommerceLocation(s.location)
}

/** Sellable quantity per collection location for one product. */
export function stockByLocation(
  productId: string,
  serialTracked: boolean,
  serials: Pick<CommerceSerial, 'productId' | 'status' | 'location'>[],
  bulk: { productId: string; location: string; qty: number }[],
): Record<CommerceLocation, number> & { total: number } {
  const out = { warehouse: 0, shop: 0, total: 0 }
  if (serialTracked) {
    for (const s of serials) if (s.productId === productId && isSellableUnit(s)) out[s.location as CommerceLocation]++
  } else {
    for (const b of bulk) if (b.productId === productId && isCommerceLocation(b.location)) out[b.location] += Math.max(0, Number(b.qty) || 0)
  }
  out.total = out.warehouse + out.shop
  return out
}

/** The unit passport, built from the latest finished bench test for the serial. */
export function unitPassport(serial: CommerceSerial, tests: UnitTest[], listPrice: number): UnitPassport | null {
  if (!isSellableUnit(serial)) return null
  const t = latestFinishedTest(tests, serial.id)
  const checks = (t?.checks ?? []).map(c => ({ label: c.label, result: c.result }))
  const applicable = checks.filter(c => c.result !== 'na' && c.result !== null)
  const override = Number(serial.salePriceOverride)
  return {
    unitId: serial.id,
    serial: maskSerial(serial.serial),
    location: serial.location as CommerceLocation,
    price: Number.isFinite(override) && override > 0 ? override : listPrice,
    grade: t?.grade ?? null,
    batteryHealth: t?.batteryHealth ?? null,
    storageHealth: t?.storageHealth ?? null,
    checksPassed: applicable.filter(c => c.result === 'pass').length,
    checksTotal: applicable.length,
    checks,
    cosmeticNotes: (t?.issues ?? []).filter(i => i.severity === 'cosmetic').map(i => i.text),
    testedAt: t?.completedAt ?? null,
    specs: serial.specs?.trim() || null,
    accessories: Array.isArray(serial.accessories) ? serial.accessories : [],
  }
}

/** Retail price for the store: the ERP's selling (walk-in) price, never the reseller price. */
export function retailPrice(...candidates: unknown[]): number | null {
  for (const c of candidates) {
    const n = Number(c)
    if (Number.isFinite(n) && n > 0) return Math.round(n * 100) / 100
  }
  return null
}
