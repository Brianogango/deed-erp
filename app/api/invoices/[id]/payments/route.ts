import { isDirector } from '@/lib/auth/roles'
import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { withApiErrorHandling, requirePermission } from '@/lib/auth/api'
import { writeFinancialAuditInTx } from '@/lib/finance-audit'
import { loadAppState, saveStoreKeys } from '@/lib/server-store'
import {
  canPayOwnPostedInvoice,
  canPostOrPayCustomerInvoice,
  DEFAULT_ADMIN_OFFICER_CUSTOMER_INVOICE_LIMIT_KES,
} from '@/lib/finance-controls'
import { checkFiscalLock } from '@/lib/fiscal-lock.server'
import { resolveBlobInvoiceMirror } from '@/lib/accounting/resolve-invoice-mirror'
import { invoiceDocState } from '@/lib/odoo-sales-flow'
import { labelForRole } from '@/lib/accounting/coa-roles'
import { BankAccountRefError, cashLabelForBankAccount } from '@/lib/accounting/bank-cash-account.server'
import { invoiceDocumentType } from '@/lib/accounting/invoice-document-type'
import { resolveRouteParams, type RouteParams } from '@/lib/route-params'
import { PAID_TO_RIDER, RIDER_FEE_ACCOUNTS, riderFeeAccount } from '@/lib/delivery/rider-direct-pay'
import { isWithholdingMethod, WITHHELD_VAT, WITHHOLDING_KINDS } from '@/lib/accounting/withholding'
import { ensureTemplateAccounts } from '@/lib/accounting/ensure-template-accounts'
import { splitPayment, type ExcessChoice } from '@/lib/accounting/overpayment'
import { createJournalEntryInTx } from '@/lib/accounting/journal-service'
import { ADVANCE_TYPE, overpaymentNote } from '@/lib/purchase/vendor-advance-core'


// A DB status is payable when it represents a validated (posted) AR document.
// This mirrors the client-side `invoiceDocState()` projection so the "Register
// payment" button and this guard never disagree: posting stores the status as
// 'approved'/'invoiced' (see INVOICE_STATUS_MAP), and legacy payment-progress
// values ('paid', 'partially_paid', 'overdue', …) are still posted documents.
// 'pending_approval' and 'rejected' are explicitly excluded — they are not yet
// (or never were) posted, even though invoiceDocState() would otherwise treat
// any non-draft/cancelled status as posted.
function isPayableInvoiceStatus(status: string): boolean {
  if (status === 'pending_approval' || status === 'rejected') return false
  return invoiceDocState(status) === 'posted'
}

