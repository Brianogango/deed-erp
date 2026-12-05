import { NextRequest, NextResponse } from 'next/server'
import { approvalDecisions } from '@/lib/portal-repairs'
import { lookupRepair } from '@/lib/portal-repair-server'
import { roundMoney, settlementAfterReapproval } from '@/lib/portal-payment'
import { saveStoreKeys, loadAppState, loadAppStateForWrite, withAppStateKeyLock } from '@/lib/server-store'
import { checkRateLimit } from '@/lib/rate-limit'
import { phoneMatches, isPortalPhoneVerificationRequired } from '@/lib/portal-verify'
import prisma from '@/lib/prisma'
import { getNextDocNumber } from '@/lib/doc-ref-counter'
import { findExistingContact } from '@/lib/contact-prisma'
import { isUUID } from '@/lib/utils'
import { findRepairByPortalRef } from '@/lib/repair-ref'
import { invoiceRevisableInPlace } from '@/lib/repair/revise-invoice-in-place.server'
import { invoiceReachedLedger, reissueAfterClientDecision, type InvoiceReissue } from '@/lib/repair/invoice-reissue'
import { publishNotificationEvent } from '@/lib/notifications/service'
import { cleanPortalText, clientIp, guardPortalRoute } from '@/lib/portal/portal-guard.server'

type ItemDecision = { lineId: string; decision: 'approved' | 'declined' | 'deferred' }

function lineKey(line: any, index: number) {
  return String(line?.id ?? index)
}

