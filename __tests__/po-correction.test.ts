import { describe, expect, it } from 'vitest'
import { closeRemaining, correctionBlock, describeChanges, lineChangeProblem, serverLineProblem, statusAfterLines } from '@/lib/purchase/po-correction'

const line = (over: Partial<{ id: string; productName: string; qty: number; qtyReceived: number; unitPrice: number; taxRate: number }> = {}) => ({
  id: 'l1', productId: 'p1', productName: 'HP 840 G3', qty: 5, qtyReceived: 0, unitPrice: 20000, taxRate: 16, ...over,
})

describe('which orders can be corrected', () => {
  it('confirmed and part-received orders without a bill', () => {
    expect(correctionBlock({ status: 'confirmed', lines: [] }, { hasBill: false })).toBeNull()
    expect(correctionBlock({ status: 'partial', lines: [] }, { hasBill: false })).toBeNull()
  })
  it('not billed, fully received, cancelled, or still editable orders', () => {
    expect(correctionBlock({ status: 'confirmed', lines: [] }, { hasBill: true })).toMatch(/bill/)
    expect(correctionBlock({ status: 'received', lines: [] }, { hasBill: false })).toMatch(/arrived/)
    expect(correctionBlock({ status: 'cancelled', lines: [] }, { hasBill: false })).toMatch(/cancelled/)
    expect(correctionBlock({ status: 'sent', lines: [] }, { hasBill: false })).toMatch(/edited directly/)
  })
})

describe('line changes during a correction', () => {
  it('prices of lines with nothing received can change', () => {
    expect(lineChangeProblem(line(), { unitPrice: 18500 })).toBeNull()
  })
  it('received units keep their price and quantity floor', () => {
    expect(lineChangeProblem(line({ qtyReceived: 2 }), { unitPrice: 18500 })).toMatch(/keep their price/)
    expect(lineChangeProblem(line({ qtyReceived: 2 }), { qty: 1 })).toMatch(/cannot go below 2/)
    expect(lineChangeProblem(line({ qtyReceived: 2 }), { qty: 3 })).toBeNull()
  })
})

describe('history and status', () => {
  it('describes what changed', () => {
    const changes = describeChanges([line(), line({ id: 'l2', productName: 'Mouse', qty: 2, unitPrice: 500 })], [line({ unitPrice: 18500 }), line({ id: 'l3', productName: 'Bag', qty: 1, unitPrice: 900 })])
    expect(changes).toEqual([
      'HP 840 G3: unit price KES 20,000 → KES 18,500',
      'Removed Mouse (2 × KES 500)',
      'Added Bag (1 × KES 900)',
    ])
  })
  it('a part-received order whose open quantity is removed becomes received', () => {
    expect(statusAfterLines('partial', [{ qty: 2, qtyReceived: 2 }])).toBe('received')
    expect(statusAfterLines('partial', [{ qty: 3, qtyReceived: 2 }])).toBe('partial')
    expect(statusAfterLines('confirmed', [{ qty: 3, qtyReceived: 0 }])).toBe('confirmed')
  })
  it('close the rest keeps only what arrived', () => {
    expect(closeRemaining([line({ qtyReceived: 2 }), line({ id: 'l2', qtyReceived: 0 })])).toMatchObject([{ id: 'l1', qty: 2 }])
  })
})

describe('server check on saved lines', () => {
  const item = { id: 'l1', productId: 'p1', description: 'HP 840 G3', qtyOrdered: 5, qtyReceived: 2, qtyBilled: 0, unitCost: 20000, taxRate: 16 }
  const sent = (over: Record<string, unknown> = {}) => [{ id: 'l1', productId: 'p1', productName: 'HP 840 G3', qty: 5, unitPrice: 20000, taxRate: 16, ...over }]
  it('unchanged lines always save (other fields of the order)', () => {
    expect(serverLineProblem('partial', [{ ...item, qtyBilled: 2 }], sent())).toBeNull()
  })
  it('refuses price changes on received units and quantities below them', () => {
    expect(serverLineProblem('partial', [item], sent({ unitPrice: 18000 }))).toMatch(/keep their price/)
    expect(serverLineProblem('partial', [item], sent({ qty: 1 }))).toMatch(/cannot go below/)
    expect(serverLineProblem('partial', [item], sent({ qty: 3 }))).toBeNull()
  })
  it('refuses any line change on a billed order', () => {
    expect(serverLineProblem('received', [{ ...item, qtyBilled: 2 }], sent({ qty: 6 }))).toMatch(/billed/)
  })
  it('a confirmed order with nothing received can change freely', () => {
    expect(serverLineProblem('confirmed', [{ ...item, qtyReceived: 0 }], sent({ unitPrice: 18000, qty: 3 }))).toBeNull()
  })
})
