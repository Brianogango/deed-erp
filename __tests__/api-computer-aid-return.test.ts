import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({ state: {} as Record<string, any> }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth/server', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u-inv', role: 'inventory_officer', name: 'Inv' } })) }))
vi.mock('@/lib/finance-audit', () => ({ writeFinancialAudit: vi.fn(async () => undefined) }))
vi.mock('@/lib/server-store', () => {
  const read = async (keys: string[]) => Object.fromEntries(keys.map(k => [k, h.state[k]]))
  return {
    loadAppState: read,
    loadAppStateForWrite: read,
    saveStoreKeys: async (entries: Record<string, string>) => { for (const [k, v] of Object.entries(entries)) h.state[k] = JSON.parse(v) },
    withAppStateKeyLock: async (_k: string, fn: () => Promise<unknown>) => fn(),
  }
})

import { GET, POST } from '@/app/api/inventory/computer-aid/route'

const post = async (body: unknown) => (await POST(new NextRequest('http://x/api/inventory/computer-aid', { method: 'POST', body: JSON.stringify(body) })))!

beforeEach(() => {
  h.state = {
    deed_products: [
      { id: 'p-lap', name: 'HP 840', sku: '840', requiresSerial: true, stockQty: 5 },
      { id: 'p-mouse', name: 'Mouse', sku: 'M1', requiresSerial: false, stockQty: 10 },
    ],
    deed_serials: [
      { id: 's1', serial: 'CA1', productId: 'p-lap', location: 'computer_aid', status: 'available' },
      { id: 's2', serial: 'WH1', productId: 'p-lap', location: 'warehouse', status: 'available' },
    ],
    deed_bulkStock: [{ productId: 'p-mouse', location: 'computer_aid', qty: 4 }],
    deed_stockMoves: [],
    deed_computerAidMovements: [],
  }
})

describe('Computer Aid → Warehouse', () => {
  it('moves serials back to the warehouse as available, sellable stock', async () => {
    const res = await post({ action: 'return', productId: 'p-lap', serialIds: ['s1'], date: '2026-11-05' })
    expect(res.status).toBe(200)
    expect(h.state.deed_serials.find((s: any) => s.id === 's1')).toMatchObject({ location: 'warehouse', status: 'available' })
    expect(h.state.deed_products.find((p: any) => p.id === 'p-lap').stockQty).toBe(6)
    expect(h.state.deed_stockMoves[0]).toMatchObject({ type: 'transfer', fromLocation: 'computer_aid', toLocation: 'warehouse', serialNumbers: ['CA1'] })
    expect(h.state.deed_computerAidMovements[0]).toMatchObject({ action: 'return', status: 'returned', qty: 1 })
  })

  it('moves quantities and refuses more than Computer Aid holds', async () => {
    expect((await post({ action: 'return', productId: 'p-mouse', qty: 5, date: '2026-11-05' })).status).toBe(409)
    expect((await post({ action: 'return', productId: 'p-mouse', qty: 3, date: '2026-11-05' })).status).toBe(200)
    const qtyAt = (loc: string) => h.state.deed_bulkStock.filter((b: any) => b.productId === 'p-mouse' && b.location === loc).reduce((s: number, b: any) => s + b.qty, 0)
    expect(qtyAt('computer_aid')).toBe(1)
    expect(qtyAt('warehouse')).toBe(3)
    expect(h.state.deed_products.find((p: any) => p.id === 'p-mouse').stockQty).toBe(13)
  })

  it('only takes serials that are at Computer Aid', async () => {
    expect((await post({ action: 'return', productId: 'p-lap', serialIds: ['s2'], date: '2026-11-05' })).status).toBe(409)
  })
})

