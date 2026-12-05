import { NextRequest, NextResponse } from 'next/server'
import { withApiErrorHandling, requirePermission } from '@/lib/auth/api'
import { userCan } from '@/lib/auth/can'
import { listStockTakes, updateStockTakes } from '@/lib/inventory/stock-take.server'
import { applyStockTakeOp, type StockTake, type StockTakeOp } from '@/lib/inventory/stock-take'

export const dynamic = 'force-dynamic'

const OP_TYPES = new Set(['unit', 'unit_remove', 'add', 'set', 'unknown', 'unknown_remove', 'submit', 'reopen', 'close', 'discard'])
/** Settling a count (sending its corrections) is the approver's step. */
const MANAGER_OPS = new Set(['close'])

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApiErrorHandling(async () => {
    await requirePermission('inventory.stock_requests')
    const take = (await listStockTakes()).find(t => t.id === id)
    if (!take) return NextResponse.json({ error: 'Stock take not found' }, { status: 404 })
    return NextResponse.json({ take })
  })
}

/** PATCH { ops: StockTakeOp[] } — scans, counts and status changes, applied in order. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApiErrorHandling(async () => {
    const user = await requirePermission('inventory.stock_requests')
    const body = await req.json().catch(() => ({})) as { ops?: StockTakeOp[] }
    const ops = (Array.isArray(body.ops) ? body.ops : []).filter(op => op && OP_TYPES.has(op.type)).slice(0, 200)
    if (!ops.length) return NextResponse.json({ error: 'Nothing to save' }, { status: 400 })
    if (ops.some(op => MANAGER_OPS.has(op.type)) && !userCan(user, 'manageInventoryApprovals')) {
      return NextResponse.json({ error: 'A manager reviews and settles the count' }, { status: 403 })
    }
    const name = (user as { name?: string }).name ?? 'Staff'
    const now = new Date().toISOString()
    const take = await updateStockTakes<StockTake | null>(list => {
      const idx = list.findIndex(t => t.id === id)
      if (idx < 0) return { list, result: null }
      let next = list[idx]
      for (const op of ops) next = applyStockTakeOp(next, op, name, now)
      const copy = [...list]
      copy[idx] = next
      return { list: copy, result: next }
    })
    if (!take) return NextResponse.json({ error: 'Stock take not found' }, { status: 404 })
    return NextResponse.json({ take })
  })
}
