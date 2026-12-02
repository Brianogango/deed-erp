import { describe, expect, it } from 'vitest'
import { consignmentSerialFromNotes, expectedReceiptSerials, serialMismatch } from '@/lib/inventory/consignment'
import { consignmentPurchaseOrderBody } from '@/lib/inventory/consignment-server'

const device = {
  serialNumber: '5CG7281XYZ', assetId: 'LH-0091', vendorId: 'v1', vendorName: 'Laptop Hub',
  receivedAt: '2026-09-20', accessories: ['Charger'], conditionGrade: 'A',
}

describe('vendor device serial reaches the goods receipt', () => {
  it('puts the serial on the purchase-order line, with condition and accessories', () => {
    const body = consignmentPurchaseOrderBody({ device, productId: 'p1', productName: 'HP EliteBook 840 G5', price: 42000, date: '2026-09-29' })
    expect(body.lines[0]).toMatchObject({ qty: 1, importedSerials: ['5CG7281XYZ'] })
    expect(body.lines[0].specs).toBe('Condition: A · with charger')
  })

  it('pre-fills the receipt from the order line', () => {
    expect(expectedReceiptSerials({ importedSerials: ['5CG7281XYZ'], qtyExpected: 1 }, { notes: '', lineCount: 1 })).toEqual(['5CG7281XYZ'])
  })

  it('reads the serial from the notes of orders raised before this change', () => {
    const notes = consignmentPurchaseOrderBody({ device, productId: 'p1', productName: 'x', price: 1, date: '2026-09-29' }).notes
    expect(consignmentSerialFromNotes(notes)).toBe('5CG7281XYZ')
    expect(consignmentSerialFromNotes('Consignment purchase — SN ABC123. Receive this serial on the GRN.')).toBe('ABC123')
    expect(expectedReceiptSerials({ qtyExpected: 1 }, { notes, lineCount: 1 })).toEqual(['5CG7281XYZ'])
  })

  it('leaves ordinary orders alone', () => {
    expect(consignmentSerialFromNotes('Restock for December')).toBeNull()
    expect(expectedReceiptSerials({ qtyExpected: 3 }, { notes: 'Consignment purchase — SN X1, held', lineCount: 1 })).toEqual([])
    expect(expectedReceiptSerials({ qtyExpected: 1 }, { notes: 'Consignment purchase — SN X1, held', lineCount: 2 })).toEqual([])
  })

  it('flags a swapped machine, ignoring letter case', () => {
    expect(serialMismatch(['5CG7281XYZ'], ['5cg7281xyz'])).toEqual({ missing: [], unexpected: [] })
    expect(serialMismatch(['5CG7281XYZ'], ['5CG0000AAA'])).toEqual({ missing: ['5CG7281XYZ'], unexpected: ['5CG0000AAA'] })
    expect(serialMismatch([], ['ANY'])).toEqual({ missing: [], unexpected: [] })
  })
})
