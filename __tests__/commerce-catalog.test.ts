import { describe, expect, it } from 'vitest'
import { isSellableUnit, maskSerial, retailPrice, stockByLocation, unitPassport } from '@/lib/commerce/catalog'
import type { UnitTest } from '@/lib/inventory/unit-tests'

const test = (o: Partial<UnitTest>): UnitTest => ({
  id: 't1', serialId: 's1', serialNumber: 'PF1ABC7F2', productId: 'p1', productName: 'ThinkPad T480', number: 1,
  status: 'completed', isLaptop: true, startedAt: '2026-11-24T08:00:00Z', completedAt: '2026-11-24T09:00:00Z',
  checks: [
    { itemId: 'keyboard', label: 'Keyboard & touchpad', short: 'Keys', result: 'pass' },
    { itemId: 'display', label: 'Display', short: 'Display', result: 'pass' },
    { itemId: 'av', label: 'Webcam, mic & speakers', short: 'Cam', result: 'na' },
  ],
  batteryHealth: 91, storageHealth: 98, grade: 'A', installs: {}, spec: {},
  issues: [{ id: 'i1', text: 'One faint mark on the lid', severity: 'cosmetic' }],
  ...o,
} as UnitTest)

describe('commerce catalogue', () => {
  it('counts sellable stock per collection point, ignoring units not ready to sell', () => {
    const serials = [
      { productId: 'p1', status: 'available', location: 'warehouse' },
      { productId: 'p1', status: 'available', location: 'shop' },
      { productId: 'p1', status: 'available', location: 'pending_testing' },
      { productId: 'p1', status: 'sold', location: 'customer' },
      { productId: 'p2', status: 'available', location: 'warehouse' },
    ]
    expect(stockByLocation('p1', true, serials, [])).toEqual({ warehouse: 1, shop: 1, total: 2 })
    expect(stockByLocation('p3', false, [], [{ productId: 'p3', location: 'shop', qty: 4 }, { productId: 'p3', location: 'vendor', qty: 9 }])).toEqual({ warehouse: 0, shop: 4, total: 4 })
  })

  it('builds the unit passport from the latest bench test, with a masked serial', () => {
    const p = unitPassport({ id: 's1', serial: 'PF1ABC7F2', productId: 'p1', status: 'available', location: 'warehouse' }, [test({})], 37500)!
    expect(p.serial).toBe('••7F2')
    expect(p.grade).toBe('A')
    expect(p.batteryHealth).toBe(91)
    expect([p.checksPassed, p.checksTotal]).toEqual([2, 2])
    expect(p.cosmeticNotes).toEqual(['One faint mark on the lid'])
    expect(p.price).toBe(37500)
  })

  it('uses the unit price set after reconfiguration, and never passports an unsellable unit', () => {
    expect(unitPassport({ id: 's1', serial: 'X1', productId: 'p1', status: 'available', location: 'shop', salePriceOverride: 39500 }, [], 37500)!.price).toBe(39500)
    expect(unitPassport({ id: 's1', serial: 'X1', productId: 'p1', status: 'sold', location: 'customer' }, [], 37500)).toBeNull()
    expect(isSellableUnit({ status: 'available', location: 'repair_unit' })).toBe(false)
  })

  it('prices from the first positive retail candidate and masks short serials', () => {
    expect(retailPrice(0, null, '41000')).toBe(41000)
    expect(retailPrice(undefined, -1)).toBeNull()
    expect(maskSerial('AB')).toBe('•••')
  })
})
