/**
 * Pure planners for repair part reservation / consumption stock moves.
 * Store applies the plans against live serials + bulkStock.
 */

import type { LocationId } from '@/lib/store/core'
import { inferTrackingMethod, isSerialTracking } from '@/lib/inventory-identifiers'

/**
 * Whether a repair part is taken by serial unit or by quantity. Uses the same
 * rule as the stock counts (tracking method, serial tick, category), so the
 * part is looked for where stock says it is. Using the serial tick alone made
 * QC look for quantity stock of a serial-tracked part (or the reverse) and fail.
 */
export function partTracksSerials(product: { trackingMethod?: string | null; category?: string | null; requiresSerial?: boolean | null; unit?: string | null } | undefined | null): boolean {
  if (!product) return false
  return Boolean(product.requiresSerial) || isSerialTracking(inferTrackingMethod(product))
}

type RepairPartLine = {
  productId: string
  productName: string
  qty: number
  requiresSerial: boolean
}

type StockSnapshot = {
  warehouse: number
  shop: number
  repair_unit: number
}

type ReservePlanStep =
  | {
      kind: 'transfer_bulk'
      productId: string
      productName: string
      qty: number
      from: LocationId
      to: 'repair_unit'
      reason: string
    }
  | {
      kind: 'assign_serial'
      productId: string
      productName: string
      serialId: string
      serialNumber: string
      from: LocationId
      reason: string
    }

type ConsumePlanStep =
  | {
      kind: 'consume_bulk'
      productId: string
      productName: string
      qty: number
      from: LocationId
      reason: string
    }
  | {
      kind: 'consume_serial'
      productId: string
      productName: string
      serialId: string
      serialNumber: string
      from: LocationId
      reason: string
    }

/**
 * Plan transfers into repair_unit for bulk parts, and serial assignments.
 * Serials are only planned by id list supplied by the caller (already filtered available).
 */
export function planRepairPartReserve(params: {
  repairRef: string
  lines: RepairPartLine[]
  stockFor: (productId: string) => StockSnapshot
  availableSerialsFor: (productId: string) => Array<{ id: string; serial: string; location: LocationId }>
}): { steps: ReservePlanStep[]; errors: string[] } {
  const steps: ReservePlanStep[] = []
  const errors: string[] = []
  const reason = `Parts reserved — repair ${params.repairRef}`

  for (const line of params.lines) {
    if (!line.productId || line.qty <= 0) continue

    if (line.requiresSerial) {
      const serials = params.availableSerialsFor(line.productId).slice(0, line.qty)
      if (serials.length < line.qty) {
        errors.push(`Insufficient serial stock for ${line.productName}`)
        continue
      }
      for (const s of serials) {
        steps.push({
          kind: 'assign_serial',
          productId: line.productId,
          productName: line.productName,
          serialId: s.id,
          serialNumber: s.serial,
          from: s.location,
          reason,
        })
      }
      continue
    }

    let remaining = line.qty
    const stock = params.stockFor(line.productId)
    // Prefer moving from shop/warehouse into repair_unit (not consuming yet).
    for (const loc of ['shop', 'warehouse'] as const) {
      if (remaining <= 0) break
      const available = stock[loc]
      if (available <= 0) continue
      const take = Math.min(remaining, available)
      steps.push({
        kind: 'transfer_bulk',
        productId: line.productId,
        productName: line.productName,
        qty: take,
        from: loc,
        to: 'repair_unit',
        reason,
      })
      remaining -= take
    }
    // Already sitting in repair_unit counts as reserved — no move needed.
    if (remaining > 0 && stock.repair_unit >= remaining) {
      remaining = 0
    }
    if (remaining > 0) {
      errors.push(`Insufficient stock for ${line.productName}`)
    }
  }

  return { steps, errors }
}

/**
 * Plan consumption from repair_unit first, then shop/warehouse fallback.
 */
export function planRepairPartConsume(params: {
  repairRef: string
  lines: RepairPartLine[]
  stockFor: (productId: string) => StockSnapshot
  assignedSerialsFor: (productId: string) => Array<{ id: string; serial: string; location: LocationId }>
  /**
   * Units still free in the repair unit, shop or warehouse. Used when a part was
   * picked without its serial being set aside (jobs picked before the tracking
   * fix, or stock that arrived later), so QC can still take a unit.
   */
  spareSerialsFor?: (productId: string) => Array<{ id: string; serial: string; location: LocationId }>
}): { steps: ConsumePlanStep[]; errors: string[] } {
  const steps: ConsumePlanStep[] = []
  const errors: string[] = []
  const reason = `Repair ${params.repairRef}`
  const stockCache = new Map<string, StockSnapshot>()
  const usedSerialIds = new Set<string>()

  for (const line of params.lines) {
    if (!line.productId || line.qty <= 0) continue

    let remaining = line.qty
    let stock = stockCache.get(line.productId)
    if (!stock) {
      stock = { ...params.stockFor(line.productId) }
      stockCache.set(line.productId, stock)
    }
    const takeSerials = () => {
      if (remaining <= 0) return
      const assigned = params.assignedSerialsFor(line.productId)
        .filter(s => !usedSerialIds.has(s.id))
      const order: Record<string, number> = { repair_unit: 0, shop: 1, warehouse: 2 }
      const spare = (params.spareSerialsFor?.(line.productId) ?? [])
        .filter(s => !usedSerialIds.has(s.id) && !assigned.some(a => a.id === s.id))
        .sort((a, b) => (order[a.location] ?? 9) - (order[b.location] ?? 9))
      for (const s of [...assigned, ...spare].slice(0, remaining)) {
        usedSerialIds.add(s.id)
        steps.push({
          kind: 'consume_serial',
          productId: line.productId,
          productName: line.productName,
          serialId: s.id,
          serialNumber: s.serial,
          from: s.location || 'repair_unit',
          reason,
        })
        remaining -= 1
      }
    }
    const takeQuantity = () => {
      for (const loc of ['repair_unit', 'shop', 'warehouse'] as const) {
        if (remaining <= 0) break
        const available = stock![loc]
        if (available <= 0) continue
        const take = Math.min(remaining, available)
        steps.push({
          kind: 'consume_bulk',
          productId: line.productId,
          productName: line.productName,
          qty: take,
          from: loc,
          reason,
        })
        stock![loc] -= take
        remaining -= take
      }
    }
    // Take the part the way it is tracked first, then from the other kind of
    // stock: a part can hold serial units while its product says quantity (or
    // the reverse), and QC must not stop while the part is on the shelf.
    if (line.requiresSerial) { takeSerials(); takeQuantity() } else { takeQuantity(); takeSerials() }
    if (remaining > 0) {
      const found = line.qty - remaining
      errors.push(`${line.productName}: needs ${line.qty}, found ${found} in the repair unit, shop or warehouse`)
    }
  }

  return { steps, errors }
}