describe('Warehouse → Computer Aid', () => {
  const laptopNotMarked = { id: 'p-dell', name: 'Dell 5490', sku: '5490', category: 'Laptops', trackingMethod: 'QUANTITY', stockQty: 2 }

  it('moves a laptop by serial even when its product is stored as QUANTITY (category decides)', async () => {
    h.state.deed_products.push(laptopNotMarked)
    h.state.deed_serials.push({ id: 's3', serial: 'DL1', productId: 'p-dell', location: 'warehouse', status: 'available' })
    const res = await post({ action: 'transfer_in', productId: 'p-dell', serialIds: ['s3'], date: '2026-12-03', condition: 'Grade A' })
    expect(res.status).toBe(200)
    expect(h.state.deed_serials.find((s: any) => s.id === 's3').location).toBe('computer_aid')
    expect(h.state.deed_computerAidMovements[0]).toMatchObject({ action: 'transfer_in', qty: 1, serialNumbers: ['DL1'] })
  })

  it('lists the laptop as serial-tracked and offers only free warehouse units', async () => {
    h.state.deed_products.push(laptopNotMarked)
    h.state.deed_serials.push(
      { id: 's3', serial: 'DL1', productId: 'p-dell', location: 'warehouse', status: 'available' },
      { id: 's4', serial: 'DL2', productId: 'p-dell', location: 'warehouse', status: 'assigned' },
    )
    const { GET } = await import('@/app/api/inventory/computer-aid/route')
    const body = await (await GET())!.json()
    expect(body.products.find((p: any) => p.id === 'p-dell').requiresSerial).toBe(true)
    expect(body.serials.map((s: any) => s.serial)).toContain('DL1')
    expect(body.serials.map((s: any) => s.serial)).not.toContain('DL2')
  })

  it('refuses a unit reserved for a sale, naming it', async () => {
    h.state.deed_serials.push({ id: 's5', serial: 'RSV1', productId: 'p-lap', location: 'warehouse', status: 'assigned' })
    const res = await post({ action: 'transfer_in', productId: 'p-lap', serialIds: ['s5'], date: '2026-12-03', condition: 'A' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('RSV1 (assigned)')
  })

  it('says how much the warehouse holds when asking for too many', async () => {
    h.state.deed_bulkStock.push({ productId: 'p-mouse', location: 'warehouse', qty: 2 })
    const res = await post({ action: 'transfer_in', productId: 'p-mouse', qty: 5, date: '2026-12-03', condition: 'New' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Only 2 of Mouse in the warehouse; you asked for 5.')
  })
})

describe('Warehouse → Computer Aid: units really move', () => {
  it('puts serials and quantities at Computer Aid, out of the warehouse', async () => {
    expect((await post({ action: 'transfer_in', productId: 'p-lap', serialIds: ['s2'], date: '2026-12-03', condition: 'A' })).status).toBe(200)
    expect(h.state.deed_serials.find((s: any) => s.id === 's2').location).toBe('computer_aid')
    expect(h.state.deed_stockMoves[0]).toMatchObject({ fromLocation: 'warehouse', toLocation: 'computer_aid' })

    h.state.deed_bulkStock.push({ productId: 'p-mouse', location: 'warehouse', qty: 6 })
    expect((await post({ action: 'transfer_in', productId: 'p-mouse', qty: 4, date: '2026-12-03', condition: 'New' })).status).toBe(200)
    const qtyAt = (loc: string) => h.state.deed_bulkStock.filter((b: any) => b.productId === 'p-mouse' && b.location === loc).reduce((s: number, b: any) => s + b.qty, 0)
    expect(qtyAt('warehouse')).toBe(2)
    expect(qtyAt('computer_aid')).toBe(8)
  })
})

describe('Computer Aid collection', () => {
  it('a collected unit leaves stock: returned to its owner, not available', async () => {
    const res = await post({ action: 'collection', productId: 'p-lap', serialIds: ['s1'], date: '2026-12-03', collectorName: 'CA', destination: 'School', releasedBy: 'Inv' })
    expect(res.status).toBe(200)
    expect(h.state.deed_serials.find((s: any) => s.id === 's1')).toMatchObject({ location: 'computer_aid_collected', status: 'returned' })
  })

  it('opening Computer Aid corrects units collected before, which still said available', async () => {
    h.state.deed_serials.push({ id: 's9', serial: 'OLD1', productId: 'p-lap', location: 'computer_aid_collected', status: 'available' })
    const res = (await GET())!
    expect(res.status).toBe(200)
    expect(h.state.deed_serials.find((s: any) => s.id === 's9').status).toBe('returned')
    expect(h.state.deed_serials.find((s: any) => s.id === 's2').status).toBe('available')
  })
})
