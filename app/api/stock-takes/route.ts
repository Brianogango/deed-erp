import { NextRequest, NextResponse } from 'next/server'
import { withApiErrorHandling, requirePermission } from '@/lib/auth/api'
import { listStockTakes, updateStockTakes } from '@/lib/inventory/stock-take.server'
import type { StockTake } from '@/lib/inventory/stock-take'

export const dynamic = 'force-dynamic'

const PLACES = new Set(['warehouse', 'shop', 'repair_unit', 'pending_testing'])

/** GET /api/stock-takes — open counts and the recent finished ones. */
export async function GET() {
  return withApiErrorHandling(async () => {
    await requirePermission('inventory.stock_requests')
    const list = await listStockTakes()
    const sorted = [...list].filter(t => t.status !== 'discarded').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return NextResponse.json({ stockTakes: sorted.slice(0, 30) })
  })
}

/** POST /api/stock-takes { location, category? } — start a count. */
export async function POST(req: NextRequest) {
  return withApiErrorHandling(async () => {
    const user = await requirePermission('inventory.stock_requests')
    const body = await req.json().catch(() => ({})) as { location?: string; category?: string }
    const location = String(body.location ?? '')
    if (!PLACES.has(location)) return NextResponse.json({ error: 'Choose where you are counting' }, { status: 400 })
    const category = body.category ? String(body.category).slice(0, 60) : undefined
    const now = new Date().toISOString()
    const name = (user as { name?: string }).name ?? 'Staff'
    const result = await updateStockTakes(list => {
      // One open count per place and category: carry on with it.
      const open = list.find(t => (t.status === 'counting' || t.status === 'submitted') && t.location === location && (t.category ?? '') === (category ?? ''))
      if (open) return { list, result: { take: open, resumed: true } }
      const take: StockTake = {
        id: crypto.randomUUID(),
        ref: `ST-${now.slice(0, 10).replace(/-/g, '')}-${now.slice(11, 16).replace(':', '')}`,
        location, ...(category ? { category } : {}),
        status: 'counting',
        startedBy: name, startedById: user.id, startedAt: now,
        counts: {}, units: [], unknownCodes: [], counters: [name],
        updatedAt: now,
      }
      return { list: [take, ...list], result: { take, resumed: false } }
    })
    return NextResponse.json(result)
  })
}
