import { describe, expect, it } from 'vitest'
import { planRepairPartConsume, planRepairPartReserve } from '@/lib/inventory/repair-parts-stock'

describe('repair parts stock planners', () => {
  it('plans bulk transfer into repair_unit on reserve', () => {
    const { steps, errors } = planRepairPartReserve({
      repairRef: 'RO/1',
      lines: [{ productId: 'p1', productName: 'SSD', qty: 2, requiresSerial: false }],
      stockFor: () => ({ warehouse: 5, shop: 1, repair_unit: 0 }),
      availableSerialsFor: () => [],
    })
    expect(errors).toHaveLength(0)
    expect(steps).toEqual([
      {
        kind: 'transfer_bulk',
        productId: 'p1',
        productName: 'SSD',
        qty: 1,
        from: 'shop',
        to: 'repair_unit',
        reason: 'Parts reserved — repair RO/1',
      },
      {
        kind: 'transfer_bulk',
        productId: 'p1',
        productName: 'SSD',
        qty: 1,
        from: 'warehouse',
        to: 'repair_unit',
        reason: 'Parts reserved — repair RO/1',
      },
    ])
  })

  it('consumes from repair_unit before shop/warehouse', () => {
    const { steps, errors } = planRepairPartConsume({
      repairRef: 'RO/1',
      lines: [{ productId: 'p1', productName: 'SSD', qty: 2, requiresSerial: false }],
      stockFor: () => ({ warehouse: 10, shop: 10, repair_unit: 2 }),
      assignedSerialsFor: () => [],
    })
    expect(errors).toHaveLength(0)
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({ kind: 'consume_bulk', from: 'repair_unit', qty: 2 })
  })
})

describe('repair parts: serial or quantity follows stock tracking', () => {
  it('treats a part as serial when its tracking method or category says so, not only the tick', async () => {
    const { partTracksSerials } = await import('@/lib/inventory/repair-parts-stock')
    expect(partTracksSerials({ trackingMethod: 'SERIAL', requiresSerial: false })).toBe(true)
    expect(partTracksSerials({ category: 'Laptops' })).toBe(true)
    expect(partTracksSerials({ trackingMethod: 'QUANTITY', category: 'RAM' })).toBe(false)
    expect(partTracksSerials(undefined)).toBe(false)
  })

  it('QC takes a free unit when the part was picked without its serial being set aside', async () => {
    const { planRepairPartConsume } = await import('@/lib/inventory/repair-parts-stock')
    const plan = planRepairPartConsume({
      repairRef: 'REP-1',
      lines: [{ productId: 'ssd', productName: 'SSD 256GB', qty: 1, requiresSerial: true }],
      stockFor: () => ({ warehouse: 1, shop: 0, repair_unit: 0 }),
      assignedSerialsFor: () => [],
      spareSerialsFor: () => [{ id: 's1', serial: 'SN1', location: 'warehouse' }],
    })
    expect(plan.errors).toEqual([])
    expect(plan.steps).toMatchObject([{ kind: 'consume_serial', serialId: 's1', from: 'warehouse' }])
  })

  it('prefers units already set aside for the repair', async () => {
    const { planRepairPartConsume } = await import('@/lib/inventory/repair-parts-stock')
    const plan = planRepairPartConsume({
      repairRef: 'REP-1',
      lines: [{ productId: 'ssd', productName: 'SSD 256GB', qty: 1, requiresSerial: true }],
      stockFor: () => ({ warehouse: 1, shop: 0, repair_unit: 1 }),
      assignedSerialsFor: () => [{ id: 'a1', serial: 'SNA', location: 'repair_unit' }],
      spareSerialsFor: () => [{ id: 's1', serial: 'SN1', location: 'warehouse' }],
    })
    expect(plan.steps).toMatchObject([{ serialId: 'a1', from: 'repair_unit' }])
  })

  it('says how many units it found when there are none', async () => {
    const { planRepairPartConsume } = await import('@/lib/inventory/repair-parts-stock')
    const plan = planRepairPartConsume({
      repairRef: 'REP-1',
      lines: [{ productId: 'ssd', productName: 'SSD 256GB', qty: 2, requiresSerial: true }],
      stockFor: () => ({ warehouse: 0, shop: 0, repair_unit: 0 }),
      assignedSerialsFor: () => [],
      spareSerialsFor: () => [{ id: 's1', serial: 'SN1', location: 'shop' }],
    })
    expect(plan.errors[0]).toBe('SSD 256GB: needs 2, found 1 in the repair unit, shop or warehouse')
  })
})

describe('QC takes the part from whichever stock holds it', () => {
  it('a quantity part with only serial units on the shelf', async () => {
    const { planRepairPartConsume } = await import('@/lib/inventory/repair-parts-stock')
    const plan = planRepairPartConsume({
      repairRef: 'REP-2',
      lines: [{ productId: 'bat', productName: 'Battery', qty: 1, requiresSerial: false }],
      stockFor: () => ({ warehouse: 0, shop: 0, repair_unit: 0 }),
      assignedSerialsFor: () => [],
      spareSerialsFor: () => [{ id: 'b1', serial: 'BAT1', location: 'warehouse' }],
    })
    expect(plan.errors).toEqual([])
    expect(plan.steps).toMatchObject([{ kind: 'consume_serial', serialId: 'b1' }])
  })

  it('a serial part with only quantity stock', async () => {
    const { planRepairPartConsume } = await import('@/lib/inventory/repair-parts-stock')
    const plan = planRepairPartConsume({
      repairRef: 'REP-2',
      lines: [{ productId: 'ram', productName: 'RAM 8GB', qty: 2, requiresSerial: true }],
      stockFor: () => ({ warehouse: 5, shop: 0, repair_unit: 1 }),
      assignedSerialsFor: () => [],
      spareSerialsFor: () => [],
    })
    expect(plan.errors).toEqual([])
    expect(plan.steps).toMatchObject([{ kind: 'consume_bulk', qty: 1, from: 'repair_unit' }, { kind: 'consume_bulk', qty: 1, from: 'warehouse' }])
  })

  it('the serial tick alone still counts as serial', async () => {
    const { partTracksSerials } = await import('@/lib/inventory/repair-parts-stock')
    expect(partTracksSerials({ trackingMethod: 'QUANTITY', requiresSerial: true })).toBe(true)
  })
})
