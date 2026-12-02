import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { withApiErrorHandling, requirePermission } from '@/lib/auth/api'
import { resolveRouteParams, type RouteParams } from '@/lib/route-params'
import { applyAdvancesToBill, supplierCreditOpen } from '@/lib/purchase/vendor-advance.server'

export const dynamic = 'force-dynamic'

/**
 * Use the money paid in advance on this bill's purchase order to settle the
 * bill (Dr Payables / Cr Advances to Suppliers). Called after a bill from a
 * prepaid order is confirmed; safe to call again (only what is open is used).
 *
 * { includeSupplierCredit: true } also uses the supplier's credit from paying
 * earlier bills by more than they owed (the bill's "Apply supplier credit").
 */
export async function POST(request: Request, { params }: { params: RouteParams<{ id: string }> }) {
  return withApiErrorHandling(async () => {
    const actor = await requirePermission('invoices.manage')
    const { id } = await resolveRouteParams(params)
    const body = await request.json().catch(() => ({})) as { includeSupplierCredit?: unknown }
    const result = await applyAdvancesToBill(id, actor.id, { includeSupplierCredit: body.includeSupplierCredit === true })
    return NextResponse.json({ ok: true, ...result })
  })
}

/** GET: the credit this bill's supplier has from earlier overpayments. */
export async function GET(_request: Request, { params }: { params: RouteParams<{ id: string }> }) {
  return withApiErrorHandling(async () => {
    await requirePermission('invoices.manage')
    const { id } = await resolveRouteParams(params)
    const bill = await prisma.invoice.findUnique({ where: { id }, select: { clientId: true, documentType: true } })
    if (!bill || bill.documentType !== 'vendor_bill') return NextResponse.json({ supplierCredit: 0 })
    return NextResponse.json({ supplierCredit: await supplierCreditOpen(prisma, bill.clientId) })
  })
}
