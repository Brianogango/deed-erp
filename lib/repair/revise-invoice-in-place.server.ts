import 'server-only'

/**
 * Update a repair's posted invoice to the quote the client just re-approved,
 * keeping the same invoice (lib/repair/invoice-reissue.ts revisableInPlaceProblem).
 *
 * The lines and totals are replaced, the old ledger entry is reversed and the
 * invoice booked again under the same number (ensureInvoiceBooked), and the
 * sale order follows the approved quote. Callers fall back to the
 * credit-and-reissue route when this says no.
 */
import prisma from '@/lib/prisma'
import { isUUID } from '@/lib/utils'
import { checkFiscalLock } from '@/lib/fiscal-lock.server'
import { calcSaleOrderTotalsFromPersistedLines } from '@/lib/sales/line-calc'
import { writeFinancialAudit } from '@/lib/finance-audit'
import { loadAppStateForWrite, saveStoreKeys, withAppStateKeyLock } from '@/lib/server-store'
import { approvedQuoteOrderItems, etimsWasSent, revisableInPlaceProblem } from '@/lib/repair/invoice-reissue'

type RepairLike = {
  id: string
  ref?: string
  quote?: { lines?: any[]; subtotal?: unknown; tax?: unknown; total?: unknown } | null
  saleOrderId?: string
  linkedSaleOrderId?: string
}

/** Why this invoice cannot be updated in place, or null when it can. */
export async function invoiceRevisableInPlace(invoiceId: string | null | undefined): Promise<string | null> {
  if (!isUUID(invoiceId)) return 'the invoice was not found'
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId! },
    select: {
      documentType: true, status: true, amountPaid: true, invoiceDate: true,
      etimsTransmissionStatus: true, etimsInvoiceNumber: true, etimsTransmittedAt: true,
      _count: { select: { creditNotes: true } },
    },
  })
  if (!invoice) return 'the invoice was not found'
  const [livePayments, lock] = await Promise.all([
    prisma.paymentAllocation.count({ where: { invoiceId: invoiceId!, payment: { isVoided: false } } })
      .then(async n => n + await prisma.payment.count({ where: { invoiceId: invoiceId!, isVoided: false } })),
    checkFiscalLock(invoice.invoiceDate),
  ])
  return revisableInPlaceProblem({
    amountPaid: Number(invoice.amountPaid),
    livePayments,
    creditNotes: invoice._count.creditNotes,
    etimsSent: etimsWasSent(invoice),
    fiscalLocked: !lock.ok,
    isCustomerInvoice: invoice.documentType === 'customer_invoice',
    cancelled: ['cancelled', 'voided'].includes(String(invoice.status)),
  })
}

export type InPlaceRevision =
  | { ok: true; invoiceId: string; invoiceNumber: string; previousTotal: number; total: number; lines: Array<{ description: string; qty: number; unitPrice: number; taxRate: number; subtotal: number; productId?: string }> }
  | { ok: false; reason: string }

