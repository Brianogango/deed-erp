import { describe, expect, it } from 'vitest'
import {
  applyStockTakeOp, expectedAtPlace, readStockTakeScan, stockTakeProgress, stockTakeResults, summariseResults, type StockTake,
} from '@/lib/inventory/stock-take'

const products = [
  { id: 'p-840', name: 'HP EliteBook 840 G5', sku: 'HP840G5', barcode: '1111', category: 'laptops', requiresSerial: true, trackingMethod: 'SERIAL', isActive: true },
  { id: 'p-bat', name: 'Lenovo L480 Battery', sku: 'L480BAT', barcode: '2222', category: 'parts', trackingMethod: 'QUANTITY', isActive: true },
  { id: 'p-cab', name: 'Type-C Cable', sku: 'TC1M', barcode: '3333', category: 'accessories', trackingMethod: 'QUANTITY', isActive: true },
  { id: 'p-zero', name: 'Out of stock thing', sku: 'ZERO', barcode: '4444', category: 'parts', trackingMethod: 'QUANTITY', isActive: true },
]
const serials = [
  { id: 's1', serial: '5CG001', barcode: '5CG001', productId: 'p-840', location: 'shop', status: 'available' },
  { id: 's2', serial: '5CG002', barcode: '5CG002', productId: 'p-840', location: 'shop', status: 'available' },
  { id: 's3', serial: '5CG003', barcode: 'DEED-0003', productId: 'p-840', location: 'warehouse', status: 'available' },
  { id: 's4', serial: '5CG004', barcode: '5CG004', productId: 'p-840', location: 'customer', status: 'sold', soldDate: '2026-11-02T10:00:00Z' },
]
const bulkStock = [
  { productId: 'p-bat', location: 'shop', qty: 15 },
  { productId: 'p-cab', location: 'warehouse', qty: 40 },
  { productId: 'p-zero', location: 'shop', qty: 0 },
]
const blank = (over: Partial<StockTake> = {}): StockTake => ({
  id: 't', ref: 'ST-1', location: 'shop', status: 'counting', startedBy: 'Ann', startedById: 'u', startedAt: 'x',
  counts: {}, units: [], unknownCodes: [], counters: ['Ann'], updatedAt: 'x', ...over,
})

describe('what a count expects', () => {
  it('lists only products with stock at the place', () => {
    const rows = expectedAtPlace({ location: 'shop', products, serials, bulkStock })
    expect(rows.map(r => [r.productId, r.expected])).toEqual([['p-840', 2], ['p-bat', 15]])
    expect(rows[0].expectedUnits.map(u => u.serial)).toEqual(['5CG001', '5CG002'])
  })
  it('narrows to a category', () => {
    expect(expectedAtPlace({ location: 'shop', category: 'parts', products, serials, bulkStock }).map(r => r.productId)).toEqual(['p-bat'])
  })
})

describe('reading a scan', () => {
  const read = (code: string) => readStockTakeScan({ code, location: 'shop', products, serials })
  it('a serial sticker is that unit', () => {
    expect(read('5cg001')).toMatchObject({ kind: 'unit', serialId: 's1' })
  })
  it('a unit label barcode finds the unit too', () => {
    expect(read('DEED-0003')).toMatchObject({ kind: 'unit', serialId: 's3', problem: { type: 'wrong_place', bookedTo: 'warehouse' } })
  })
  it('a sold unit is flagged', () => {
    expect(read('5CG004')).toMatchObject({ kind: 'unit', problem: { type: 'gone', status: 'sold' } })
  })
  it('a quantity product barcode or SKU counts one', () => {
    expect(read('2222')).toMatchObject({ kind: 'quantity', productId: 'p-bat' })
    expect(read('l480bat')).toMatchObject({ kind: 'quantity', productId: 'p-bat' })
  })
  it('a serial product barcode asks for the unit sticker', () => {
    expect(read('1111')).toMatchObject({ kind: 'needs_serial', productId: 'p-840' })
  })
  it('anything else is unknown', () => {
    expect(read('9999')).toMatchObject({ kind: 'unknown', code: '9999' })
  })
})