async function handlePOST(
  req: NextRequest,
  { params }: { params: Promise<{ ref: string }> }
) {
  const resolvedParams = await params
  const ip = clientIp(req)
  const rl = await checkRateLimit(`portal-approve:${ip}`, 10, 3600)
  if (!rl.success) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait before trying again.' },
      { status: 429, headers: { 'Retry-After': String(Math.ceil((rl.resetAt - Date.now()) / 1000)) } },
    )
  }

  const ref = decodeURIComponent(resolvedParams.ref)
  const repair = await lookupRepair(ref)
  if (!repair) return NextResponse.json({ error: 'Repair not found.' }, { status: 404 })
  if (repair.status !== 'awaiting_approval') {
    return NextResponse.json({ error: `Quote cannot be actioned — current status is "${repair.status}".` }, { status: 409 })
  }

  const body = await req.json().catch(() => ({})) as { approved?: boolean; reason?: string; itemDecisions?: ItemDecision[]; verifyPhone?: string }

  const date = new Date().toISOString().slice(0, 10)
  const appState = await loadAppState(['deed_systemSettings', 'deed_repairs_v2', 'deed_invoices'])

  // Ownership proof (default ON): require the customer phone on file unless an
  // admin explicitly disables secPortalRequirePhoneVerification (SEC-005).
  const settings = appState['deed_systemSettings'] as { secPortalRequirePhoneVerification?: boolean } | undefined
  if (isPortalPhoneVerificationRequired(settings) && !phoneMatches(body.verifyPhone, repair.customerPhone)) {
    return NextResponse.json({ error: 'Verification failed. Enter the phone number on this repair to confirm.' }, { status: 403 })
  }
  const repairs = (appState['deed_repairs_v2'] as any[]) || []
  // Match the job lookupRepair already resolved, by id. Re-finding it by exact
  // ref ignored previousRefs, so a customer holding a portal link minted before
  // the official ticket was allocated could open the page and pass phone
  // verification, then hit "Repair could not be synchronized" on approve. The
  // ref comparison also assumed every row has one — a single ref-less row made
  // this throw for every customer, not just that job.
  const resolved = findRepairByPortalRef(repairs, ref)
    ?? (repair.ref ? findRepairByPortalRef(repairs, repair.ref) : null)
  const repairIndex = resolved ? repairs.indexOf(resolved) : -1
  if (repairIndex === -1) return NextResponse.json({ error: 'Repair could not be synchronized.' }, { status: 404 })

  const targetRepair = repairs[repairIndex]
  if (targetRepair.status !== 'awaiting_approval') {
    return NextResponse.json({ error: `Quote cannot be actioned — current status is "${targetRepair.status}".` }, { status: 409 })
  }

  const originalLines = Array.isArray(targetRepair.quote?.lines) ? targetRepair.quote.lines : []
  if (originalLines.length === 0) return NextResponse.json({ error: 'No quote lines found for this repair.' }, { status: 400 })

  const decisionMap = new Map<string, 'approved' | 'declined' | 'deferred'>()
  if (Array.isArray(body.itemDecisions) && body.itemDecisions.length > 0) {
    for (const d of body.itemDecisions.slice(0, 500)) {
      if (!d?.lineId || !['approved', 'declined', 'deferred'].includes(d.decision)) continue
      decisionMap.set(String(d.lineId).slice(0, 200), d.decision)
    }
  } else if (typeof body.approved === 'boolean') {
    originalLines.forEach((line: any, i: number) => decisionMap.set(lineKey(line, i), body.approved ? 'approved' : 'declined'))
  }

  if (decisionMap.size === 0) return NextResponse.json({ error: 'Select at least one quote line decision.' }, { status: 400 })

  const linesWithDecisions = originalLines.map((line: any, i: number) => {
    const decision = decisionMap.get(lineKey(line, i)) ?? 'declined'
    return { ...line, decision }
  })
  const approvedLines = linesWithDecisions.filter((line: any) => line.decision === 'approved')
  const approved = approvedLines.length > 0
  const approvedSubtotal = roundMoney(approvedLines.reduce((sum: number, line: any) => sum + Number(line.subtotal ?? 0), 0))
  const taxRate = Number(targetRepair.quote?.subtotal ?? 0) > 0 ? Number(targetRepair.quote?.tax ?? 0) / Number(targetRepair.quote?.subtotal ?? 0) : 0
  const approvedTax = roundMoney(approvedSubtotal * taxRate)
  const approvedTotal = roundMoney(approvedSubtotal + approvedTax)
  const partiallyApproved = approved && approvedLines.length < originalLines.length
  const reason = cleanPortalText(body.reason, 1_000, true) || undefined
  const decision = { approved, reason, date, itemDecisions: linesWithDecisions.map((line: any, i: number) => ({ lineId: lineKey(line, i), decision: line.decision })), approvedTotal }

  approvalDecisions.set(ref.toUpperCase(), decision)
  await saveStoreKeys({ [`portal_approval_${ref.toUpperCase()}`]: JSON.stringify(decision) })

  // Clear revision diff once the customer acts — it must not keep driving
  // "awaiting revision" payment suppression after re-approval.
  const { changeSummary: _clearedChangeSummary, prevTotal: _clearedPrevTotal, ...quoteWithoutRevision } = targetRepair.quote ?? {}
  targetRepair.status = approved ? 'approved' : 'declined'
  targetRepair.quote = {
    ...quoteWithoutRevision,
    lines: linesWithDecisions,
    partiallyApproved,
    approvedTotal: approved ? approvedTotal : 0,
    approvedDate: approved ? date : undefined,
    approvedBy: approved ? 'customer' : undefined,
    rejectedDate: approved ? undefined : date,
    rejectionReason: approved ? undefined : reason,
    changeSummary: undefined,
    prevTotal: undefined,
  }

  // Set when the sale-order/invoice chain fails after the approval is taken.
  let billingError: string | null = null

  // A posted invoice is never rewritten here. If this job's invoice has
  // reached the ledger, the approved revision goes to Finance to credit and
  // reissue (lib/repair/invoice-reissue.ts); a decline leaves it standing.
  const priorInvoiceId = [targetRepair.linkedInvoiceId, targetRepair.invoiceId].find(id => isUUID(id))
  const priorInvoice = priorInvoiceId
    ? await prisma.invoice.findUnique({
        where: { id: priorInvoiceId },
        select: { id: true, invoiceNumber: true, totalAmount: true, postingStatus: true, postedJournalEntryId: true },
      }).catch(() => null)
    : null
  // A booked invoice that nothing has touched yet (unpaid, no credit note,
  // not sent to KRA, period open) is updated in place below under the same
  // number; only one that has moved on goes to Finance to credit and reissue.
  const priorInvoiceBooked = invoiceReachedLedger(priorInvoice)
  const priorInvoiceLocked = priorInvoiceBooked && (await invoiceRevisableInPlace(priorInvoice!.id)) !== null
  let reissueRaised: InvoiceReissue | null = null
  if (targetRepair.invoiceReissue?.status === 'awaiting_client' && approved && !priorInvoiceLocked) {
    // The invoice never reached the ledger, so the approval below updates it
    // in place — there is nothing for Finance to reissue.
    targetRepair.invoiceReissue = priorInvoiceBooked
      ? { ...targetRepair.invoiceReissue, status: 'revised', revisedAt: date }
      : { ...targetRepair.invoiceReissue, status: 'dropped', droppedAt: date }
  } else if (targetRepair.invoiceReissue?.status === 'awaiting_client') {
    targetRepair.invoiceReissue = reissueAfterClientDecision(targetRepair.invoiceReissue, approved, date)
    if (approved && targetRepair.invoiceReissue?.status === 'pending') reissueRaised = targetRepair.invoiceReissue
  } else if (approved && priorInvoice && priorInvoiceLocked && Math.abs(Number(priorInvoice.totalAmount) - approvedTotal) >= 0.01) {
    // Revised before this rule existed: raise it now.
    reissueRaised = {
      status: 'pending',
      invoiceId: priorInvoice.id,
      invoiceRef: priorInvoice.invoiceNumber,
      previousTotal: Number(priorInvoice.totalAmount),
      revisedTotal: approvedTotal,
      raisedAt: date,
      approvedAt: date,
    }
    targetRepair.invoiceReissue = reissueRaised
  }

  if (approved) {
    targetRepair.total = approvedTotal
    // A retry that succeeds must clear the previous failure marker.
    delete targetRepair.billingSyncError
    targetRepair.laborCost = approvedLines.filter((line: any) => line.type === 'labor').reduce((sum: number, line: any) => sum + Number(line.subtotal ?? 0), 0)
    targetRepair.logisticsCost = approvedLines.filter((line: any) => line.type === 'logistics').reduce((sum: number, line: any) => sum + Number(line.subtotal ?? 0), 0)

    try {
      const customerPhone = (targetRepair.customerPhone ?? '').replace(/\s+/g, '')
      const customerName = targetRepair.customerName ?? 'Unknown Customer'
      const customerEmail = targetRepair.customerEmail ?? null
      // Match an existing client by phone, email, or exact name before
      // creating — repeat repair customers must not duplicate the directory.
      let prismaClient = await findExistingContact(prisma, {
        name: customerName,
        phone: customerPhone || undefined,
        email: customerEmail ?? undefined,
        type: 'individual',
      })
      if (!prismaClient) {
        prismaClient = await prisma.client.create({ data: { clientNumber: await getNextDocNumber('client'), name: customerName, phone: customerPhone || null, email: customerEmail, clientType: 'individual' } })
      }
      const systemUser = await prisma.user.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } })
      // Do not create billing documents below 1 — zero/near-zero approvals
      // (e.g. warranty-covered items) must not generate quotes or invoices.
      if (systemUser && approvedTotal >= 1 && !priorInvoiceLocked) {
        const soItems = approvedLines.map((line: any) => ({ description: line.description ?? 'Repair Service', qty: Number(line.qty ?? 1), unitPrice: Number(line.unitPrice ?? 0), taxRate: 0, lineTotal: Number(line.subtotal ?? line.unitPrice ?? 0) }))
        // Reuse the SO from a previous approval (quote revisions re-run this
        // flow) instead of creating a duplicate each time.
        // Both ids are uuid columns. An unguarded lookup turns a legacy or
        // client-minted id into `invalid input syntax for type uuid`, which
        // used to vanish into the catch below and cost the customer an invoice.
        const existingSoId = [targetRepair.linkedSaleOrderId, targetRepair.saleOrderId].find(id => isUUID(id))
        let saleOrder = existingSoId ? await prisma.saleOrder.findUnique({ where: { id: existingSoId } }) : null
        if (saleOrder) {
          saleOrder = await prisma.saleOrder.update({
            where: { id: saleOrder.id },
            data: {
              // Customer approval confirms the quotation into a Sales Order.
              status: 'sale',
              confirmedAt: new Date(),
              subtotal: approvedSubtotal, taxAmount: approvedTax, totalAmount: approvedTotal,
              notes: `Updated from repair quote approval: ${ref}${partiallyApproved ? ' (partial approval)' : ''}`,
              items: { deleteMany: {}, create: soItems },
            },
          })
        } else {
          const orderNumber = await getNextDocNumber('sale_order')
          saleOrder = await prisma.saleOrder.create({
            data: {
              orderNumber, clientId: prismaClient.id, createdById: systemUser.id, status: 'sale', confirmedAt: new Date(), orderDate: new Date(date),
              subtotal: approvedSubtotal, taxAmount: approvedTax, discountAmount: 0, totalAmount: approvedTotal, amountPaid: 0,
              notes: `Auto-created from repair quote approval: ${ref}${partiallyApproved ? ' (partial approval)' : ''}`,
              items: { create: soItems }
            }
          })
        }

        const invoiceItems = approvedLines.map((line: any) => ({ description: line.description ?? 'Repair Service', qty: Number(line.qty ?? 1), unitPrice: Number(line.unitPrice ?? 0), taxRate: 0, lineSubtotal: Number(line.subtotal ?? line.unitPrice ?? 0), lineTax: 0, lineTotal: Number(line.subtotal ?? line.unitPrice ?? 0) }))
        // Reuse the invoice from a previous approval instead of duplicating it.
        const existingInvoiceId = [targetRepair.linkedInvoiceId, targetRepair.invoiceId].find(id => isUUID(id))
        let invoice = existingInvoiceId ? await prisma.invoice.findUnique({ where: { id: existingInvoiceId } }) : null
        // Preserve prior payments across quote revisions (e.g. paid 38k, revised to 17.2k).
        const preservedAmountPaid = roundMoney(
          Number(invoice?.amountPaid ?? 0)
          || Number((appState['deed_invoices'] as any[])?.find((inv: any) => inv.id === existingInvoiceId)?.amountPaid ?? 0)
          || Number(targetRepair.paymentConfirmationAmount ?? 0)
        )
        const settlement = settlementAfterReapproval({
          approvedTotal,
          amountPaid: preservedAmountPaid,
          priorConfirmationStatus: targetRepair.paymentConfirmationStatus,
        })
        if (settlement.nextConfirmationStatus !== undefined) {
          targetRepair.paymentConfirmationStatus = settlement.nextConfirmationStatus
        }
        if (settlement.creditBalance > 0) {
          const creditNote = `Prior payment exceeds revised total by KES ${settlement.creditBalance.toLocaleString('en-KE')} — treat as customer credit/overpayment.`
          targetRepair.notes = [targetRepair.notes, creditNote].filter(Boolean).join('\n')
        } else if (settlement.residualDue > 0 && preservedAmountPaid > 0) {
          const residualNote = `Prior payment of KES ${preservedAmountPaid.toLocaleString('en-KE')} applied; residual due KES ${settlement.residualDue.toLocaleString('en-KE')}.`
          targetRepair.notes = [targetRepair.notes, residualNote].filter(Boolean).join('\n')
        }

        const invoiceExisted = Boolean(invoice)
        const totalBefore = invoice ? Number(invoice.totalAmount) : null
        if (invoice) {
          invoice = await prisma.invoice.update({
            where: { id: invoice.id },
            data: {
              saleOrderId: saleOrder.id, status: 'approved' as any,
              lockVersion: { increment: 1 },
              subtotal: approvedSubtotal, taxAmount: approvedTax, totalAmount: approvedTotal,
              // Explicitly keep amountPaid — never reset on re-approval.
              amountPaid: preservedAmountPaid,
              notes: `Updated from repair quote approval: ${ref}${partiallyApproved ? ' (approved items only)' : ''}${settlement.creditBalance > 0 ? `; overpayment/credit KES ${settlement.creditBalance}` : settlement.residualDue > 0 && preservedAmountPaid > 0 ? `; residual due KES ${settlement.residualDue}` : ''}`,
              items: { deleteMany: {}, create: invoiceItems },
            },
          })
        } else {
          const invoiceNumber = await getNextDocNumber('invoice')
          invoice = await prisma.invoice.create({
            data: {
              invoiceNumber, clientId: prismaClient.id, createdById: systemUser.id, saleOrderId: saleOrder.id, status: 'approved', invoiceDate: new Date(date), dueDate: new Date(date), subject: `Repair Invoice — ${ref}`,
              subtotal: approvedSubtotal, taxAmount: approvedTax, discountAmount: 0, totalAmount: approvedTotal, amountPaid: preservedAmountPaid,
              notes: `Auto-created from repair quote approval: ${ref}${partiallyApproved ? ' (approved items only)' : ''}`,
              items: { create: invoiceItems }
            }
          })
        }
        // History: the customer's approval changed (or created) this invoice.
        try {
          const { writeFinancialAudit } = await import('@/lib/finance-audit')
          await writeFinancialAudit({
            userId: null,
            action: invoiceExisted ? 'portal_quote_approval' : 'create_invoice',
            entityType: 'invoice',
            entityId: invoice.id,
            approvalReason: `Customer approved repair ${ref} on the portal${partiallyApproved ? ' (approved items only)' : ''}`,
            oldValues: totalBefore != null ? { totalAmount: totalBefore } : undefined,
            newValues: {
              invoiceNumber: invoice.invoiceNumber,
              totalAmount: Number(invoice.totalAmount),
              status: invoice.status,
              username: 'Customer (portal)',
              ...(totalBefore != null && totalBefore !== Number(invoice.totalAmount)
                ? { changes: [{ field: 'totalAmount', label: 'Total', from: `KES ${totalBefore.toLocaleString('en-KE')}`, to: `KES ${Number(invoice.totalAmount).toLocaleString('en-KE')}` }] }
                : {}),
            },
          })
        } catch (err) {
          console.error('[APPROVE] history entry not written:', err)
        }
        // The invoice is confirmed here, so it must be in the ledger too (it
        // used to be written as 'approved' with no entry — INV/2026/0308).
        // A failure does not undo the customer's approval; it is recorded on
        // the repair for staff, and the ledger health check lists it.
        try {
          const { ensureInvoiceBooked } = await import('@/lib/accounting/ensure-invoice-booked.server')
          await ensureInvoiceBooked(invoice.id, systemUser.id)
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          console.error(`[APPROVE] ${invoice.invoiceNumber} confirmed but not booked in the ledger:`, err)
          targetRepair.billingSyncError = { message: `Invoice ${invoice.invoiceNumber} confirmed but not booked in the ledger: ${message}`, at: new Date().toISOString() }
        }
        targetRepair.invoiceId = invoice.id
        targetRepair.invoiceDate = date
        targetRepair.linkedSaleOrderId = saleOrder.id
        targetRepair.linkedSaleOrderRef = saleOrder.orderNumber
        targetRepair.linkedInvoiceId = invoice.id
        targetRepair.linkedInvoiceRef = invoice.invoiceNumber

        const existingInvoices = (appState['deed_invoices'] as any[]) || []
        const invoiceForAppState = {
          id: invoice.id, ref: invoice.invoiceNumber, type: 'customer_invoice', status: 'posted', partnerId: prismaClient.id, partnerName: customerName, date,
          dueDate: date,
          lines: approvedLines.map((line: any) => ({ id: crypto.randomUUID(), description: line.description ?? 'Repair Service', qty: Number(line.qty ?? 1), unitPrice: Number(line.unitPrice ?? 0), taxRate: 0, subtotal: Number(line.subtotal ?? line.unitPrice ?? 0) })),
          subtotal: approvedSubtotal, taxTotal: approvedTax, total: approvedTotal, amountPaid: preservedAmountPaid, saleOrderId: saleOrder.id, repairId: targetRepair.id,
          notes: `Auto-created from approved repair quote lines: ${ref}`,
        }
        // Replace an existing app-state copy in place — never append a duplicate.
        // Always preserve the higher of prior app-state paid vs Prisma/confirmation paid.
        const invoiceIdx = existingInvoices.findIndex((inv: any) => inv.id === invoice!.id)
        const nextInvoices = invoiceIdx >= 0
          ? existingInvoices.map((inv: any, i: number) => i === invoiceIdx
            ? { ...inv, ...invoiceForAppState, amountPaid: Math.max(Number(inv.amountPaid ?? 0), preservedAmountPaid) }
            : inv)
          : [invoiceForAppState, ...existingInvoices]
        await saveStoreKeys({ 'deed_invoices': JSON.stringify(nextInvoices) })
        console.log(`[APPROVE] Upserted SO: ${saleOrder.orderNumber}, Invoice: ${invoice.invoiceNumber}, approved total: ${approvedTotal}, amountPaid: ${preservedAmountPaid}, residual: ${settlement.residualDue}`)
      }
    } catch (err) {
      // The customer's decision stands — they did approve, and making them
      // approve twice is worse than a missing invoice. What must not happen is
      // this failing quietly: the status was already moved to `approved` and
      // persisted below, so a log-only catch produced a 200 "approved", a job
      // sitting in approved/awaiting_parts, and no invoice anywhere, with
      // nobody told. Record it on the repair so staff see it in the ERP, and
      // tell the caller the billing half did not complete.
      billingError = err instanceof Error ? err.message : String(err)
      targetRepair.billingSyncError = { message: billingError, at: new Date().toISOString() }
      console.error(`[APPROVE] Billing chain failed for ${targetRepair.ref ?? ref} — approval recorded, no invoice raised:`, err)
    }

    const procurementLines = approvedLines.filter((line: any) => ['part', 'software', 'license'].includes(line.type) && !line.reserved)
    if (procurementLines.length > 0) {
      const request = {
        id: `pr_${Date.now()}`, repairId: targetRepair.id, repairRef: targetRepair.ref, requestedBy: 'customer_approval', requestedByName: 'Customer approval automation', requestedDate: date,
        urgency: targetRepair.priority === 'urgent' ? 'urgent' : 'normal', status: 'pending', notes: `Automatically created for customer-approved quote items ${targetRepair.quote?.id ?? ''}`.trim(),
        items: procurementLines.map((line: any) => ({ type: line.type, productId: line.productId ?? '', productName: line.productName ?? line.description ?? 'Quoted item', description: line.description ?? '', qty: String(line.qty ?? 1), estimatedCost: String(line.unitPrice ?? 0), supplier: '' })),
      }
      targetRepair.status = 'awaiting_parts'
      targetRepair.procurementRequests = [...(targetRepair.procurementRequests ?? []), request]
    }
  }

  if (reissueRaised) {
    await publishNotificationEvent({
      eventType: 'repair.invoice_reissue',
      entityType: 'repair',
      entityId: targetRepair.id,
      roles: ['finance_officer', 'director'],
      channels: ['in_app', 'push'],
      severity: 'warning',
      title: `Reissue invoice ${reissueRaised.invoiceRef} — ${targetRepair.ref}`,
      body: `The client approved a revised quote (KES ${reissueRaised.previousTotal.toLocaleString('en-KE')} → ${reissueRaised.revisedTotal.toLocaleString('en-KE')}). Credit ${reissueRaised.invoiceRef} and reissue from the repair before it is released.`,
      actionUrl: `/repair?id=${targetRepair.id}`,
      idempotencyKey: `repair:${targetRepair.id}:invoice_reissue:${reissueRaised.invoiceId}:${date}`,
    }).catch(err => console.error('[APPROVE] reissue notification failed:', err))
  }

  // Persist under the ledger lock against a fresh read — the array loaded at
  // the top is stale by now (Prisma work happened in between), and writing it
  // wholesale would drop concurrent repairs/approvals.
  await withAppStateKeyLock('deed_repairs_v2', async () => {
    const fresh = await loadAppStateForWrite()
    const freshRepairs = Array.isArray(fresh['deed_repairs_v2']) ? fresh['deed_repairs_v2'] as any[] : []
    const idx = freshRepairs.findIndex((r: any) => r.id === targetRepair.id)
    if (idx >= 0) freshRepairs[idx] = targetRepair
    else freshRepairs.unshift(targetRepair)
    await saveStoreKeys({ 'deed_repairs_v2': JSON.stringify(freshRepairs) })
  })

  if (repair.customerPhone) {
    const message = approved
      ? `Hi ${repair.customerName}, your approval for ${approvedLines.length} repair quote item(s) on ${repair.productName} (${repair.ref}) has been received. Approved total: KES ${approvedTotal.toLocaleString('en-KE')}.`
      : `Hi ${repair.customerName}, we have received your decision to decline the repair quote for ${repair.productName} (${repair.ref}). We can send a revised quote, or arrange device return.`
    fetch(`${req.nextUrl.origin}/api/notifications/send`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-internal-secret': process.env.INTERNAL_API_SECRET ?? '' }, body: JSON.stringify({ type: 'general', to: repair.customerPhone, message, priority: 'high' }) }).catch(() => {})
  }

  const updated = await lookupRepair(ref)
  return NextResponse.json({
    repair: updated,
    approved,
    approvedTotal,
    ...(billingError ? {
      billingPending: true,
      warning: 'Your approval has been recorded. Our team will confirm the invoice with you shortly.',
    } : {}),
  }, { status: 200 })
}

export const POST = guardPortalRoute('approve', 30, handlePOST)