export async function POST(
  request: Request,
  { params }: { params: RouteParams<{ id: string }> }
) {
  return withApiErrorHandling(async () => {
    const actor = await requirePermission('invoices.manage')
    const { id: invoiceId } = await resolveRouteParams(params)
    const body = await request.json()

    const {
      amount,
      paymentMethod = 'cash',
      reference,
      paidAt,
      bankAccountId,
      idempotencyKey,
    } = body
    // Booking a payment that was already received and recorded on screen
    // (screen-ledger repair): no "payment received" message to the customer.
    const silent = body.silent === true && isDirector(actor.role)

    if (!amount || Number(amount) <= 0) {
      return NextResponse.json({ error: 'Amount must be positive' }, { status: 400 })
    }

    const paymentDate = paidAt ? new Date(String(paidAt)) : new Date()
    const lock = await checkFiscalLock(paymentDate)
    if (!lock.ok) {
      return NextResponse.json({ error: lock.error }, { status: lock.status })
    }

    const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId } })
    if (!invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
    }

    // Blob status is what the invoice screen shows (POSTED). Accounting dual-write
    // can leave Prisma as draft when posting PUT failed (tax category, lock, …).
    const blobMirror = await resolveBlobInvoiceMirror(invoiceId)
    const blobStatus = String(blobMirror.status || '')
    const blobLooksPosted = Boolean(blobStatus)
      && invoiceDocState(blobStatus) === 'posted'
      && blobStatus !== 'pending_approval'
      && blobStatus !== 'rejected'

    let payableInvoice = invoice
    if (!isPayableInvoiceStatus(String(invoice.status))) {
      if (invoice.status === 'draft' && blobLooksPosted) {
        payableInvoice = await prisma.invoice.update({
          where: { id: invoiceId },
          data: { status: 'approved' },
        })
      } else {
        return NextResponse.json({ error: 'Only posted invoices can receive payments' }, { status: 409 })
      }
    }
    if (payableInvoice.paymentBlocked) {
      return NextResponse.json({ error: 'Payments are blocked on this invoice' }, { status: 409 })
    }

    // Threshold / SoD from system settings + store postedBy mirror
    try {
      const state = await loadAppState(['deed_invoices', 'deed_systemSettings'])
      const invoices = Array.isArray(state.deed_invoices) ? state.deed_invoices as Array<Record<string, unknown>> : []
      const mirror = invoices.find(i => i.id === invoiceId)
      const settings = (state.deed_systemSettings && typeof state.deed_systemSettings === 'object')
        ? state.deed_systemSettings as Record<string, unknown>
        : {}
      const sodThreshold = Number(settings.accAdminOfficerInvoiceLimitKes) || DEFAULT_ADMIN_OFFICER_CUSTOMER_INVOICE_LIMIT_KES
      // Prisma invoices are customer AR documents; vendor bills live primarily in the store mirror.
      const invoiceType = (mirror?.type === 'vendor_bill') ? 'vendor_bill' : 'customer_invoice'
      const invoiceTotal = Number(invoice.totalAmount)
      const gate = canPostOrPayCustomerInvoice({
        role: actor.role,
        invoiceType,
        action: 'pay',
      })
      if (!gate.ok) {
        return NextResponse.json({ error: gate.reason || 'Forbidden' }, { status: 403 })
      }
      const sod = canPayOwnPostedInvoice({
        role: actor.role,
        actorUserId: actor.id,
        postedByUserId: typeof mirror?.postedByUserId === 'string'
          ? mirror.postedByUserId
          : blobMirror.postedByUserId,
        invoiceTotal,
        sodThresholdKes: sodThreshold,
      })
      if (!sod.ok) {
        return NextResponse.json({ error: sod.reason || 'Segregation of duties' }, { status: 409 })
      }
    } catch {
      // If store mirror unavailable, still enforce role + posted status above
    }

    // A supplier bill is paid out: Dr Accounts Payable / Cr bank. This route
    // used to post every payment as a customer receipt (Dr bank / Cr AR), so a
    // bill payment raised the bank balance instead of lowering it.
    const isBill = invoiceDocumentType(invoice) === 'vendor_bill'

    const balance = Number(invoice.totalAmount) - Number(invoice.amountPaid)
    if (balance <= 0) {
      return NextResponse.json({ error: 'Invoice already fully paid' }, { status: 400 })
    }

    // More than is owed: the balance settles the document; with excess
    // 'credit' the extra becomes the customer's credit / an advance to the
    // supplier (lib/accounting/overpayment.ts). Without it, as before, only
    // the balance is recorded.
    const excessChoice: ExcessChoice | null = body.excess === 'credit' || body.excess === 'ignore' ? body.excess : null
    const split = splitPayment({ amount: Number(amount), balance, method: String(paymentMethod), excess: excessChoice })
    const capped = split.applied
    const extra = split.credit
    if (extra > 0) await ensureTemplateAccounts([isBill ? '1934' : '3313'])

    const notesParts = [
      bankAccountId ? `Account: ${bankAccountId}` : null,
      idempotencyKey ? `idempotency:${idempotencyKey}` : null,
    ].filter(Boolean)
    const notes = notesParts.length ? notesParts.join(' · ') : null

    // Resolve the actual cash/bank GL server-side. A caller may select a business
    // bank account, but never supplies the GL label that will be posted.
    const method = String(paymentMethod).toLowerCase()
    // Applying a customer credit moves no cash: it settles the receivable
    // against the credit liability. Without this branch the method falls
    // through to petty cash below and the receipt debits 2211, overstating
    // cash and leaving 3313 untouched.
    const isCreditApplication = method === 'customer_credit' && !isBill
    // The customer paid the rider the delivery charge: it settles the
    // receivable against the rider-fee expense (the rider's pay is reduced by
    // the same amount), and no cash reaches a till or bank.
    const isPaidToRider = method === PAID_TO_RIDER && !isBill
    const riderAccount = isPaidToRider
      ? riderFeeAccount((await prisma.accountCode.findMany({ where: { code: { in: RIDER_FEE_ACCOUNTS.map(a => a.code) }, isActive: true }, select: { code: true } })).map(a => a.code))
      : null
    // The customer withheld tax and paid it to KRA (certificate number as the
    // reference): it settles the receivable against a tax credit, no cash.
    const withheld = !isBill && isWithholdingMethod(method) ? WITHHOLDING_KINDS[method] : null
    if (isWithholdingMethod(method) && isBill) {
      return NextResponse.json({ error: 'Withholding is recorded on customer invoices only' }, { status: 422 })
    }
    if (withheld && !String(reference || '').trim()) {
      return NextResponse.json({ error: 'Enter the withholding certificate number' }, { status: 422 })
    }
    if (withheld) await ensureTemplateAccounts([withheld.accountCode])
    let cashAccountLabel = withheld ? withheld.accountLabel : riderAccount ? riderAccount.label : isCreditApplication
      ? labelForRole('customer_credits')
      : method === 'bank_transfer'
        ? labelForRole('bank_absa')
        : labelForRole('cash_mobile')
    // A credit application is never re-pointed at a bank GL, whatever the
    // caller sent as bankAccountId.
    if (!isCreditApplication && !isPaidToRider && !withheld && bankAccountId) {
      try {
        cashAccountLabel = await cashLabelForBankAccount(prisma, bankAccountId)
      } catch (err) {
        if (err instanceof BankAccountRefError) {
          return NextResponse.json({ error: err.message }, { status: err.status })
        }
        throw err
      }
    }

    const { recordPaymentWithAllocations } = await import('@/lib/accounting/payment-allocations')
    const result = await recordPaymentWithAllocations({
      amount: capped,
      paymentMethod,
      reference: reference || null,
      externalReference: reference || null,
      paidAt: paymentDate,
      notes,
      createdById: actor.id,
      invoiceId,
      paymentType: isBill ? 'vendor_payment' : 'customer_receipt',
      partnerId: invoice.clientId,
      bankAccountId: withheld ? null : bankAccountId || null,
      currencyCode: invoice.currencyCode,
      exchangeRateToBase: Number(invoice.exchangeRateToBase || 1),
      idempotencyKey: typeof idempotencyKey === 'string' && idempotencyKey.trim()
        ? idempotencyKey.trim()
        : undefined,
      allocations: [{ invoiceId, amount: capped }],
      journal: paymentId => ({
        ref: `JRN/PAY/${invoice.invoiceNumber}/${paymentId}`.slice(0, 80),
        // A credit application belongs in the general journal, not a cash book.
        journalCode: isCreditApplication || isPaidToRider || withheld
          ? 'MISC'
          : method === 'cash' || method === 'mpesa' ? 'CSH' : 'BNK',
        date: paymentDate,
        description: withheld
          ? `${withheld.label} withheld by the customer on ${invoice.invoiceNumber} (certificate ${reference})`
          : `${isBill ? 'Supplier payment' : 'Customer receipt'} for ${invoice.invoiceNumber}`,
        sourceType: 'payment',
        sourceId: paymentId,
        invoiceId,
        paymentId,
        createdById: actor.id,
        skipIfExists: true,
        lines: isBill
          ? [
              {
                accountLabel: labelForRole('ap'),
                label: `AP settlement ${invoice.invoiceNumber}`,
                debit: capped,
                credit: 0,
                partnerId: invoice.clientId,
              },
              {
                accountLabel: cashAccountLabel,
                label: `Payment for ${invoice.invoiceNumber}`,
                debit: 0,
                credit: capped,
                partnerId: invoice.clientId,
              },
            ]
          : [
              {
                accountLabel: cashAccountLabel,
                label: `Receipt for ${invoice.invoiceNumber}`,
                debit: capped,
                credit: 0,
                partnerId: invoice.clientId,
              },
              {
                accountLabel: labelForRole('ar'),
                label: `AR settlement ${invoice.invoiceNumber}`,
                debit: 0,
                credit: capped,
                partnerId: invoice.clientId,
              },
            ],
      }),
      audit: async (tx, paymentRow, allocationRows) => {
        if (extra > 0) {
          // The extra, in the same transaction as the payment: the bank shows
          // the whole amount and the customer / supplier the credit.
          if (isBill) {
            const adv = await tx.payment.create({
              data: {
                invoiceId: null,
                amount: extra, amountBase: extra,
                paymentType: ADVANCE_TYPE,
                partnerId: invoice.clientId,
                currencyCode: invoice.currencyCode,
                paymentMethod: paymentRow.paymentMethod,
                bankAccountId: paymentRow.bankAccountId ?? null,
                reference: reference || null,
                externalReference: invoice.invoiceNumber,
                paidAt: paymentDate,
                notes: overpaymentNote(String(invoice.clientId), invoice.invoiceNumber),
                createdById: actor.id,
              },
            })
            const j = await createJournalEntryInTx(tx, {
              ref: `JRN/VOVP/${invoice.invoiceNumber}/${adv.id.slice(0, 8)}`.slice(0, 80),
              journalCode: method === 'cash' || method === 'mpesa' ? 'CSH' : 'BNK',
              date: paymentDate,
              description: `Paid ${invoice.invoiceNumber} by more than it owed: credit with the supplier`,
              sourceType: 'payment', sourceId: adv.id, paymentId: adv.id, invoiceId, createdById: actor.id,
              lines: [
                { accountLabel: labelForRole('supplier_advances'), label: `Overpaid on ${invoice.invoiceNumber}`, debit: extra, credit: 0, partnerId: invoice.clientId },
                { accountLabel: cashAccountLabel, label: `Overpayment on ${invoice.invoiceNumber}`, debit: 0, credit: extra, partnerId: invoice.clientId },
              ],
            })
            await tx.payment.update({ where: { id: adv.id }, data: { journalId: j.id, postingStatus: 'posted' } })
          } else {
            await createJournalEntryInTx(tx, {
              ref: `JRN/COVP/${invoice.invoiceNumber}/${paymentRow.id.slice(0, 8)}`.slice(0, 80),
              journalCode: method === 'cash' || method === 'mpesa' ? 'CSH' : 'BNK',
              date: paymentDate,
              description: `Received more than ${invoice.invoiceNumber} owed: credit for the customer`,
              sourceType: 'payment', sourceId: paymentRow.id, paymentId: paymentRow.id, invoiceId, createdById: actor.id,
              skipIfExists: true,
              lines: [
                { accountLabel: cashAccountLabel, label: `Overpayment on ${invoice.invoiceNumber}`, debit: extra, credit: 0, partnerId: invoice.clientId },
                { accountLabel: labelForRole('customer_credits'), label: `Credit from overpaying ${invoice.invoiceNumber}`, debit: 0, credit: extra, partnerId: invoice.clientId },
              ],
            })
          }
        }
        // Withholding VAT is deducted from the VAT we owe: the return reads it here.
        if (method === WITHHELD_VAT) {
          await tx.taxTransaction.create({
            data: {
              sourceType: 'payment_withholding',
              sourceId: paymentRow.id,
              sourceLineId: invoiceId,
              direction: 'withheld',
              taxCategory: 'withholding_vat',
              taxRate: WITHHOLDING_KINDS[WITHHELD_VAT].defaultRatePct,
              taxableBase: 0,
              taxAmount: 0,
              withholdingVat: capped,
              taxPoint: paymentDate,
              taxPeriod: paymentDate.toISOString().slice(0, 7),
              transmissionStatus: 'not_applicable',
              inputClaimEligible: false,
            },
          })
        }
        await writeFinancialAuditInTx(tx, {
          userId: actor.id,
          action: 'record_invoice_payment',
          entityType: 'invoice',
          entityId: invoiceId,
          oldValues: { amountPaid: Number(invoice.amountPaid), status: invoice.status },
          newValues: {
            paymentAmount: capped,
            ...(extra > 0 ? { creditFromOverpayment: extra } : {}),
            paymentMethod,
            reference: reference || null,
            paidAt: paymentDate,
            idempotencyKey,
            paymentId: paymentRow.id,
            allocationIds: allocationRows.map((a: any) => a.id),
          },
        })
      },
    })
    const { payment } = result

    // The customer's credit list (deed_customerCredits) that "Apply credit"
    // and refunds read. Idempotent on its ref; never fails the payment.
    if (extra > 0 && !isBill && !result.idempotent) try {
      const { addCustomerCreditBalance } = await import('@/lib/accounting/customer-credit-balance.server')
      const client = invoice.clientId ? await prisma.client.findUnique({ where: { id: invoice.clientId }, select: { name: true } }) : null
      await addCustomerCreditBalance({
        ref: `OVP-${invoice.invoiceNumber}-${payment.id.slice(0, 8)}`,
        customerId: String(invoice.clientId ?? ''),
        customerName: client?.name ?? '',
        sourceInvoiceId: invoiceId,
        sourceInvoiceRef: invoice.invoiceNumber,
        sourceType: 'overpayment',
        amount: extra,
        createdBy: actor.name || actor.username || actor.id,
        notes: `Paid KES ${(capped + extra).toLocaleString('en-KE')} on ${invoice.invoiceNumber}, which owed KES ${capped.toLocaleString('en-KE')}`,
      })
    } catch (err) {
      console.error('[invoice-payment] customer credit from overpayment not listed:', err)
    }

    const updatedInvoice = await prisma.invoice.findUnique({ where: { id: invoiceId } })

    // The Finance screens read the deed_invoices store mirror, which used to be
    // updated only by the browser's follow-up sync. If that sync never arrived
    // (tab closed, offline, conflict) the ledger and invoices table showed the
    // payment while the bill still read unpaid. Raise the mirror here too; it
    // only ever moves amountPaid upward and never fails the payment.
    if (updatedInvoice) try {
      const state = await loadAppState(['deed_invoices'])
      const mirror = Array.isArray(state.deed_invoices) ? state.deed_invoices as Array<Record<string, unknown>> : []
      const row = mirror.find(i => i.id === invoiceId)
      const paid = Number(updatedInvoice.amountPaid)
      if (row && (Number(row.amountPaid) || 0) < paid) {
        row.amountPaid = paid
        await saveStoreKeys({ deed_invoices: JSON.stringify(mirror) })
      }
    } catch (err) {
      console.error('[invoice-payment] mirror amountPaid sync failed:', err)
    }

    // Audit was committed inside the same serializable transaction as the payment and journal.

    // Automation #2: customer payment confirmation (email + WhatsApp when phone exists).
    // Never fail the payment if messaging fails. Skip on idempotent retries above.
    // A supplier is not sent a "we received your payment" message.
    if (!result.idempotent && !isBill && !silent && !withheld) try {
      const { notifyCustomerPaymentReceived } = await import('@/lib/finance/payment-receipt-notify')
      await notifyCustomerPaymentReceived({
        invoiceId,
        paymentId: payment.id,
        amount: capped,
        paymentMethod,
        reference: reference || null,
        paidAt: payment.paidAt ?? paymentDate,
        actorUserId: actor.id,
        actorName: actor.name || actor.username || null,
      })
    } catch (err) {
      console.error('[invoice-payment] receipt notify failed:', err)
    }
    if (!result.idempotent && !isBill && !silent) {
      const { notifyInvoicePayment } = await import('@/lib/notifications/business-events')
      await notifyInvoicePayment({ invoiceId, paymentId: payment.id, amount: capped, actorUserId: actor.id })
    }

    // Open tabs re-read the document from the invoices table.
    await import('@/lib/server-store').then(m => m.notifyStoreKeysChanged(['deed_invoices'])).catch(() => {})
    return NextResponse.json({ payment, invoice: updatedInvoice, idempotent: result.idempotent, credit: extra })
  })
}

export async function GET(
  _request: Request,
  { params }: { params: RouteParams<{ id: string }> }
) {
  return withApiErrorHandling(async () => {
    await requirePermission('invoices.manage')
    const { id } = await resolveRouteParams(params)
    // Payments on this invoice, including ones spread over several invoices.
    const payments = await prisma.payment.findMany({
      where: { isVoided: false, OR: [{ invoiceId: id }, { allocations: { some: { invoiceId: id, reversedAt: null } } }] },
      orderBy: { paidAt: 'asc' },
    })
    return NextResponse.json(payments)
  })
}