describe('counting', () => {
  it('scanning the same unit twice counts it once', () => {
    let t = blank()
    t = applyStockTakeOp(t, { type: 'unit', serialId: 's1', serial: '5CG001', productId: 'p-840' }, 'Ann', 'a')
    t = applyStockTakeOp(t, { type: 'unit', serialId: 's1', serial: '5CG001', productId: 'p-840' }, 'Ann', 'b')
    expect(t.units).toHaveLength(1)
  })
  it('adds, sets and clears quantities', () => {
    let t = blank()
    t = applyStockTakeOp(t, { type: 'add', productId: 'p-bat', qty: 1 }, 'Ann', 'a')
    t = applyStockTakeOp(t, { type: 'add', productId: 'p-bat', qty: 1 }, 'Bo', 'a')
    expect(t.counts['p-bat']).toBe(2)
    expect(t.counters).toEqual(['Ann', 'Bo'])
    t = applyStockTakeOp(t, { type: 'set', productId: 'p-bat', qty: 12 }, 'Ann', 'a')
    expect(t.counts['p-bat']).toBe(12)
    t = applyStockTakeOp(t, { type: 'set', productId: 'p-bat', qty: null }, 'Ann', 'a')
    expect(t.counts['p-bat']).toBeUndefined()
  })
  it('stops changing once finished, until reopened', () => {
    let t = applyStockTakeOp(blank(), { type: 'submit' }, 'Ann', 'a')
    expect(applyStockTakeOp(t, { type: 'add', productId: 'p-bat', qty: 1 }, 'Ann', 'a').counts).toEqual({})
    t = applyStockTakeOp(t, { type: 'reopen' }, 'Ann', 'a')
    expect(applyStockTakeOp(t, { type: 'add', productId: 'p-bat', qty: 1 }, 'Ann', 'a').counts['p-bat']).toBe(1)
    const closed = applyStockTakeOp(t, { type: 'close', outcome: { adjustments: 0, transfers: 0, writeOffs: 0 } }, 'Mgr', 'a')
    expect(applyStockTakeOp(closed, { type: 'discard' }, 'Mgr', 'a').status).toBe('closed')
  })
})

describe('results', () => {
  it('names missing units, short and over counts, and wrong-place units', () => {
    const take = blank({
      counts: { 'p-bat': 12, 'p-cab': 2 },
      units: [
        { serialId: 's1', serial: '5CG001', productId: 'p-840', at: 'a', by: 'Ann' },
        { serialId: 's3', serial: '5CG003', productId: 'p-840', at: 'a', by: 'Ann' },
      ],
    })
    const expected = expectedAtPlace({ location: 'shop', products, serials, bulkStock })
    const { rows, problems } = stockTakeResults({ take, expected, products, serials })
    const by = Object.fromEntries(rows.map(r => [r.productId, r]))
    expect(by['p-840']).toMatchObject({ expected: 2, counted: 1, diff: -1 })
    expect(by['p-840'].missingUnits.map(u => u.serial)).toEqual(['5CG002'])
    expect(by['p-bat']).toMatchObject({ expected: 15, counted: 12, diff: -3 })
    expect(by['p-cab']).toMatchObject({ expected: 0, counted: 2, diff: 2 })
    expect(problems).toEqual([expect.objectContaining({ serialId: 's3', type: 'wrong_place', detail: 'warehouse' })])
    expect(summariseResults(rows, problems)).toMatchObject({ short: 2, over: 1, unitsMissing: 1, problems: 1 })
  })
  it('a quantity product never counted is left alone', () => {
    const expected = expectedAtPlace({ location: 'shop', products, serials, bulkStock })
    const { rows } = stockTakeResults({ take: blank(), expected, products, serials })
    expect(rows.find(r => r.productId === 'p-bat')).toMatchObject({ counted: null, diff: 0 })
    expect(stockTakeProgress(blank({ counts: { 'p-bat': 3 } }), expected)).toEqual({ checked: 1, total: 2 })
  })
})