export async function reviseRepairInvoiceInPlace(input: {
  repair: RepairLike
  invoiceId: string
  actorId: string | null
  actorName: string
}): Promise<InPlaceRevision> {
  const problem = await invoiceRevisableInPlace(input.invoiceId)
  if (problem) return { ok: false, reason: problem }
  const { repair } = input

  const quoteProductIds = (repair.quote?.lines ?? []).map(l => l?.productId).filter((v: unknown) => isUUID(v))
  const productIds = new Set((await prisma.product.findMany({ where: { id: { in: quoteProductIds } }, select: { id: true } })).map(p => p.id))
  const items = approvedQuoteOrderItems(repair.quote, id => productIds.has(id))
  if (!items.length) return { ok: false, reason: 'the approved quote has no lines' }
  const totals = calcSaleOrderTotalsFromPersistedLines(items as any, 0)
  if (totals.totalAmount < 1) return { ok: false, reason: 'the approved quote total is below KES 1' }

  const before = await prisma.invoice.findUniqueOrThrow({ where: { id: input.invoiceId }, select: { invoiceNumber: true, totalAmount: true, lockVersion: true, notes: true, saleOrderId: true } })
  const invoiceItems = items.map(i => {
    const lineSubtotal = i.lineTotal
    const lineTax = Math.round(lineSubtotal * (i.taxRate || 0) / 100)
    return {
      description: i.description, qty: i.qty, unitPrice: i.unitPrice, taxRate: i.taxRate, discountPct: 0,
      lineSubtotal, lineTax, lineTotal: lineSubtotal + lineTax, taxableBase: lineSubtotal,
      taxCategory: i.taxRate > 0 ? 'standard_16' : 'out_of_scope', sortOrder: i.sortOrder,
      ...(i.productId ? { productId: i.productId } : {}),
    }
  })
  const note = `Updated to the re-approved quote for ${repair.ref ?? 'the repair'} (KES ${Number(before.totalAmount).toLocaleString('en-KE')} → KES ${totals.totalAmount.toLocaleString('en-KE')}).`

  await prisma.$transaction(async tx => {
    const claimed = await tx.invoice.updateMany({
      where: { id: input.invoiceId, lockVersion: before.lockVersion },
      data: {
        subtotal: totals.subtotal,
        taxAmount: totals.taxAmount,
        discountAmount: 0,
        totalAmount: totals.totalAmount,
        notes: [before.notes, note].filter(Boolean).join('\n'),
        lockVersion: before.lockVersion + 1,
      },
    })
    if (claimed.count !== 1) throw Object.assign(new Error('The invoice was changed by someone else — try again'), { status: 409 })
    await tx.invoiceItem.deleteMany({ where: { invoiceId: input.invoiceId } })
    await tx.invoiceItem.createMany({ data: invoiceItems.map(i => ({ ...i, invoiceId: input.invoiceId })) })
  })

  // The sale order carries the approved quote too.
  const saleOrderId = [repair.linkedSaleOrderId, repair.saleOrderId, before.saleOrderId].find(v => isUUID(v))
  if (saleOrderId) {
    await prisma.saleOrder.update({
      where: { id: saleOrderId },
      data: {
        status: 'sale', subtotal: totals.subtotal, taxAmount: totals.taxAmount, discountAmount: 0, totalAmount: totals.totalAmount,
        items: { deleteMany: {}, create: items },
      },
    }).catch(err => console.error('[revise-invoice] sale order not updated:', err))
  }

  // Reverse the old posting and book the new total under the same number.
  const { ensureInvoiceBooked } = await import('@/lib/accounting/ensure-invoice-booked.server')
  await ensureInvoiceBooked(input.invoiceId, input.actorId ?? undefined)

  await writeFinancialAudit({
    userId: input.actorId,
    action: 'repair_invoice_revised',
    entityType: 'invoice',
    entityId: input.invoiceId,
    approvalReason: `Client re-approved the revised quote for ${repair.ref ?? 'the repair'}; nothing was paid, so the invoice was updated instead of credited and replaced`,
    oldValues: { totalAmount: Number(before.totalAmount) },
    newValues: {
      invoiceNumber: before.invoiceNumber,
      totalAmount: totals.totalAmount,
      username: input.actorName,
      changes: [{ field: 'totalAmount', label: 'Total', from: `KES ${Number(before.totalAmount).toLocaleString('en-KE')}`, to: `KES ${totals.totalAmount.toLocaleString('en-KE')}` }],
    },
  }).catch(err => console.error('[revise-invoice] history entry not written:', err))

  try {
    const { refreshInvoicesBlob, refreshSaleOrdersBlob } = await import('@/lib/documents-broadcast.server')
    await Promise.all([refreshInvoicesBlob(), refreshSaleOrdersBlob()])
  } catch (err) {
    console.error('[revise-invoice] blob refresh failed:', err)
  }

  return {
    ok: true,
    invoiceId: input.invoiceId,
    invoiceNumber: before.invoiceNumber,
    previousTotal: Number(before.totalAmount),
    total: totals.totalAmount,
    lines: invoiceItems.map(i => ({ description: i.description, qty: i.qty, unitPrice: i.unitPrice, taxRate: i.taxRate, subtotal: i.lineSubtotal, ...(i.productId ? { productId: i.productId } : {}) })),
  }
}

/** Record on the repair that its invoice now carries the approved quote. */
export async function markRepairInvoiceRevised(repairId: string, revised: Extract<InPlaceRevision, { ok: true }>): Promise<Record<string, unknown> | null> {
  const now = new Date().toISOString()
  let written: Record<string, unknown> | null = null
  await withAppStateKeyLock('deed_repairs_v2', async () => {
    const fresh = await loadAppStateForWrite(['deed_repairs_v2'])
    const list = Array.isArray(fresh.deed_repairs_v2) ? fresh.deed_repairs_v2 as any[] : []
    const idx = list.findIndex(r => r?.id === repairId)
    if (idx < 0) return
    const current = list[idx]
    const prior = current.invoiceReissue
    written = {
      ...(prior ?? { invoiceId: revised.invoiceId, invoiceRef: revised.invoiceNumber, raisedAt: now }),
      status: 'revised',
      previousTotal: prior?.previousTotal ?? revised.previousTotal,
      revisedTotal: revised.total,
      revisedAt: now,
    }
    list[idx] = {
      ...current,
      invoiceId: revised.invoiceId,
      linkedInvoiceId: revised.invoiceId,
      linkedInvoiceRef: revised.invoiceNumber,
      invoiceReissue: written,
    }
    await saveStoreKeys({ deed_repairs_v2: JSON.stringify(list) })
  })
  return written
}
