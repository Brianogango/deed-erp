import { NextRequest, NextResponse } from 'next/server'
import { withApiErrorHandling, requirePermission } from '@/lib/auth/api'
import { loadAppState } from '@/lib/server-store'
import { isUUID } from '@/lib/utils'
import { markRepairInvoiceRevised, reviseRepairInvoiceInPlace } from '@/lib/repair/revise-invoice-in-place.server'

export const dynamic = 'force-dynamic'

/**
 * POST /api/repairs/[id]/revise-invoice
 *
 * After staff record the client's approval of a revised quote: when the
 * job's booked invoice is untouched (unpaid, no credit note, not sent to
 * KRA, period open) it is updated to the approved quote under the same
 * number. Otherwise it answers { revisedInPlace: false, reason } and the
 * credit-and-reissue step stays with Finance.
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApiErrorHandling(async () => {
    const actor = await requirePermission('repair.invoice.edit')
    const state = await loadAppState(['deed_repairs_v2'])
    const repairs = Array.isArray(state.deed_repairs_v2) ? state.deed_repairs_v2 as any[] : []
    const repair = repairs.find(r => r?.id === id)
    if (!repair) return NextResponse.json({ error: 'Repair not found' }, { status: 404 })
    if (!repair.quote?.approvedDate) {
      return NextResponse.json({ error: 'The revised quote has not been approved yet' }, { status: 409 })
    }
    // Approval is saved from the browser just before this call; until it
    // lands, leave the step with Finance (whose reissue revises in place too).
    if (!['approved', 'awaiting_parts'].includes(String(repair.status))) {
      return NextResponse.json({ revisedInPlace: false, reason: 'the approval has not been saved yet' })
    }
    const invoiceId = [repair.invoiceReissue?.invoiceId, repair.linkedInvoiceId, repair.invoiceId].find(v => isUUID(v))
    if (!invoiceId) return NextResponse.json({ revisedInPlace: false, reason: 'the repair has no invoice' })

    const revised = await reviseRepairInvoiceInPlace({ repair, invoiceId, actorId: actor.id, actorName: (actor as any).name ?? 'Staff' })
    if (!revised.ok) return NextResponse.json({ revisedInPlace: false, reason: revised.reason })
    await markRepairInvoiceRevised(id, revised)
    return NextResponse.json({ revisedInPlace: true, ...revised })
  })
}
